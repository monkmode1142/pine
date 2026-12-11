// Stages incoming Android ACTION_SEND / ACTION_SEND_MULTIPLE shares into the app's private cache
// and publishes dynamic Direct Share shortcuts (recent conversations and agents) to the OS share
// sheet. Keeps disk bounded by pruning stale share directories and enforcing Pine's attachment caps
// (10 files, 20 MB per file).
package dev.pmndre.pine

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.core.app.Person
import androidx.core.content.IntentCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import org.json.JSONArray
import java.io.File
import java.util.Base64
import java.util.UUID

internal object IncomingShare {
	private const val ROOT_DIR = "incoming-share"
	private const val SHARE_CATEGORY = "dev.pmndre.pine.category.SHARE_TARGET"
	private const val MAX_FILES = 10
	private const val MAX_FILE_BYTES = 20L * 1024L * 1024L
	private const val STALE_MS = 60L * 60L * 1000L
	private val SAFE_ID = Regex("^[A-Za-z0-9_-]{1,64}$")

	/** Snapshot of a share intent taken synchronously on the UI thread before copying URIs in the background. */
	data class Snapshot(
		val text: String?,
		val uris: List<Uri>,
		val fallbackMime: String?,
		val shortcutId: String?,
	)

	fun isShareIntent(intent: Intent?): Boolean {
		if (intent == null) return false
		if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false
		return intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE
	}

	/** Reads intent extras synchronously so URIs can be streamed safely on a worker thread. */
	fun snapshot(intent: Intent): Snapshot? {
		if (!isShareIntent(intent)) return null
		val rawText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
		val subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()?.trim().orEmpty()
		val text = when {
			subject.isNotEmpty() && rawText.isNotEmpty() && !rawText.contains(subject) -> "$subject\n$rawText"
			rawText.isNotEmpty() -> rawText
			subject.isNotEmpty() -> subject
			else -> null
		}
		val uris = LinkedHashSet<Uri>()
		when (intent.action) {
			Intent.ACTION_SEND -> {
				IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let(uris::add)
			}
			Intent.ACTION_SEND_MULTIPLE -> {
				IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.forEach(uris::add)
			}
		}
		if (uris.isEmpty()) {
			val clip = intent.clipData
			if (clip != null) {
				for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let(uris::add)
			}
		}
		val shortcutId = intent.getStringExtra(ShortcutManagerCompat.EXTRA_SHORTCUT_ID)?.trim()?.takeIf { it.isNotEmpty() }
		val fallbackMime = intent.type?.takeIf { it.isNotBlank() && !it.endsWith("/*") && it != "*/*" }
		if (text == null && uris.isEmpty()) return null
		return Snapshot(text = text, uris = uris.toList(), fallbackMime = fallbackMime, shortcutId = shortcutId)
	}

	/** Removes staged share directories left behind from earlier sessions. */
	fun pruneStale(cacheDir: File) {
		val root = File(cacheDir, ROOT_DIR)
		if (!root.isDirectory) return
		val cutoff = System.currentTimeMillis() - STALE_MS
		root.listFiles()?.forEach { dir ->
			if (dir.lastModified() < cutoff) dir.deleteRecursively()
		}
	}

	/** Copies shared URIs into `cacheDir/incoming-share/<id>/` and builds the plugin event payload. */
	fun stage(context: Context, snap: Snapshot): JSObject? {
		val shareId = UUID.randomUUID().toString().replace("-", "").take(16)
		val dir = File(File(context.cacheDir, ROOT_DIR), shareId)
		val files = JSArray()
		val skipped = JSArray()
		var stagedCount = 0

		for ((index, uri) in snap.uris.withIndex()) {
			if (stagedCount >= MAX_FILES) {
				skipped.put("At most $MAX_FILES files per message — extra shared files were skipped.")
				break
			}
			val mime = resolveMime(context, uri, snap.fallbackMime)
			val name = resolveName(context, uri, mime, index + 1)
			val fileId = "f$index"
			if (!dir.exists()) dir.mkdirs()
			val out = File(dir, fileId)
			val copied = copyCapped(context, uri, out)
			when {
				copied == -2L -> {
					out.delete()
					skipped.put("$name is larger than 20 MB.")
				}
				copied < 0L -> {
					out.delete()
					skipped.put("Could not read $name.")
				}
				else -> {
					stagedCount++
					files.put(
						JSObject()
							.put("id", fileId)
							.put("name", name)
							.put("mime", mime)
							.put("size", copied),
					)
				}
			}
		}

		if (stagedCount == 0 && dir.exists()) dir.deleteRecursively()
		if (snap.text == null && stagedCount == 0 && skipped.length() == 0) return null

		val payload = JSObject().put("id", shareId)
		if (snap.text != null) payload.put("text", snap.text)
		if (stagedCount > 0) payload.put("files", files)
		if (skipped.length() > 0) payload.put("skipped", skipped)
		parseTarget(snap.shortcutId)?.let { payload.put("target", it) }
		return payload
	}

	fun readFileBase64(cacheDir: File, shareId: String, fileId: String): String {
		if (!SAFE_ID.matches(shareId) || !SAFE_ID.matches(fileId)) throw IllegalArgumentException("Invalid shared file identifier.")
		val file = File(File(File(cacheDir, ROOT_DIR), shareId), fileId)
		if (!file.isFile) throw IllegalArgumentException("Shared file is no longer available.")
		if (file.length() > MAX_FILE_BYTES) throw IllegalArgumentException("Shared file is larger than 20 MB.")
		return Base64.getEncoder().encodeToString(file.readBytes())
	}

	fun clear(cacheDir: File, shareId: String) {
		if (!SAFE_ID.matches(shareId)) return
		File(File(cacheDir, ROOT_DIR), shareId).deleteRecursively()
	}

	/** Publishes recent conversations and agents as Android Direct Share targets. */
	fun publishTargets(context: Context, targets: JSONArray) {
		val max = ShortcutManagerCompat.getMaxShortcutCountPerActivity(context).coerceIn(1, 8)
		val list = ArrayList<ShortcutInfoCompat>()
		val count = minOf(targets.length(), max)
		for (i in 0 until count) {
			val obj = targets.optJSONObject(i) ?: continue
			val id = obj.optString("id", "").trim()
			val label = obj.optString("label", "").trim()
			val agent = obj.optString("agent", "").trim()
			val subtitle = obj.optString("subtitle", "").trim().takeIf { it.isNotEmpty() }
			if (id.isEmpty() || label.isEmpty() || agent.isEmpty()) continue
			val longLabel = if (subtitle != null && subtitle != label) "$label · $subtitle" else label
			val shortcut = ShortcutInfoCompat.Builder(context, id)
				.setShortLabel(label.take(32))
				.setLongLabel(longLabel.take(64))
				.setPerson(Person.Builder().setName(label).build())
				.setCategories(setOf(SHARE_CATEGORY))
				.setLongLived(true)
				.setRank(i)
				.setIcon(monogramIcon(agent))
				.setIntent(Intent(context, MainActivity::class.java).setAction(Intent.ACTION_VIEW))
				.build()
			list.add(shortcut)
		}
		ShortcutManagerCompat.setDynamicShortcuts(context, list)
	}

	private fun parseTarget(shortcutId: String?): JSObject? {
		if (shortcutId == null) return null
		return when {
			shortcutId.startsWith("agent:") -> {
				val agent = shortcutId.removePrefix("agent:").trim()
				if (agent.isEmpty()) null else JSObject().put("agent", agent)
			}
			shortcutId.startsWith("conv:") -> {
				val parts = shortcutId.removePrefix("conv:").split(":", limit = 2)
				val agent = parts.getOrNull(0)?.trim().orEmpty()
				val session = parts.getOrNull(1)?.trim().orEmpty()
				if (agent.isEmpty() || session.isEmpty()) null else JSObject().put("agent", agent).put("session", session)
			}
			else -> null
		}
	}

	/** Copies `uri` to `out`, returning byte count, `-2` if over `MAX_FILE_BYTES`, or `-1` on read error. */
	private fun copyCapped(context: Context, uri: Uri, out: File): Long {
		return runCatching {
			val input = context.contentResolver.openInputStream(uri) ?: return -1L
			input.use { src ->
				out.outputStream().use { dst ->
					val buf = ByteArray(32 * 1024)
					var total = 0L
					while (true) {
						val n = src.read(buf)
						if (n <= 0) break
						total += n
						if (total > MAX_FILE_BYTES) return -2L
						dst.write(buf, 0, n)
					}
					total
				}
			}
		}.getOrElse { -1L }
	}

	private fun resolveMime(context: Context, uri: Uri, fallback: String?): String {
		val fromResolver = runCatching { context.contentResolver.getType(uri) }.getOrNull()?.takeIf { it.isNotBlank() && it != "*/*" }
		if (fromResolver != null) return fromResolver
		if (fallback != null) return fallback
		val ext = MimeTypeMap.getFileExtensionFromUrl(uri.toString())?.lowercase()
		if (!ext.isNullOrEmpty()) {
			MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)?.let { return it }
		}
		return "application/octet-stream"
	}

	private fun resolveName(context: Context, uri: Uri, mime: String, index: Int): String {
		val queried = runCatching {
			context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
				if (c.moveToFirst()) c.getString(0) else null
			}
		}.getOrNull()
		val raw = queried?.takeIf { it.isNotBlank() } ?: uri.lastPathSegment?.substringAfterLast('/')
		val cleaned = raw?.replace(Regex("[/\\\\\\u0000-\\u001F]"), "_")?.trim()?.takeIf { it.isNotEmpty() && it != "." && it != ".." }
		if (cleaned != null) {
			if (cleaned.contains('.')) return cleaned
			val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
			return if (!ext.isNullOrEmpty()) "$cleaned.$ext" else cleaned
		}
		val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"
		return "shared-$index.$ext"
	}

	/** Crisp adaptive monogram icon for Direct Share bubbles in Android's system share sheet. */
	private fun monogramIcon(agent: String): IconCompat {
		val size = 108
		val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
		val canvas = Canvas(bmp)
		canvas.drawColor(Color.parseColor("#252a38"))
		val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
			color = Color.parseColor("#e4f0fb")
			textAlign = Paint.Align.CENTER
			textSize = 40f
			typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
		}
		val glyph = agent.take(1).uppercase().ifEmpty { "P" }
		val y = size / 2f - (paint.descent() + paint.ascent()) / 2f
		canvas.drawText(glyph, size / 2f, y, paint)
		return IconCompat.createWithAdaptiveBitmap(bmp)
	}
}
