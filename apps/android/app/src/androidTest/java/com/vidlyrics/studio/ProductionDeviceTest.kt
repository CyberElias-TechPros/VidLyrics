package com.vidlyrics.studio

import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.vidlyrics.core.*
import com.vidlyrics.studio.data.ProjectStore
import com.vidlyrics.studio.export.VideoExporter
import com.vidlyrics.studio.media.*
import com.vidlyrics.studio.render.AssetProvider
import com.vidlyrics.studio.render.FramePainter
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.math.PI
import kotlin.math.sin

/** Real SDK codec, muxer and Android Canvas tests, not mocks or web exports. */
@RunWith(AndroidJUnit4::class)
class ProductionDeviceTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val store = ProjectStore(context)
    private val painter = FramePainter(AssetProvider(store))
    private fun temporary(suffix: String) = File.createTempFile("device-proof-", suffix, context.cacheDir)

    @Test fun scriptBuildAndNarrationOnlyTrimDeliverPlayableMp4() = runBlocking {
        val draft = DraftBuilder(context, store).stage(Project(),
            DraftRequest(DraftRecipe.SCRIPT, "Check the body clock.", null, null, null, null, false, null)) { }
        assertTrue(draft.project.audio == null)
        assertEquals(LyricSource.SCRIPT, draft.project.lyrics.source)
        val voice = temporary(".wav")
        val output = temporary(".mp4")
        try {
            val quiet = MIX_RATE / 2
            PcmWaveWriter(voice).use { writer ->
                writer.silenceUntil(quiet.toLong())
                val tone = FloatArray(MIX_RATE) { (0.3 * sin(it * 440.0 * 2 * PI / MIX_RATE)).toFloat() }
                writer.write(tone, tone.size)
                writer.silenceUntil(2L * MIX_RATE)
            }
            val design = draft.project.design.copy(intro = CardSpec(true, "Proof", "", 250_000L))
            val project = draft.project.copy(design = design,
                voiceover = VoiceoverMeta("voice", "speech.wav", "audio/wav", voice.length(), "fixture", MIX_RATE,
                    2_000_000L, "fixture", narrationSignature(draft.project), true, 1.0, 1.0, 0),
                export = ExportSettings(width = 320, height = 180, fps = 24, videoBitrate = 650_000,
                    audioBitrate = 96_000, rangeStartUs = 500_000L, rangeEndUs = 1_500_000L))
            val result = VideoExporter().render(project, null, null, voice, output, painter)
            assertTrue(result.error?.let { "${it.title}: ${it.detail}" }, result.ok)
            val metadata = MediaMetadataRetriever()
            try {
                metadata.setDataSource(output.absolutePath)
                assertEquals("320", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH))
                assertEquals("180", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT))
                assertEquals("yes", metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
                val frame = metadata.getFrameAtTime(600_000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                assertNotNull("Decoder must read the finished video", frame)
                frame?.recycle()
            } finally { metadata.release() }
            var peak = 0f
            decodeMono(output, { samples, n ->
                for (i in 0 until n) peak = maxOf(peak, kotlin.math.abs(samples[i]))
            }, rangeStartUs = 400_000, rangeEndUs = 800_000)
            assertTrue("Narration must be audible after trim and intro, peak=$peak", peak > .12f)
        } finally { voice.delete(); output.delete() }
    }

    @Test fun stagedSongBuildPreservesTimestampsAndSilentExportIsExplicit() = runBlocking {
        val song = temporary(".wav")
        val output = temporary(".mp4")
        try {
            PcmWaveWriter(song).use { writer -> writer.write(FloatArray(MIX_RATE) { .12f }, MIX_RATE) }
            val source = "[00:00.05]Test timing\n[00:00.40]Still in time"
            val draft = DraftBuilder(context, store).stage(Project(),
                DraftRequest(DraftRecipe.SONG, source, null, Uri.fromFile(song), null, null, false, null)) { }.project
            assertEquals(50_000L, draft.lyrics.lines.first().start)
            assertEquals(400_000L, draft.lyrics.lines.last().start)
            assertNotNull(store.audioFile(draft))
            val selected = draft.copy(export = draft.export.copy(width = 320, height = 180, fps = 24, videoBitrate = 650_000))
            val rejected = VideoExporter().render(selected, null, null, null, output, painter)
            assertFalse("Missing required audio must not become a silent success", rejected.ok)
            val silent = selected.copy(export = selected.export.copy(includeAudio = false))
            val outcome = VideoExporter().render(silent, null, null, null, output, painter)
            assertTrue(outcome.error?.detail, outcome.ok)
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(output.absolutePath)
                assertNotEquals("yes", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO))
            } finally { retriever.release() }
        } finally { song.delete(); output.delete() }
    }

    @Test fun cancellationDoesNotLeaveAPartialArtifact() {
        val project = composeDraft(Project(), DraftSource.Script("Cancel without changing the cut.")).project
        val tiny = project.copy(export = project.export.copy(width = 320, height = 180, videoBitrate = 650_000))
        val output = temporary(".mp4")
        try {
            val outcome = VideoExporter().render(tiny, null, null, null, output, painter, shouldCancel = { true })
            assertTrue(outcome.cancelled)
            assertFalse(output.exists())
        } finally { output.delete() }
    }
}
