package com.vidlyrics.studio.export

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

/** Writes finished files where the user asked, or into the public video library. */
object OutputDelivery {

    fun tempOutput(context: Context): File {
        val dir = File(context.cacheDir, "renders").apply { mkdirs() }
        val aliveAfter = System.currentTimeMillis() - 86_400_000L
        dir.listFiles()?.filter { it.isFile && it.lastModified() < aliveAfter }?.forEach { it.delete() }
        return File.createTempFile("render-", ".mp4", dir)
    }

    fun saveCopy(context: Context, source: Uri, dest: Uri): Boolean = try {
        require(source != dest) { "Select a different file name." }
        context.contentResolver.openInputStream(source)?.use { input ->
            context.contentResolver.openOutputStream(dest, "wt")?.use { input.copyTo(it, 128 * 1024) } != null
        } ?: false
    } catch (_: Exception) { false }

    /** API 29+ scoped-storage safe insertion into Movies/VidLyrics. */
    fun insertIntoMediaStore(context: Context, file: File, displayName: String, cancelled: () -> Boolean = { false }): Uri? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val values = ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, displayName)
            put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
            put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/VidLyrics")
            put(MediaStore.Video.Media.IS_PENDING, 1)
        }
        val uri = runCatching { context.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) }
            .getOrNull() ?: return null
        return try {
            context.contentResolver.openOutputStream(uri)?.use { out ->
                file.inputStream().buffered().use { input ->
                    val buffer = ByteArray(128 * 1024)
                    while (true) {
                        check(!cancelled())
                        val count = input.read(buffer)
                        if (count < 0) break
                        out.write(buffer, 0, count)
                    }
                }
            } ?: error("Cannot open the destination.")
            check(!cancelled())
            values.clear()
            values.put(MediaStore.Video.Media.IS_PENDING, 0)
            check(context.contentResolver.update(uri, values, null, null) > 0)
            uri
        } catch (_: Exception) {
            runCatching { context.contentResolver.delete(uri, null, null) }
            null
        }
    }

    fun shareVideo(context: Context, uri: Uri, title: String) {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "video/mp4"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData = android.content.ClipData.newUri(context.contentResolver, title, uri)
        }
        context.startActivity(Intent.createChooser(intent, "Share video"))
    }

    fun writeTextToUri(context: Context, uri: Uri, text: String): Boolean = try {
        context.contentResolver.openOutputStream(uri, "w")?.use { out ->
            out.write(text.toByteArray(Charsets.UTF_8))
        } ?: false
        true
    } catch (_: Exception) { false }
}
