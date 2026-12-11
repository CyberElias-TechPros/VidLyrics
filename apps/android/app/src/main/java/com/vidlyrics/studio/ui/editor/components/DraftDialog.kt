package com.vidlyrics.studio.ui.editor.components

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.vidlyrics.core.MAX_DRAFT_TEXT
import com.vidlyrics.core.THEMES
import com.vidlyrics.core.isStoryboard
import com.vidlyrics.studio.media.DraftRecipe
import com.vidlyrics.studio.media.DraftRequest
import com.vidlyrics.studio.ui.editor.EditorState
import com.vidlyrics.studio.ui.editor.EditorViewModel

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DraftDialog(state: EditorState, viewModel: EditorViewModel) {
    val project = state.project
    var recipe by rememberSaveable(project.id) { mutableStateOf(if (project.lyrics.lines.isEmpty()) "SONG" else "CURRENT") }
    val selected = DraftRecipe.valueOf(recipe)
    var songText by remember(project.id) { mutableStateOf(viewModel.draftTextFor(DraftRecipe.SONG)) }
    var scriptText by remember(project.id) { mutableStateOf(viewModel.draftTextFor(DraftRecipe.SCRIPT)) }
    var specText by remember(project.id) { mutableStateOf(viewModel.draftTextFor(DraftRecipe.SPEC)) }
    var songFile by rememberSaveable(project.id) { mutableStateOf<Uri?>(null) }
    var scriptFile by rememberSaveable(project.id) { mutableStateOf<Uri?>(null) }
    var specFile by rememberSaveable(project.id) { mutableStateOf<Uri?>(null) }
    var soundtrack by rememberSaveable(project.id) { mutableStateOf<Uri?>(null) }
    var keepSoundtrack by rememberSaveable(project.id) { mutableStateOf(true) }
    var artwork by rememberSaveable(project.id) { mutableStateOf<Uri?>(null) }
    var theme by rememberSaveable(project.id) { mutableStateOf<String?>(null) }
    var narrate by rememberSaveable(project.id) { mutableStateOf(false) }
    var language by rememberSaveable(project.id) { mutableStateOf(project.meta.language) }
    var pendingTextFor by rememberSaveable { mutableStateOf(recipe) }
    val busy = state.draftProgress != null
    val chooseText = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) when (DraftRecipe.valueOf(pendingTextFor)) {
            DraftRecipe.SONG -> songFile = uri
            DraftRecipe.SCRIPT -> scriptFile = uri
            DraftRecipe.SPEC -> specFile = uri
            DraftRecipe.CURRENT -> Unit
        }
    }
    val chooseTrack = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) soundtrack = uri }
    val chooseArt = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) artwork = uri }
    val text = when (selected) {
        DraftRecipe.SONG -> songText
        DraftRecipe.SCRIPT -> scriptText
        DraftRecipe.SPEC -> specText
        DraftRecipe.CURRENT -> ""
    }
    val textFile = when (selected) {
        DraftRecipe.SONG -> songFile
        DraftRecipe.SCRIPT -> scriptFile
        DraftRecipe.SPEC -> specFile
        DraftRecipe.CURRENT -> null
    }
    val existingLyrics = !isStoryboard(project) && project.lyrics.lines.isNotEmpty()
    val allowed = when (selected) {
        DraftRecipe.CURRENT -> project.lyrics.lines.isNotEmpty()
        DraftRecipe.SONG -> (soundtrack != null || (project.audio != null && keepSoundtrack && !state.audioMissing)) &&
            (text.isNotBlank() || textFile != null || existingLyrics)
        else -> text.isNotBlank() || textFile != null
    }
    val spoken = selected == DraftRecipe.SCRIPT || selected == DraftRecipe.SPEC

    Dialog(onDismissRequest = { viewModel.cancelDraft(close = true) }) {
        Surface(shape = MaterialTheme.shapes.extraLarge, tonalElevation = 6.dp,
            modifier = Modifier.widthIn(max = 560.dp).fillMaxWidth()) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Build draft", style = MaterialTheme.typography.headlineSmall)
                Text("Choose one starting point. Add a soundtrack or artwork, then review the editable cut before rendering.",
                    style = MaterialTheme.typography.bodyMedium)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DraftRecipe.entries.forEach { item -> FilterChip(selected = item == selected, enabled = !busy,
                        onClick = { recipe = item.name }, label = { Text(item.label) }) }
                }
                Text(when (selected) {
                    DraftRecipe.SONG -> "Add the original recording and lyrics. Timestamped lyric files keep their cue timing."
                    DraftRecipe.SCRIPT -> "Turn prose into sequential scenes. Narration is optional."
                    DraftRecipe.SPEC -> "Use VidLyrics JSON with caption, title, or quote scenes. It is read as data, not run as code."
                    DraftRecipe.CURRENT -> "Keep the current lines and timings; update only the layers you select."
                }, style = MaterialTheme.typography.bodySmall)
                if (selected != DraftRecipe.CURRENT) {
                    val label = when (selected) {
                        DraftRecipe.SONG -> "Lyrics"
                        DraftRecipe.SCRIPT -> "Script"
                        else -> "Video spec JSON"
                    }
                    if (textFile == null) OutlinedTextField(text, onValueChange = { value ->
                        if (value.length <= MAX_DRAFT_TEXT) when (selected) {
                            DraftRecipe.SONG -> { songText = value; viewModel.setDraftText(selected, value) }
                            DraftRecipe.SCRIPT -> { scriptText = value; viewModel.setDraftText(selected, value) }
                            DraftRecipe.SPEC -> { specText = value; viewModel.setDraftText(selected, value) }
                            DraftRecipe.CURRENT -> Unit
                        }
                    }, label = { Text(label) }, enabled = !busy, minLines = 3, maxLines = 6,
                        placeholder = { Text(when {
                            selected == DraftRecipe.SONG && existingLyrics -> "Leave blank to use existing lyrics"
                            selected == DraftRecipe.SPEC -> "Paste a VidLyrics video spec"
                            else -> "Paste or type here"
                        }) }, modifier = Modifier.fillMaxWidth())
                    if (selected == DraftRecipe.SPEC && text.isEmpty() && textFile == null) {
                        TextButton(enabled = !busy, onClick = { specText = SAMPLE_SPEC; viewModel.setDraftText(selected, SAMPLE_SPEC) }) { Text("Use example spec") }
                    }
                    DraftFileRow("Choose text file", textFile, null, busy,
                        select = { pendingTextFor = recipe; chooseText.launch(arrayOf("*/*")) },
                        clear = { when (selected) {
                            DraftRecipe.SONG -> songFile = null
                            DraftRecipe.SCRIPT -> scriptFile = null
                            DraftRecipe.SPEC -> specFile = null
                            DraftRecipe.CURRENT -> Unit
                        } })
                }
                DraftFileRow(if (selected == DraftRecipe.SONG) "Choose original audio" else "Choose music bed", soundtrack,
                    project.audio?.fileName?.takeIf { keepSoundtrack && !state.audioMissing }, busy,
                    select = { chooseTrack.launch(arrayOf("audio/*", "application/ogg", "*/*")) }, clear = { soundtrack = null })
                if (selected != DraftRecipe.SONG && soundtrack == null && project.audio != null) {
                    TextButton(enabled = !busy, onClick = { keepSoundtrack = !keepSoundtrack }) {
                        Text(if (keepSoundtrack) "Build without current audio" else "Keep the current audio")
                    }
                    if (!keepSoundtrack) Text("The current audio will be removed from this cut.", style = MaterialTheme.typography.bodySmall)
                }
                DraftFileRow("Choose artwork", artwork, if (project.design.background.assetId != null) "Keep current artwork" else null,
                    busy, select = { chooseArt.launch(arrayOf("image/*")) }, clear = { artwork = null })
                Text("Look", style = MaterialTheme.typography.labelLarge)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(theme == null, onClick = { theme = null }, label = { Text("Keep") }, enabled = !busy)
                    THEMES.take(4).forEach { item -> FilterChip(theme == item.id, onClick = { theme = item.id },
                        label = { Text(item.name) }, enabled = !busy) }
                }
                if (spoken) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Switch(checked = narrate, onCheckedChange = { narrate = it }, enabled = !busy)
                        Text("Narrate with an installed offline voice", style = MaterialTheme.typography.bodyMedium)
                    }
                    if (narrate) OutlinedTextField(language, { if (it.length <= 16) language = it }, enabled = !busy,
                        label = { Text("Language tag (e.g. en, fr)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                }
                if (selected != DraftRecipe.CURRENT && project.lyrics.lines.isNotEmpty()) {
                    Text("This replaces the current lines and narration. One Undo restores the previous cut.",
                        style = MaterialTheme.typography.bodySmall)
                }
                state.draftProgress?.let {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    Text(it, style = MaterialTheme.typography.bodySmall)
                }
                state.draftError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(enabled = allowed && !busy, onClick = {
                        viewModel.buildDraft(DraftRequest(selected, text, textFile, soundtrack, artwork, theme, spoken && narrate,
                            language.trim().takeIf { spoken && narrate && it.isNotBlank() },
                            keepSoundtrack = selected == DraftRecipe.SONG || keepSoundtrack))
                    }) { Text("Build editable cut") }
                    TextButton(onClick = { viewModel.cancelDraft(close = !busy) }) { Text(if (busy) "Stop building" else "Close") }
                }
            }
        }
    }
}

@Composable
private fun DraftFileRow(label: String, uri: Uri?, existing: String?, busy: Boolean, select: () -> Unit, clear: () -> Unit) {
    Column {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(onClick = select, enabled = !busy) { Text(label) }
            if (uri != null) TextButton(onClick = clear, enabled = !busy) { Text("Clear") }
        }
        (uri?.lastPathSegment?.substringAfterLast('/') ?: existing)?.let { Text(it,
            style = MaterialTheme.typography.bodySmall, maxLines = 2) }
    }
}

private const val SAMPLE_SPEC = """{
  "kind": "vidlyrics.spec",
  "version": 3,
  "title": "A studio in your pocket",
  "aspect": "9:16",
  "scenes": [
    {"layout": "title", "text": "Start with a story", "duration": 3},
    {"text": "Review the cut before you deliver it.", "duration": 4}
  ]
}"""
