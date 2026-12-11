package com.vidlyrics.studio.data

import android.content.Context
import android.graphics.BitmapFactory
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.provider.DocumentsContract
import com.vidlyrics.core.*
import com.vidlyrics.studio.util.displayName
import com.vidlyrics.studio.util.mimeFor
import com.vidlyrics.studio.util.sizeBytes
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

data class ProjectSummary(
    val id: String, val title: String, val artist: String, val updatedAt: Long,
    val durationUs: Microseconds, val lineCount: Int, val hasAudio: Boolean,
    val themeId: String, val aspectId: String
)

data class ImportedAsset(
    val assetId: String, val fileName: String, val mimeType: String,
    val bytes: Long, val contentHash: String, val file: File
)

/**
 * Local-first project storage. No server, no database engine, no ORM: one JSON
 * file per project plus content-addressed assets. Atomic replace prevents a
 * half-written autosave from destroying a project, and a separate recovery
 * snapshot restores the exact editor state after a crash or process kill.
 *
 * Why files rather than Room? A single-user local editor needs ACID writes, not
 * relational queries. A hand-written store has no schema migrations, survives
 * app updates, and is trivially inspectable/exportable. Every read validates
 * through the strict core codec.
 */
class ProjectStore(private val context: Context) {
    private val projectDir = File(context.filesDir, "projects")
    private val assetDir = File(context.filesDir, "assets")
    private val transferDir = File(context.cacheDir, "project-transfers")
    private val analysisDir = File(context.cacheDir, "analysis")
    private val recoveryFile = File(projectDir, "recovery.json")
    private val mutex = Mutex()

    init {
        projectDir.mkdirs(); assetDir.mkdirs(); analysisDir.mkdirs(); transferDir.mkdirs()
    }

    private fun projectFile(id: String) = File(projectDir, "${safeKey(id)}.json")
    fun assetFile(assetId: String) = File(assetDir, safeKey(assetId))
    private fun safeKey(value: String): String {
        require(value.matches(Regex("[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}"))) { "Invalid local file reference." }
        return value
    }
    fun hasAsset(id: String): Boolean = try { assetFile(id).isFile } catch (_: IllegalArgumentException) { false }
    fun hasArtwork(id: String): Boolean = try {
        val f = assetFile(id)
        isArtwork(f)
    } catch (_: Exception) { false }
    fun audioFile(project: Project): File? = project.audio?.takeIf { hasAsset(it.assetId) }?.let { assetFile(it.assetId) }
    fun voiceoverFile(project: Project): File? = project.voiceover?.takeIf { hasAsset(it.assetId) }?.let { assetFile(it.assetId) }

    private fun isArtwork(file: File): Boolean = artworkMime(file) != null

    private fun artworkMime(file: File): String? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        return if (bounds.outWidth > 0 && bounds.outHeight > 0) bounds.outMimeType ?: "image/*" else null
    }

    private fun atomicWrite(target: File, text: String) {
        val tmp = File(target.parentFile, "${target.name}.tmp")
        try {
            FileOutputStream(tmp).use { it.write(text.toByteArray(Charsets.UTF_8)) }
            try {
                Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } catch (_: java.nio.file.AtomicMoveNotSupportedException) {
                Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        } finally { tmp.delete() }
    }

    suspend fun list(): List<ProjectSummary> = withContext(Dispatchers.IO) {
        mutex.withLock {
            projectDir.listFiles { f -> f.isFile && f.name.endsWith(".json") && f.name != "recovery.json" }
                ?.mapNotNull { f ->
                    try {
                        val p = parseProjectString(f.readText(Charsets.UTF_8))
                        ProjectSummary(p.id, p.meta.title, p.meta.artist, p.updatedAt,
                            p.audio?.durationUs ?: 0, p.lyrics.lines.size, p.audio != null,
                            p.design.themeId, p.design.aspectId.wire)
                    } catch (_: Exception) { null }
                }
                ?.sortedByDescending { it.updatedAt }
                ?: emptyList()
        }
    }

    suspend fun load(id: String): Project? = withContext(Dispatchers.IO) {
        mutex.withLock {
            val f = projectFile(id)
            if (!f.exists()) return@withLock null
            try { parseProjectString(f.readText(Charsets.UTF_8)) } catch (_: Exception) { null }
        }
    }

    /** Complete an autosave, then remove this cut's no-longer-needed recovery file. */
    suspend fun save(project: Project) = withContext(Dispatchers.IO) {
        mutex.withLock {
            val now = System.currentTimeMillis()
            val stamped = project.copy(updatedAt = now, formatVersion = PROJECT_FORMAT_VERSION)
            val text = encodeProjectString(stamped)
            atomicWrite(projectFile(stamped.id), text)
            if (readRecoveryUnlocked()?.let { it.id == project.id && it.updatedAt <= project.updatedAt } == true) recoveryFile.delete()
        }
    }

    /** Writes ONLY the recovery snapshot (used on every keystroke-level edit). */
    suspend fun saveRecovery(project: Project) = withContext(Dispatchers.IO) {
        mutex.withLock { atomicWrite(recoveryFile, encodeProjectString(project)) }
    }

    private fun readRecoveryUnlocked(): Project? = try {
        if (recoveryFile.isFile) parseProjectString(recoveryFile.readText(Charsets.UTF_8)) else null
    } catch (_: Exception) { null }

    suspend fun loadRecovery(): Project? = withContext(Dispatchers.IO) {
        mutex.withLock { readRecoveryUnlocked() }
    }

    suspend fun restoreRecovery(): Project? = withContext(Dispatchers.IO) {
        mutex.withLock {
            val snapshot = readRecoveryUnlocked() ?: return@withLock null
            val restored = snapshot.copy(updatedAt = System.currentTimeMillis())
            atomicWrite(projectFile(restored.id), encodeProjectString(restored))
            recoveryFile.delete()
            restored
        }
    }

    suspend fun clearRecovery() = withContext(Dispatchers.IO) {
        mutex.withLock { recoveryFile.delete() }
    }

    suspend fun delete(id: String) = withContext(Dispatchers.IO) {
        mutex.withLock {
            projectFile(id).delete()
            if (readRecoveryUnlocked()?.id == id) recoveryFile.delete()
            // Do not collect content-addressed bytes while another cut, an undo entry,
            // or an immutable render snapshot may still reference them.
        }
    }

    suspend fun duplicate(id: String): Project? = withContext(Dispatchers.IO) {
        val original = load(id) ?: return@withContext null
        val copy = original.copy(
            id = newId("proj"), createdAt = System.currentTimeMillis(),
            meta = original.meta.copy(title = original.meta.title.take(293) + " (copy)"))
        save(copy)
        copy
    }

    /** Copy a SAF document into content-addressed private storage. */
    suspend fun importAsset(uri: Uri, maxBytes: Long = 512L * 1024 * 1024): ImportedAsset = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val name = uri.displayName(resolver)
        val mime = resolver.getType(uri) ?: mimeFor(name, "application/octet-stream")
        require(uri.sizeBytes(resolver) <= maxBytes) { "The selected file is too large." }
        val tmp = File.createTempFile("import-", ".bin", context.cacheDir)
        try {
            var bytes = 0L
            BufferedInputStream(resolver.openInputStream(uri) ?: error("Cannot open the selected file.")).use { input ->
                FileOutputStream(tmp).use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        coroutineContext.ensureActive()
                        val n = input.read(buf)
                        if (n < 0) break
                        bytes += n
                        require(bytes <= maxBytes) { "The selected file is too large." }
                        out.write(buf, 0, n)
                    }
                }
            }
            adoptAsset(tmp, name, mime)
        } finally { tmp.delete() }
    }

    /** Move a finished local temporary file into the same binary store as imports. */
    suspend fun adoptAsset(file: File, name: String, mime: String): ImportedAsset = withContext(Dispatchers.IO) {
        val digest = MessageDigest.getInstance("SHA-256")
        val size = file.length()
        require(size > 0) { "The selected file is empty." }
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                coroutineContext.ensureActive()
                val count = input.read(buf)
                if (count < 0) break
                digest.update(buf, 0, count)
            }
        }
        val hash = digest.digest().joinToString("") { "%02x".format(it) }
        val target = assetFile(hash)
        mutex.withLock {
            if (!target.isFile) Files.move(file.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
        ImportedAsset(hash, name.take(512), mime.take(128), size, hash, target)
    }

    suspend fun readText(uri: Uri, maxChars: Int): String = withContext(Dispatchers.IO) {
        context.contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { input ->
            val text = StringBuilder()
            val buffer = CharArray(8192)
            while (true) {
                coroutineContext.ensureActive()
                val n = input.read(buffer)
                if (n < 0) break
                require(text.length + n <= maxChars) { "The selected text file is too large." }
                text.append(buffer, 0, n)
            }
            text.toString().removePrefix("\uFEFF")
        } ?: error("Cannot read the selected file.")
    }

    fun assetRecord(imported: ImportedAsset, kind: String): AssetRecord =
        AssetRecord(imported.assetId, kind, imported.fileName, imported.mimeType,
            imported.bytes, imported.contentHash, System.currentTimeMillis())

    suspend fun audioMissing(project: Project): Boolean = withContext(Dispatchers.IO) {
        project.audio?.let { !hasAsset(it.assetId) } ?: false
    }

    /** Both formats import as a separate cut; only portable bundles carry all media. */
    suspend fun importProjectFile(uri: Uri, report: (String) -> Unit = {}): Pair<Project, Boolean> = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        require(uri.sizeBytes(resolver) <= BUNDLE_MAX_FILE) { "This project exceeds the portable file-size limit." }
        val namedBundle = uri.displayName(resolver).endsWith(BUNDLE_EXTENSION, ignoreCase = true)
        val input = resolver.openInputStream(uri)?.buffered() ?: error("Cannot read the selected file.")
        input.use { source ->
            source.mark(BUNDLE_MAGIC.length)
            val prefix = ByteArray(BUNDLE_MAGIC.length)
            val hasMagic = try { DataInputStream(source).readFully(prefix); hasBundleMagic(prefix) } catch (_: java.io.EOFException) { false }
            source.reset()
            if (namedBundle || hasMagic) importPortableBundle(source, report) to false
            else importLegacyProject(readProjectText(source))
        }
    }

    private suspend fun readProjectText(source: InputStream): String {
        val reader = source.bufferedReader(Charsets.UTF_8)
        val text = StringBuilder()
        val buffer = CharArray(8192)
        while (true) {
            coroutineContext.ensureActive()
            val n = reader.read(buffer)
            if (n < 0) break
            require(text.length + n <= 24 * 1024 * 1024) { "This project JSON is too large." }
            text.append(buffer, 0, n)
        }
        return text.toString().removePrefix("\uFEFF")
    }

    private suspend fun importLegacyProject(text: String): Pair<Project, Boolean> {
        val raw = Json.parse(text)
        val file = decodeProjectFile(raw)
        val platformGaps = unsupportedProjectFeatures(raw.get("project"))
        if (platformGaps.isNotEmpty()) throw ProjectValidationException(listOf(
            "Open this cut on the web: Android cannot preserve ${platformGaps.joinToString(", ")}."))
        val project = file.project.let { p ->
            fun localId(id: String, hash: String? = null): String {
                if (hasAsset(id)) return id
                val fingerprint = hash?.takeIf(String::isNotBlank) ?: file.assets.find { it.id == id }?.contentHash
                return fingerprint?.takeIf(::hasAsset) ?: id
            }
            p.copy(id = newId("proj"), createdAt = System.currentTimeMillis(), updatedAt = System.currentTimeMillis(),
                audio = p.audio?.let { it.copy(assetId = localId(it.assetId, it.contentHash)) },
                voiceover = p.voiceover?.let { it.copy(assetId = localId(it.assetId, it.contentHash)) },
                design = p.design.copy(background = p.design.background.copy(assetId = p.design.background.assetId?.let { localId(it) })))
        }
        val missing = audioMissing(project)
        save(project)
        return Pair(project, missing)
    }

    suspend fun exportProjectFileText(project: Project): String = withContext(Dispatchers.IO) {
        val assets = mutableListOf<AssetRecord>()
        project.audio?.let { a ->
            val f = audioFile(project)
            if (f != null) assets += AssetRecord(a.assetId, "audio", a.fileName, a.mimeType,
                f.length(), a.contentHash, System.currentTimeMillis())
        }
        project.voiceover?.let { v ->
            val f = voiceoverFile(project)
            if (f != null) assets += AssetRecord(v.assetId, "audio", v.fileName, v.mimeType,
                f.length(), v.contentHash, System.currentTimeMillis())
        }
        project.design.background.assetId?.takeIf(::hasAsset)?.let { id ->
            val f = assetFile(id)
            // Native image IDs are content hashes, irrespective of the original display name.
            if (id.matches(Regex("[0-9a-f]{64}"))) assets += AssetRecord(id, "image", "artwork", "image/*",
                f.length(), id, System.currentTimeMillis())
        }
        serialiseProjectFile(buildProjectFile(project, assets))
    }

    private suspend fun importPortableBundle(source: InputStream, report: (String) -> Unit): Project {
        // Hash-only staging names are private and disposable, even if the app is interrupted.
        val dir = Files.createTempDirectory(transferDir.toPath(), "import-").toFile()
        val jobContext = coroutineContext
        try {
            val cut = readProjectBundle(source, { record -> File(dir, record.contentHash).outputStream().buffered() },
                reserveBytes = { bytes -> require(dir.usableSpace >= bytes + 8 * 1024 * 1024) { "Free more storage before opening this project." } },
                report = report, checkCancelled = { jobContext.ensureActive() })
            report("Checking media support on this phone…")
            for (record in cut.assets.distinctBy { it.kind to it.contentHash }) {
                jobContext.ensureActive()
                val media = File(dir, record.contentHash)
                when (record.kind) {
                    "image" -> require(isArtwork(media)) { "Android cannot open ${record.fileName}. Replace it with PNG or JPEG on the web and save again." }
                    "audio" -> require(isPlayableAudio(media)) { "Android cannot decode ${record.fileName}. Replace it with PCM WAV, MP3 or M4A and save again." }
                }
            }
            val refs = cut.assets.associate { it.id to it.contentHash }
            val original = cut.project
            val now = System.currentTimeMillis()
            val project = original.copy(id = newId("proj"), createdAt = now, updatedAt = now,
                audio = original.audio?.let { it.copy(assetId = refs.getValue(it.assetId), peaksAssetId = it.contentHash) },
                voiceover = original.voiceover?.let { it.copy(assetId = refs.getValue(it.assetId)) },
                design = original.design.copy(background = original.design.background.copy(assetId =
                    original.design.background.assetId?.takeIf(String::isNotEmpty)?.let(refs::getValue))))
            report("Saving a separate editable copy…")
            mutex.withLock {
                jobContext.ensureActive()
                val added = mutableListOf<File>()
                try {
                    for (record in cut.assets.distinctBy { it.contentHash }) {
                        val target = assetFile(record.contentHash)
                        val existed = target.isFile
                        if (existed && hasFingerprint(target, record, jobContext::ensureActive)) continue
                        Files.move(File(dir, record.contentHash).toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
                        if (!existed) added += target
                    }
                    jobContext.ensureActive()
                    atomicWrite(projectFile(project.id), encodeProjectString(project))
                } catch (e: Exception) {
                    for (file in added) file.delete()
                    throw e
                }
            }
            return project
        } finally { dir.deleteRecursively() }
    }

    private fun hasFingerprint(file: File, record: AssetRecord, checkCancelled: () -> Unit): Boolean {
        if (file.length() != record.bytes) return false
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().buffered().use { source ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                checkCancelled()
                val n = source.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) } == record.contentHash
    }

    private fun isPlayableAudio(file: File): Boolean {
        val extractor = MediaExtractor()
        return try {
            extractor.setDataSource(file.absolutePath)
            val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS)
            (0 until extractor.trackCount).any { i ->
                val format = extractor.getTrackFormat(i)
                val mime = format.getString(MediaFormat.KEY_MIME).orEmpty()
                mime == MediaFormat.MIMETYPE_AUDIO_RAW || mime.startsWith("audio/") && codecs.findDecoderForFormat(format) != null
            }
        } catch (_: Exception) { false } finally { extractor.release() }
    }

    /** The destination comes from CreateDocument. Hash and stage first; discard a failed new document. */
    suspend fun exportPortableProject(project: Project, destination: Uri, report: (String) -> Unit = {}) = withContext(Dispatchers.IO) {
        val jobContext = coroutineContext
        val temp = File.createTempFile("export-", BUNDLE_EXTENSION, transferDir)
        try {
            val assets = portableRecords(project)
            require(temp.usableSpace >= assets.distinctBy { it.contentHash }.sumOf { it.bytes } + 8 * 1024 * 1024) {
                "Free more storage before saving a portable project."
            }
            report("Checking the editable cut…")
            temp.outputStream().buffered().use { output ->
                writeProjectBundle(project, assets, output, { assetFile(it.id).inputStream().buffered() }, report, jobContext::ensureActive)
            }
            jobContext.ensureActive()
            report("Writing the portable file…")
            val output = context.contentResolver.openOutputStream(destination, "wt") ?: error("Cannot write to the selected location.")
            output.use { out -> temp.inputStream().use { input -> copyTransfer(input, out, jobContext::ensureActive) } }
        } catch (error: Exception) {
            runCatching { if (DocumentsContract.isDocumentUri(context, destination)) DocumentsContract.deleteDocument(context.contentResolver, destination) }
            throw error
        } finally { temp.delete() }
    }

    private fun portableRecords(project: Project): List<AssetRecord> {
        val assets = mutableListOf<AssetRecord>()
        val now = System.currentTimeMillis()
        fun audio(id: String, name: String, mime: String, bytes: Long, hash: String) {
            require(hasAsset(id) && assetFile(id).length() == bytes) { "Re-link the original media before saving: $name." }
            assets += AssetRecord(id, "audio", name, mime, bytes, hash, now)
        }
        project.audio?.let { audio(it.assetId, it.fileName, it.mimeType, it.bytes, it.contentHash) }
        project.voiceover?.let { audio(it.assetId, it.fileName, it.mimeType, it.bytes, it.contentHash) }
        project.design.background.assetId?.takeIf(String::isNotEmpty)?.let { id ->
            val file = assetFile(id)
            val mime = artworkMime(file) ?: error("Re-link the background artwork before saving.")
            assets += AssetRecord(id, "image", "Background artwork", mime, file.length(), id, now)
        }
        return assets.distinctBy { it.id }
    }

    private fun copyTransfer(input: InputStream, output: OutputStream, checkCancelled: () -> Unit) {
        val buffer = ByteArray(64 * 1024)
        while (true) {
            checkCancelled()
            val count = input.read(buffer)
            if (count < 0) return
            output.write(buffer, 0, count)
        }
    }

    /* --------------------- analysis cache (binary) --------------------- */

    private fun analysisFile(hash: String) = File(analysisDir, "${hash.take(24)}.vla")

    suspend fun writeAnalysis(hash: String, analysis: AudioAnalysis) = withContext(Dispatchers.IO) {
        val f = analysisFile(hash)
        DataOutputStream(FileOutputStream(f).buffered()).use { o ->
            o.writeBytes("VLA1")
            val p = analysis.peaks
            o.writeLong(p.bucketUs); o.writeInt(p.buckets); o.writeInt(p.sampleRate)
            o.writeInt(p.channels); o.writeLong(p.durationUs); o.writeFloat(p.peakAmplitude)
            for (v in p.data) o.writeFloat(v)
            val s = analysis.spectrum
            o.writeInt(s.frameCount); o.writeLong(s.frameUs); o.writeInt(s.fftSize)
            o.writeInt(s.bandCount)
            o.write(s.bands)
            for (v in s.bandMeans) o.writeFloat(v)
            val b = analysis.beatGrid
            o.writeBoolean(b != null)
            if (b != null) {
                o.writeDouble(b.bpm); o.writeDouble(b.confidence); o.writeLong(b.intervalUs)
                o.writeInt(b.beats.size); for (v in b.beats) o.writeLong(v)
            }
            o.writeInt(analysis.vocalActivity.size)
            for (v in analysis.vocalActivity) o.writeFloat(v)
            o.writeLong(analysis.frameUs); o.writeLong(analysis.durationUs)
        }
    }

    suspend fun readAnalysis(hash: String): AudioAnalysis? = withContext(Dispatchers.IO) {
        val f = analysisFile(hash)
        if (!f.exists()) return@withContext null
        try {
            DataInputStream(FileInputStream(f).buffered()).use { i ->
                val magic = ByteArray(4).also { i.readFully(it) }
                if (String(magic) != "VLA1") return@withContext null
                val bucketUs = i.readLong(); val buckets = i.readInt()
                if (buckets !in 0..2_000_000) return@withContext null
                val sampleRate = i.readInt(); val channels = i.readInt()
                val durationUs = i.readLong(); val peakAmp = i.readFloat()
                val peaks = FloatArray(buckets * 3) { i.readFloat() }
                val peakData = PeakData(peaks, buckets, bucketUs, durationUs, sampleRate, channels, peakAmp)
                val frameCount = i.readInt()
                if (frameCount !in 0..500_000) return@withContext null
                val frameUs = i.readLong(); val fftSize = i.readInt(); val bandCount = i.readInt()
                val bands = ByteArray(frameCount * bandCount).also { i.readFully(it) }
                val means = FloatArray(bandCount) { i.readFloat() }
                val env = SpectrumEnvelope(bands, frameCount, frameUs, sampleRate, fftSize, bandCount, means)
                val grid = if (i.readBoolean()) {
                    val bpm = i.readDouble(); val conf = i.readDouble(); val interval = i.readLong()
                    val n = i.readInt().coerceAtMost(200_000)
                    BeatGrid(bpm, List(n) { i.readLong() }, conf, interval)
                } else null
                val vocalN = i.readInt().coerceAtMost(500_000)
                val vocal = FloatArray(vocalN) { i.readFloat() }
                val analysisFrameUs = i.readLong(); val analysisDuration = i.readLong()
                AudioAnalysis(peakData, env, grid, vocal, analysisFrameUs, analysisDuration, sampleRate)
            }
        } catch (_: Exception) { null }
    }

    suspend fun clearAnalysisCache() = withContext(Dispatchers.IO) {
        analysisDir.listFiles()?.forEach { it.delete() }
    }
}
