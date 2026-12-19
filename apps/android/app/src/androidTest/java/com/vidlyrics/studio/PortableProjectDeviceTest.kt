package com.vidlyrics.studio

import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.vidlyrics.core.*
import com.vidlyrics.studio.data.ProjectStore
import com.vidlyrics.studio.export.VideoExporter
import com.vidlyrics.studio.media.decodeMono
import com.vidlyrics.studio.render.AssetProvider
import com.vidlyrics.studio.render.FramePainter
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.math.abs

/** Web-produced bytes go through Android's actual local import, editor store and MP4 encoder. */
@RunWith(AndroidJUnit4::class)
class PortableProjectDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val store = ProjectStore(context)
    private fun temporary(ext: String) = File.createTempFile("portable-device-", ext, context.cacheDir)
    private fun webFixture() = instrumentation.context.assets.open("web-transfer.vidlyricsbundle").use { it.readBytes() }

    @Test fun webCutOpensWithItsMediaAndDeliversAudibleMp4() = runBlocking {
        val input = temporary(BUNDLE_EXTENSION)
        val output = temporary(".mp4")
        val returned = temporary(BUNDLE_EXTENSION)
        val legacy = temporary(".vidlyricsproject")
        val added = mutableListOf<String>()
        try {
            input.writeBytes(webFixture())
            val (project, missing) = store.importProjectFile(Uri.fromFile(input))
            added += project.id
            assertFalse(missing)
            assertNotEquals("prj_portable_fixture", project.id)
            assertEquals("Offline handoff", project.meta.title)
            assertEquals(listOf(120_000L, 1_020_000L), project.lyrics.lines.map { it.start })
            assertEquals(2_000_000L, project.export.rangeEndUs)
            assertEquals(550_000L, cardDurationUs(project))
            assertTrue(narrationIsCurrent(project))
            assertNotNull(store.audioFile(project))
            assertNotNull(store.voiceoverFile(project))
            assertTrue(store.hasArtwork(project.design.background.assetId!!))
            assertEquals(project, store.load(project.id))

            val painter = FramePainter(AssetProvider(store))
            val render = VideoExporter().render(project, store.audioFile(project), null, store.voiceoverFile(project), output, painter)
            assertTrue(render.error?.let { "${it.title}: ${it.detail}" }, render.ok)
            val metadata = MediaMetadataRetriever()
            try {
                metadata.setDataSource(output.absolutePath)
                assertEquals("320", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH))
                assertEquals("180", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT))
                assertEquals("yes", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
                val duration = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toDouble()
                assertEquals(2550.0, duration, 100.0)
                val frame = metadata.getFrameAtTime(900_000, MediaMetadataRetriever.OPTION_CLOSEST)
                assertNotNull("The returned MP4 must have a decodable frame", frame)
                frame?.let {
                    val pixel = it.getPixel(5, 5)
                    assertTrue("Transferred red artwork should be visible in the frame", (pixel ushr 16 and 255) > (pixel ushr 8 and 255) + 50)
                    it.recycle()
                }
            } finally { metadata.release() }
            fun peak(start: Long, end: Long): Float {
                var peak = 0f
                decodeMono(output, { samples, n ->
                    for (i in 0 until n) peak = maxOf(peak, abs(samples[i]))
                }, rangeStartUs = start, rangeEndUs = end)
                return peak
            }
            assertTrue("Intro card must not start the song early", peak(0, 200_000) < .02f)
            // Body peak after the intro card: bed 0.12 × musicGain 0.5 + narration
            // 0.24 × speechGain 0.9 ≈ 0.276 once the resampler keeps full length.
            val bodyPeak = peak(600_000, 1_200_000)
            assertTrue("The body contains the transferred audio (peak=$bodyPeak)", bodyPeak > .05f)

            store.exportPortableProject(project, Uri.fromFile(returned))
            val (reopened, reopenedMissing) = store.importProjectFile(Uri.fromFile(returned))
            added += reopened.id
            assertFalse(reopenedMissing)
            assertEquals(project.lyrics, reopened.lyrics)
            assertEquals(project.export, reopened.export)
            assertEquals(project.audio, reopened.audio)
            assertEquals(project.voiceover, reopened.voiceover)

            legacy.writeText(store.exportProjectFileText(project))
            val (relinked, legacyMissing) = store.importProjectFile(Uri.fromFile(legacy))
            added += relinked.id
            assertFalse(legacyMissing)
            assertEquals(project.audio, relinked.audio)
        } finally {
            for (id in added) store.delete(id)
            listOf(input, output, returned, legacy).forEach { it.delete() }
        }
    }

    @Test fun damagedBundlesDoNotPublishAProjectOrLeaveStagingFiles() = runBlocking {
        val file = temporary(BUNDLE_EXTENSION)
        val assets = File(context.filesDir, "assets")
        val before = store.list().map { it.id }.toSet()
        val beforeAssets = assets.list().orEmpty().toSet()
        val staging = File(context.cacheDir, "project-transfers")
        val beforeStaging = staging.list().orEmpty().toSet()
        try {
            val corrupted = webFixture()
            corrupted[corrupted.lastIndex] = (corrupted.last().toInt() xor 1).toByte()
            file.writeBytes(corrupted)
            val result = runCatching { store.importProjectFile(Uri.fromFile(file)) }
            assertTrue(result.exceptionOrNull()?.message?.contains("Media bytes do not match") == true)
            assertEquals(before, store.list().map { it.id }.toSet())
            assertEquals(beforeAssets, assets.list().orEmpty().toSet())
            assertEquals(beforeStaging, staging.list().orEmpty().toSet())
        } finally { file.delete() }
    }
}
