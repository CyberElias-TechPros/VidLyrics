package com.vidlyrics.core

import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.security.MessageDigest

const val BUNDLE_EXTENSION = ".vidlyricsbundle"
const val BUNDLE_MIME = "application/vnd.vidlyrics.bundle"
const val BUNDLE_MAX_MANIFEST = 16 * 1024 * 1024
const val BUNDLE_MAX_MEDIA = 256L * 1024 * 1024
const val BUNDLE_MAX_ASSET = 128L * 1024 * 1024
const val BUNDLE_MAX_ITEMS = 200
const val BUNDLE_MAGIC = "VLBUNDLE"
const val BUNDLE_MAX_FILE = BUNDLE_MAX_MEDIA + BUNDLE_MAX_MANIFEST + 8 + 4 + 64
internal const val BUNDLE_WEB_FORMAT = 10
private val safeId = Regex("[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}")
private val sha256 = Regex("[0-9a-f]{64}")

fun hasBundleMagic(prefix: ByteArray): Boolean = prefix.contentEquals(BUNDLE_MAGIC.toByteArray(Charsets.US_ASCII))

data class PortableCut(val project: Project, val assets: List<AssetRecord>)

private fun fingerprint(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).hex()
private fun ByteArray.hex(): String = joinToString("") { "%02x".format(it) }

/** The caller owns the stream and the directory into which verified bytes are staged. */
fun readProjectBundle(input: InputStream, openStagedAsset: (AssetRecord) -> OutputStream,
                      reserveBytes: (Long) -> Unit = {}, report: (String) -> Unit = {},
                      checkCancelled: () -> Unit = {}): PortableCut = try {
    val source = DataInputStream(input)
    report("Checking the editable cut…")
    require(hasBundleMagic(ByteArray(BUNDLE_MAGIC.length).also(source::readFully))) { "This file is not a VidLyrics portable project." }
    val length = source.readInt()
    require(length in 1..BUNDLE_MAX_MANIFEST) { "Invalid portable project metadata size." }
    val expected = ByteArray(64).also(source::readFully).toString(Charsets.US_ASCII)
    val bytes = ByteArray(length).also(source::readFully)
    require(fingerprint(bytes) == expected) { "The editable project did not pass its integrity check. Copy the file again." }
    checkCancelled()
    val text = try { Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString() }
        catch (_: CharacterCodingException) { throw IllegalArgumentException("The portable project metadata is not valid UTF-8.") }
    val cut = decodeBundleManifest(Json.parse(text))
    val unique = cut.assets.distinctBy { it.contentHash }
    reserveBytes(unique.sumOf { it.bytes })
    for ((i, record) in unique.withIndex()) {
        checkCancelled()
        report("Verifying media ${i + 1} of ${unique.size}…")
        openStagedAsset(record).use { copyChecked(source, it, record, checkCancelled) }
    }
    require(source.read() == -1) { "The portable file contains unexpected data after its media." }
    checkCancelled()
    cut
} catch (_: EOFException) {
    throw IllegalArgumentException("This portable project is incomplete. Copy the file again.")
}

/** Write into a private temporary destination first; publish only after this returns. */
fun writeProjectBundle(project: Project, assets: List<AssetRecord>, output: OutputStream,
                       openAsset: (AssetRecord) -> InputStream, report: (String) -> Unit = {}, checkCancelled: () -> Unit = {}) {
    val native = project.copy(formatVersion = PROJECT_FORMAT_VERSION, audio = project.audio?.let { it.copy(peaksAssetId = it.contentHash) })
    val manifest = jObj("kind" to jStr("vidlyrics.bundle"), "version" to jNum(1), "origin" to jStr("android"),
        "project" to encodeProject(native), "assets" to jArr(assets.map(::encodeAssetRecord)))
    decodeBundleManifest(manifest) // don't produce a file this editor could not open
    val bytes = Json.stringify(manifest, pretty = false).toByteArray(Charsets.UTF_8)
    require(bytes.size in 1..BUNDLE_MAX_MANIFEST) { "The editable project exceeds the 16 MiB metadata limit." }
    val destination = DataOutputStream(output)
    destination.writeBytes(BUNDLE_MAGIC)
    destination.writeInt(bytes.size)
    destination.writeBytes(fingerprint(bytes))
    destination.write(bytes)
    val unique = assets.distinctBy { it.contentHash }
    for ((i, record) in unique.withIndex()) {
        checkCancelled()
        report("Packing media ${i + 1} of ${unique.size}…")
        openAsset(record).use { source ->
            copyChecked(source, destination, record, checkCancelled)
            require(source.read() == -1) { "The bytes have changed for ${record.fileName}. Re-link the original media." }
        }
    }
    destination.flush()
}

private fun copyChecked(source: InputStream, destination: OutputStream, record: AssetRecord, checkCancelled: () -> Unit) {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(64 * 1024)
    var remaining = record.bytes
    while (remaining > 0) {
        checkCancelled()
        val count = source.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
        if (count < 0) throw EOFException()
        if (count == 0) continue
        digest.update(buffer, 0, count)
        destination.write(buffer, 0, count)
        remaining -= count
    }
    require(digest.digest().hex() == record.contentHash) { "Media bytes do not match the cut: ${record.fileName}. Re-link the original media or copy the file again." }
}

private fun decodeBundleManifest(raw: JsonValue): PortableCut {
    require(raw.asObject?.keys == setOf("kind", "version", "origin", "project", "assets") &&
        raw.string("kind") == "vidlyrics.bundle" && raw.double("version") == 1.0) { "Unsupported VidLyrics portable project format." }
    val projectValue = raw.get("project") ?: error("Missing portable project.")
    val web = when (raw.string("origin")) {
        "web" -> true
        "android" -> false
        else -> throw IllegalArgumentException("The portable project has an unknown origin.")
    }
    require(projectValue.get("formatVersion")?.asDouble == (if (web) BUNDLE_WEB_FORMAT else PROJECT_FORMAT_VERSION).toDouble()) {
        "Update VidLyrics to open this project version."
    }
    val assetsValue = raw.get("assets")?.asArray ?: throw IllegalArgumentException("Invalid portable media list.")
    require(assetsValue.size <= BUNDLE_MAX_ITEMS) { "A portable project can include up to 200 media references." }
    val assets = assetsValue.map(::decodeBundleAsset)
    require(assets.map { it.id }.toSet().size == assets.size) { "Duplicate media reference in the portable project." }
    for (sameHash in assets.groupBy { it.contentHash }.values) {
        require(sameHash.all { it.bytes == sameHash[0].bytes }) { "Conflicting sizes for the same portable asset." }
    }
    require(assets.distinctBy { it.contentHash }.sumOf { it.bytes } <= BUNDLE_MAX_MEDIA) { "Portable projects can include up to 256 MiB of media." }
    val prepared = if (web) prepareWebCut(projectValue) else projectValue
    val project = decodeProject(prepared)
    requireNoLostFields(prepared, encodeProject(project), "project", web)
    validateBundleReferences(project, assets)
    return PortableCut(if (web) adjustWebCut(project, projectValue) else project, assets)
}

private fun decodeBundleAsset(raw: JsonValue): AssetRecord {
    val record = AssetRecord(raw.string("id"), raw.string("kind"), raw.string("fileName"), raw.string("mimeType"),
        raw.long("bytes"), raw.string("contentHash"), raw.long("createdAt", -1))
    require(raw == encodeAssetRecord(record) && safeId.matches(record.id) && sha256.matches(record.contentHash) && record.createdAt in 0..9_007_199_254_740_991 &&
        record.kind in setOf("audio", "image") && record.fileName.length <= 512 && record.mimeType.length <= 128 &&
        record.bytes in 1..BUNDLE_MAX_ASSET) { "Invalid portable audio or image record (max 128 MiB per asset)." }
    return record
}

private fun validateBundleReferences(project: Project, assets: List<AssetRecord>) {
    val byId = assets.associateBy { it.id }
    val expected = mutableSetOf<String>()
    fun requireTrack(id: String, name: String, bytes: Long, hash: String) {
        val asset = byId[id]
        require(asset?.kind == "audio" && asset.bytes == bytes && asset.contentHash == hash) { "Missing or mismatched portable audio: $name." }
        expected += id
    }
    project.audio?.let { requireTrack(it.assetId, it.fileName, it.bytes, it.contentHash) }
    project.voiceover?.let { requireTrack(it.assetId, it.fileName, it.bytes, it.contentHash) }
    val background = project.design.background
    require(background.kind != BackgroundKind.IMAGE || !background.assetId.isNullOrEmpty()) { "Re-link the missing background artwork or choose another background." }
    background.assetId?.takeUnless(String::isEmpty)?.let { id ->
        require(byId[id]?.kind == "image") { "The portable project is missing its background artwork." }
        expected += id
    }
    require(project.design.brand.logoAssetId.isNullOrEmpty()) { "Android does not support image logos. Open this cut on the web." }
    require(byId.keys == expected) { "The portable project contains unreferenced media records." }
}

/** Detect numeric rounding, default substitution, and unknown fields in the native codec. */
private fun requireNoLostFields(raw: JsonValue, decoded: JsonValue?, path: String, web: Boolean) {
    when (raw) {
        is JsonValue.Obj -> {
            if (decoded?.asObject == null) lostField(path, web)
            raw.value.forEach { (key, value) -> requireNoLostFields(value, decoded.get(key), "$path.$key", web) }
        }
        is JsonValue.Arr -> {
            val other = decoded?.asArray
            if (other == null || raw.value.size != other.size) lostField(path, web)
            raw.value.forEachIndexed { index, value -> requireNoLostFields(value, other[index], "$path[$index]", web) }
        }
        else -> if (raw != decoded) lostField(path, web)
    }
}

private fun lostField(path: String, web: Boolean): Nothing {
    val field = path.take(160)
    if (web) unsupported("the setting at $field")
    throw IllegalArgumentException("The portable project contains an invalid or unsupported setting at $field.")
}
