// iOS Share Extension for Pine: stages shared text, links, screenshots, images, and files into the
// shared App Group container (`group.<bundleId>/incoming-share/<id>/`) and hands off to the main
// Pine app via `pine://share?id=<id>`, where the owner picks the destination agent or conversation.
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
	private static let rootDir = "incoming-share"
	private static let maxFiles = 10
	private static let maxFileBytes = 20 * 1024 * 1024
	private static let staleSeconds: TimeInterval = 60 * 60

	private var started = false

	override func viewDidLoad() {
		super.viewDidLoad()
		view.backgroundColor = UIColor.systemBackground.withAlphaComponent(0.2)
		let spinner = UIActivityIndicatorView(style: .large)
		spinner.translatesAutoresizingMaskIntoConstraints = false
		spinner.startAnimating()
		view.addSubview(spinner)
		NSLayoutConstraint.activate([
			spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
			spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
		])
	}

	override func viewDidAppear(_ animated: Bool) {
		super.viewDidAppear(animated)
		guard !started else { return }
		started = true
		Task { await stageAndOpen() }
	}

	private static var appGroupId: String {
		let id = Bundle.main.bundleIdentifier ?? "dev.pmndre.pine.share"
		let base = id.hasSuffix(".share") ? String(id.dropLast(".share".count)) : id
		return "group.\(base)"
	}

	private func stageAndOpen() async {
		guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroupId) else {
			finish()
			return
		}
		let root = container.appendingPathComponent(Self.rootDir, isDirectory: true)
		pruneStale(in: root)

		let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
		let providers = items.flatMap { $0.attachments ?? [] }
		let shareId = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(16))
		let shareDir = root.appendingPathComponent(shareId, isDirectory: true)

		var texts: [String] = []
		var files: [[String: Any]] = []
		var skipped: [String] = []
		var fileIndex = 0

		for item in items {
			if let raw = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty, !texts.contains(raw) {
				texts.append(raw)
			}
		}

		for provider in providers {
			if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
				await attachFile(provider: provider, type: .fileURL, dir: shareDir, index: &fileIndex, files: &files, skipped: &skipped)
			} else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
				await attachImage(provider: provider, dir: shareDir, index: &fileIndex, files: &files, skipped: &skipped)
			} else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
				if let url = await loadURL(provider: provider) {
					if url.isFileURL {
						stageFileURL(url, fallbackMime: nil, dir: shareDir, index: &fileIndex, files: &files, skipped: &skipped)
					} else {
						let s = url.absoluteString
						if !s.isEmpty && !texts.contains(s) { texts.append(s) }
					}
				}
			} else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
				if let text = await loadText(provider: provider), !text.isEmpty, !texts.contains(text) {
					texts.append(text)
				}
			} else if let type = [UTType.movie, .audio, .pdf, .data].first(where: { provider.hasItemConformingToTypeIdentifier($0.identifier) }) {
				await attachFile(provider: provider, type: type, dir: shareDir, index: &fileIndex, files: &files, skipped: &skipped)
			}
		}

		let combinedText = texts.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
		guard !combinedText.isEmpty || !files.isEmpty || !skipped.isEmpty else {
			try? FileManager.default.removeItem(at: shareDir)
			finish()
			return
		}

		var manifest: [String: Any] = ["id": shareId]
		if !combinedText.isEmpty { manifest["text"] = combinedText }
		if !files.isEmpty { manifest["files"] = files }
		if !skipped.isEmpty { manifest["skipped"] = skipped }

		do {
			try FileManager.default.createDirectory(at: shareDir, withIntermediateDirectories: true)
			let data = try JSONSerialization.data(withJSONObject: manifest)
			try data.write(to: shareDir.appendingPathComponent("manifest.json"), options: .atomic)
		} catch {
			try? FileManager.default.removeItem(at: shareDir)
			finish()
			return
		}

		if let url = URL(string: "pine://share?id=\(shareId)") {
			openContainingApp(url) { [weak self] in
				self?.finish()
			}
			return
		}
		finish()
	}

	private func openContainingApp(_ url: URL, completion: @escaping @MainActor () -> Void) {
		var responder: UIResponder? = self
		while let current = responder {
			if let app = current as? UIApplication {
				app.open(url, options: [:]) { _ in
					Task { @MainActor in completion() }
				}
				return
			}
			responder = current.next
		}
		completion()
	}

	private func finish() {
		extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
	}

	private func pruneStale(in root: URL) {
		let fm = FileManager.default
		guard let entries = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
		let cutoff = Date().addingTimeInterval(-Self.staleSeconds)
		for entry in entries {
			let modified = (try? entry.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
			if modified < cutoff { try? fm.removeItem(at: entry) }
		}
	}

	private func loadURL(provider: NSItemProvider) async -> URL? {
		await withCheckedContinuation { cont in
			provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
				if let url = item as? URL { cont.resume(returning: url) }
				else if let str = item as? String, let url = URL(string: str) { cont.resume(returning: url) }
				else if let data = item as? Data, let str = String(data: data, encoding: .utf8), let url = URL(string: str.trimmingCharacters(in: .whitespacesAndNewlines)) { cont.resume(returning: url) }
				else { cont.resume(returning: nil) }
			}
		}
	}

	private func loadText(provider: NSItemProvider) async -> String? {
		await withCheckedContinuation { cont in
			provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
				if let str = item as? String { cont.resume(returning: str.trimmingCharacters(in: .whitespacesAndNewlines)) }
				else if let data = item as? Data, let str = String(data: data, encoding: .utf8) { cont.resume(returning: str.trimmingCharacters(in: .whitespacesAndNewlines)) }
				else { cont.resume(returning: nil) }
			}
		}
	}

	private func canAddFile(files: [[String: Any]], skipped: inout [String]) -> Bool {
		guard files.count < Self.maxFiles else {
			if !skipped.contains(where: { $0.contains("At most") }) {
				skipped.append("At most \(Self.maxFiles) files per message — extra shared files were skipped.")
			}
			return false
		}
		return true
	}

	private func copyFileRepresentation(provider: NSItemProvider, type: UTType) async -> (URL, String)? {
		await withCheckedContinuation { cont in
			provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
				guard let url else { return cont.resume(returning: nil) }
				let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + url.lastPathComponent)
				do {
					try FileManager.default.copyItem(at: url, to: temp)
					cont.resume(returning: (temp, url.lastPathComponent))
				} catch {
					cont.resume(returning: nil)
				}
			}
		}
	}

	private func attachImage(provider: NSItemProvider, dir: URL, index: inout Int, files: inout [[String: Any]], skipped: inout [String]) async {
		guard canAddFile(files: files, skipped: &skipped) else { return }
		// Prefer file representation when available so we keep the original bytes and extension.
		if let (temp, originalName) = await copyFileRepresentation(provider: provider, type: .image) {
			defer { try? FileManager.default.removeItem(at: temp) }
			stageFileURL(temp, explicitName: originalName, fallbackMime: "image/png", dir: dir, index: &index, files: &files, skipped: &skipped)
			return
		}
		// Fallback for in-memory UIImage (e.g. direct screenshot sharing).
		let png: Data? = await withCheckedContinuation { cont in
			provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil) { item, _ in
				if let img = item as? UIImage { cont.resume(returning: img.pngData()) }
				else if let data = item as? Data { cont.resume(returning: data) }
				else { cont.resume(returning: nil) }
			}
		}
		if let data = png {
			let base = provider.suggestedName.flatMap(Self.cleanName) ?? "screenshot-\(index + 1)"
			let name = base.contains(".") ? base : "\(base).png"
			stageData(data, name: name, mime: "image/png", dir: dir, index: &index, files: &files, skipped: &skipped)
		}
	}

	private func attachFile(provider: NSItemProvider, type: UTType, dir: URL, index: inout Int, files: inout [[String: Any]], skipped: inout [String]) async {
		guard canAddFile(files: files, skipped: &skipped) else { return }
		if let (temp, originalName) = await copyFileRepresentation(provider: provider, type: type) {
			defer { try? FileManager.default.removeItem(at: temp) }
			stageFileURL(temp, explicitName: originalName, fallbackMime: type.preferredMIMEType, dir: dir, index: &index, files: &files, skipped: &skipped)
		}
	}

	private func stageFileURL(_ url: URL, explicitName: String? = nil, fallbackMime: String?, dir: URL, index: inout Int, files: inout [[String: Any]], skipped: inout [String]) {
		guard canAddFile(files: files, skipped: &skipped) else { return }
		let accessed = url.startAccessingSecurityScopedResource()
		defer { if accessed { url.stopAccessingSecurityScopedResource() } }
		let rawName = explicitName ?? url.lastPathComponent
		let mime = Self.mimeType(for: url, fallback: fallbackMime)
		let name = Self.cleanName(rawName) ?? "shared-\(index + 1)"
		if let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize), size > Self.maxFileBytes {
			skipped.append("\(name) is larger than 20 MB.")
			return
		}
		guard let data = try? Data(contentsOf: url) else {
			skipped.append("Could not read \(name).")
			return
		}
		stageData(data, name: name, mime: mime, dir: dir, index: &index, files: &files, skipped: &skipped)
	}

	private func stageData(_ data: Data, name: String, mime: String, dir: URL, index: inout Int, files: inout [[String: Any]], skipped: inout [String]) {
		if data.count > Self.maxFileBytes {
			skipped.append("\(name) is larger than 20 MB.")
			return
		}
		let fileId = "f\(index)"
		index += 1
		do {
			try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
			try data.write(to: dir.appendingPathComponent(fileId), options: .atomic)
			files.append([
				"id": fileId,
				"name": name,
				"mime": mime,
				"size": data.count,
			])
		} catch {
			skipped.append("Could not save \(name).")
		}
	}

	private static func mimeType(for url: URL, fallback: String?) -> String {
		let ext = url.pathExtension
		if !ext.isEmpty, let ut = UTType(filenameExtension: ext), let mime = ut.preferredMIMEType { return mime }
		return fallback ?? "application/octet-stream"
	}

	private static func cleanName(_ raw: String) -> String? {
		let trimmed = raw.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "\\", with: "_").trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty, trimmed != ".", trimmed != ".." else { return nil }
		return trimmed
	}
}
