// Reads staged shares handed over by the iOS Share Extension (`PineShare`) through the shared App
// Group container (`group.<bundleId>/incoming-share/<id>/`). Enforces id validation, 20 MB file
// cap, and stale-share cleanup so disk usage stays bounded.
import Foundation

enum IncomingShare {
	private static let rootDir = "incoming-share"
	private static let maxFileBytes = 20 * 1024 * 1024
	private static let staleSeconds: TimeInterval = 60 * 60

	private static var appGroupId: String {
		"group.\(Bundle.main.bundleIdentifier ?? "dev.pmndre.pine")"
	}

	private static var rootURL: URL? {
		FileManager.default
			.containerURL(forSecurityApplicationGroupIdentifier: appGroupId)?
			.appendingPathComponent(rootDir, isDirectory: true)
	}

	private static func isSafeId(_ value: String) -> Bool {
		guard !value.isEmpty, value.count <= 64 else { return false }
		return value.unicodeScalars.allSatisfy { scalar in
			(scalar.value >= 48 && scalar.value <= 57) // 0-9
				|| (scalar.value >= 65 && scalar.value <= 90) // A-Z
				|| (scalar.value >= 97 && scalar.value <= 122) // a-z
				|| scalar.value == 95 // _
				|| scalar.value == 45 // -
		}
	}

	/** Extracts the share id from `pine://share?id=<id>`, or nil for any other URL (e.g. `pine://pair`). */
	static func shareId(from url: URL) -> String? {
		guard url.scheme?.lowercased() == "pine", url.host?.lowercased() == "share" else { return nil }
		guard let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
		guard let id = items.first(where: { $0.name == "id" })?.value, isSafeId(id) else { return nil }
		return id
	}

	/** Loads the manifest JSON staged by `PineShare` for `id`. */
	static func load(id: String) -> [String: Any]? {
		guard isSafeId(id), let root = rootURL else { return nil }
		let manifest = root.appendingPathComponent(id, isDirectory: true).appendingPathComponent("manifest.json")
		guard let data = try? Data(contentsOf: manifest),
		      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
		return obj
	}

	/** Reads one staged file's bytes as base64. */
	static func readFileBase64(id: String, fileId: String) throws -> String {
		guard isSafeId(id), isSafeId(fileId) else {
			throw NSError(domain: "IncomingShare", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid shared file identifier."])
		}
		guard let root = rootURL else {
			throw NSError(domain: "IncomingShare", code: 2, userInfo: [NSLocalizedDescriptionKey: "Shared container is unavailable."])
		}
		let file = root.appendingPathComponent(id, isDirectory: true).appendingPathComponent(fileId)
		guard FileManager.default.fileExists(atPath: file.path) else {
			throw NSError(domain: "IncomingShare", code: 3, userInfo: [NSLocalizedDescriptionKey: "Shared file is no longer available."])
		}
		if let size = (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize), size > maxFileBytes {
			throw NSError(domain: "IncomingShare", code: 4, userInfo: [NSLocalizedDescriptionKey: "Shared file is larger than 20 MB."])
		}
		let data = try Data(contentsOf: file)
		guard data.count <= maxFileBytes else {
			throw NSError(domain: "IncomingShare", code: 4, userInfo: [NSLocalizedDescriptionKey: "Shared file is larger than 20 MB."])
		}
		return data.base64EncodedString()
	}

	/** Removes staged files for `id` once consumed or dismissed. */
	static func clear(id: String) {
		guard isSafeId(id), let root = rootURL else { return }
		try? FileManager.default.removeItem(at: root.appendingPathComponent(id, isDirectory: true))
	}

	/** Removes staged share directories older than one hour. */
	static func pruneStale() {
		guard let root = rootURL else { return }
		let fm = FileManager.default
		guard let entries = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
		let cutoff = Date().addingTimeInterval(-staleSeconds)
		for entry in entries {
			let modified = (try? entry.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
			if modified < cutoff { try? fm.removeItem(at: entry) }
		}
	}
}
