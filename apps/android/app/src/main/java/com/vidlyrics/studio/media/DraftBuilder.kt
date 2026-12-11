package com.vidlyrics.studio.media

import android.net.Uri
import com.vidlyrics.core.*
import com.vidlyrics.studio.data.ProjectStore
import com.vidlyrics.studio.util.displayName
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlin.coroutines.coroutineContext

internal enum class DraftRecipe(val label: String) { SONG("Song"), SCRIPT("Script"), SPEC("Timed JSON"), CURRENT("Current cut") }
internal data class DraftRequest(val recipe: DraftRecipe, val text: String, val textFile: Uri?, val soundtrack: Uri?,
                                 val artwork: Uri?, val theme: String?, val narrate: Boolean, val language: String?,
                                 val keepSoundtrack: Boolean = true)
internal data class StagedDraft(val project: Project, val notes: List<String>)

/** Stage media and validate a complete cut before the ViewModel commits one undo entry. */
internal class DraftBuilder(private val context: Context, private val store: ProjectStore) {
    suspend fun stage(base: Project, request: DraftRequest, report: (String) -> Unit): StagedDraft = withContext(Dispatchers.IO) {
        val active = coroutineContext
        report("Checking your inputs…")
        val text = request.textFile?.let { store.readText(it, MAX_DRAFT_TEXT) } ?: request.text
        val source = when (request.recipe) {
            DraftRecipe.SONG -> DraftSource.Song(text, request.textFile?.displayName(context.contentResolver),
                keepCurrentLyrics = request.textFile == null && request.text.isBlank())
            DraftRecipe.SCRIPT -> DraftSource.Script(text)
            DraftRecipe.SPEC -> DraftSource.Spec(text)
            DraftRecipe.CURRENT -> DraftSource.Current
        }
        val prepared = request.soundtrack?.let { uri ->
            report("Copying and checking the soundtrack…")
            val file = store.importAsset(uri)
            val probe = probeAudio(file.file, file.mimeType)
            require(probe.durationUs <= 7_200_000_000L) { "Use audio no longer than two hours." }
            // Verify actual decoding, not just container metadata. Full waveform analysis is a separate job.
            val info = decodeMono(file.file, { _, _ -> }, { !active.isActive }, MIX_RATE,
                rangeEndUs = minOf(probe.durationUs, 1_000_000))
            active.ensureActive()
            require(info.framesDecoded > 0) { "The soundtrack has no playable audio." }
            audioMetaFrom(file, probe) to probe
        }
        var input = base.copy(audio = base.audio.takeIf { request.keepSoundtrack },
            meta = base.meta.copy(language = request.language ?: base.meta.language))
        if (prepared != null && request.recipe == DraftRecipe.SONG) {
            val (meta, probe) = prepared
            input = input.copy(meta = input.meta.copy(title = input.meta.title.ifBlank { probe.title ?: meta.fileName.substringBeforeLast('.') }.take(300),
                artist = input.meta.artist.ifBlank { probe.artist.orEmpty() }.take(300)))
        }
        val draft = composeDraft(input, source, prepared?.first)
        var cut = draft.project
        request.theme?.let { theme ->
            val appearance = designFromTheme(theme, cut.design.aspectId)
            cut = cut.copy(design = cut.design.copy(themeId = appearance.themeId,
                typography = appearance.typography, motion = appearance.motion, accent = appearance.accent,
                background = if (cut.design.background.kind == BackgroundKind.IMAGE) cut.design.background else appearance.background,
                karaoke = if (isStoryboard(cut)) cut.design.karaoke else appearance.karaoke))
        }
        request.artwork?.let { uri ->
            report("Checking background artwork…")
            val image = store.importAsset(uri, maxBytes = 32L * 1024 * 1024)
            require(store.hasArtwork(image.assetId)) { "That artwork can't be decoded. Try a PNG, JPEG, or WebP image." }
            val design = cut.design
            cut = cut.copy(design = design.copy(background = design.background.copy(kind = BackgroundKind.IMAGE,
                assetId = image.assetId, scrim = maxOf(.3, design.background.scrim))))
        }
        if (request.narrate) cut = TextToSpeechVoiceover(context, store).narrateCut(cut) { index, total ->
            report("Generating offline narration · scene $index of $total…")
        }
        report("Validating the editable cut…")
        check(cut.audio?.let { store.hasAsset(it.assetId) } != false) { "Re-link the missing soundtrack or choose a replacement." }
        // Use the same field limits as project load before anything is committed to history.
        decodeProject(encodeProject(cut))
        active.ensureActive()
        StagedDraft(cut, draft.notes)
    }
}
