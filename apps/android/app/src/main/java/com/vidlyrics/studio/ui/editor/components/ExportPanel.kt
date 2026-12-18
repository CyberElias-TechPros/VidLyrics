package com.vidlyrics.studio.ui.editor.components

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.vidlyrics.core.*
import com.vidlyrics.studio.export.OutputDelivery
import com.vidlyrics.studio.export.RenderPhase
import com.vidlyrics.studio.export.RenderRepository
import com.vidlyrics.studio.ui.components.LabeledSlider
import com.vidlyrics.studio.ui.components.SectionHeader
import com.vidlyrics.studio.ui.editor.EditorState
import com.vidlyrics.studio.ui.editor.EditorViewModel

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ExportPanel(state: EditorState, viewModel: EditorViewModel, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val settings = state.project.export
    val render = state.renderStatus.takeIf { it.projectId == state.project.id }
    // Same semantics as produceState(keys) { value = … } — a remembered state
    // refreshed whenever the project or media phase changes. Written this way
    // because lint's ProduceStateDetector fails to resolve the `value = …`
    // assignments in this call (ProduceStateDoesNotAssignValue false positive).
    var readiness by remember { mutableStateOf<Pair<DeliveryPlan, List<String>>?>(null) }
    LaunchedEffect(state.project, state.mediaPhase) {
        readiness = viewModel.inspectDelivery(state.project)
    }
    val problems = readiness?.second.orEmpty()
    val estimate = readiness?.first?.estimate
    val duration = remember(state.project) { bodyDurationUs(state.project).coerceAtLeast(1L) }
    val advanced = !state.simpleMode

    var pendingSubtitle by remember { mutableStateOf<SubtitleFormat?>(null) }
    var copySource by rememberSaveable { mutableStateOf<Uri?>(null) }
    val createVideoCopy = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("video/mp4")) { uri: Uri? ->
        val source = copySource
        copySource = null
        if (source != null && uri != null) viewModel.saveVideoCopy(source, uri)
    }
    val createSubtitle = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { uri: Uri? ->
        val format = pendingSubtitle
        if (uri != null && format != null) viewModel.exportSubtitle(format, uri)
        pendingSubtitle = null
    }
    val createBundle = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(BUNDLE_MIME)) { uri: Uri? ->
        if (uri != null) viewModel.exportPortableProject(uri)
    }
    val createProject = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri: Uri? ->
        if (uri != null) viewModel.exportProject(uri)
    }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState())
        .padding(horizontal = 14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {

        SectionHeader("Export preset", "Safe areas and bitrates chosen per platform.")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            EXPORT_PRESETS.take(9).forEach { preset ->
                FilterChip(selected = settings.presetId == preset.id,
                    onClick = { viewModel.setRenderPreset(preset) }, label = { Text(preset.label, style = MaterialTheme.typography.labelMedium) })
            }
        }
        getExportPreset(settings.presetId).note.let {
            Text(it, style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }

        if (advanced) {
            SectionHeader("Video")
            LabeledSlider("Frame rate", settings.fps.toFloat(), 12f..60f,
                { viewModel.setExport { copy(fps = it.toInt()) } }, "${settings.fps} fps")
            LabeledSlider("Video bitrate", settings.videoBitrate / 1_000_000f, 0.5f..40f,
                { viewModel.setExport { copy(videoBitrate = (it * 1_000_000).toInt()) } },
                "${settings.videoBitrate / 1_000_000} Mbps")
            LabeledSlider("Audio bitrate", settings.audioBitrate / 1000f, 48f..320f,
                { viewModel.setExport { copy(audioBitrate = (it * 1000).toInt()) } },
                "${settings.audioBitrate / 1000} kbps")
            var codecOpen by remember { mutableStateOf(false) }
            ExposedDropdownMenuBox(expanded = codecOpen, onExpandedChange = { codecOpen = it }) {
                OutlinedTextField(value = codecLabel(settings.codec), onValueChange = {},
                    readOnly = true, label = { Text("Codec") },
                    trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(codecOpen) },
                    modifier = Modifier.menuAnchor().fillMaxWidth())
                ExposedDropdownMenu(expanded = codecOpen, onDismissRequest = { codecOpen = false }) {
                    listOf(CodecId.H264, CodecId.HEVC).forEach { codec ->
                        DropdownMenuItem(text = { Text(codecLabel(codec)) },
                            onClick = { viewModel.setExport { copy(codec = codec) }; codecOpen = false })
                    }
                }
            }
            Text("The selected codec is checked at this size, frame rate and bitrate. No silent codec substitution.",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Include audio", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            Switch(checked = settings.includeAudio, onCheckedChange = { enabled -> viewModel.setExport { copy(includeAudio = enabled) } })
        }

        SectionHeader("Range", "Render a short proof before the full video.")
        LabeledSlider("Start", settings.rangeStartUs / 1_000_000f, 0f..duration / 1_000_000f,
            { viewModel.setExport { copy(rangeStartUs = (it * 1_000_000).toLong()) } },
            Time.formatClock(settings.rangeStartUs))
        LabeledSlider("End", settings.rangeEndUs / 1_000_000f, 0f..duration / 1_000_000f,
            { viewModel.setExport { copy(rangeEndUs = (it * 1_000_000).toLong()) } },
            Time.formatClock(settings.rangeEndUs))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TextButton(onClick = { viewModel.setExport { copy(rangeStartUs = 0, rangeEndUs = duration) } }) {
                Text("Full cut")
            }
            TextButton(onClick = { viewModel.setExport { copy(rangeStartUs = 0, rangeEndUs = minOf(duration, 30_000_000)) } }) {
                Text("First 30 s")
            }
        }

        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Before you render", style = MaterialTheme.typography.titleMedium)
                Text("${settings.width}×${settings.height} · ${settings.fps} fps${estimate?.let { " · ${it.frames} frames" }.orEmpty()}",
                    style = MaterialTheme.typography.bodyMedium)
                if (estimate == null) Text("Checking encoders, audio and storage…", style = MaterialTheme.typography.bodySmall)
                else {
                    Text("Estimated ${Time.formatBytes(estimate.outputBytes)} · ${Time.formatDuration(readiness?.first?.durationUs ?: 0L)} with cards",
                        style = MaterialTheme.typography.bodyMedium)
                    readiness?.first?.warnings.orEmpty().forEach { Text("• $it", style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.secondary) }
                }
                if (problems.isNotEmpty()) {
                    problems.forEach { Text("• $it", style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.error) }
                }
            }
        }

        if (render?.active == true) {
            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(
                containerColor = MaterialTheme.colorScheme.primaryContainer)) {
                Column(Modifier.padding(14.dp)) {
                    Text(render.message.ifBlank { "Rendering…" }, style = MaterialTheme.typography.titleMedium)
                    LinearProgressIndicator(progress = { render.progress }, Modifier.fillMaxWidth().padding(vertical = 8.dp))
                    Text("${render.framesDone} / ${render.framesTotal} frames",
                        style = MaterialTheme.typography.labelMedium)
                    OutlinedButton(onClick = { RenderRepository.requestCancel() }) {
                        Icon(Icons.Default.Cancel, contentDescription = null)
                        Spacer(Modifier.width(6.dp)); Text("Stop render")
                    }
                }
            }
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { viewModel.exportVideo() },
                    enabled = readiness != null && problems.isEmpty() && !state.renderStatus.active && !state.loading) {
                    Text("Render MP4")
                }
                OutlinedButton(onClick = { viewModel.exportVideo(proof = true) },
                    enabled = !state.renderStatus.active && !state.loading && state.project.lyrics.lines.isNotEmpty()) {
                    Text("10 s proof")
                }
            }
            if (state.renderStatus.active) Text("Another project's render is running.", style = MaterialTheme.typography.bodySmall)
        }
        if (render?.phase == RenderPhase.FAILED || render?.phase == RenderPhase.CANCELLED) {
            Text(render.error?.detail ?: render.message, style = MaterialTheme.typography.bodyMedium,
                color = if (render.phase == RenderPhase.FAILED) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val result = render?.resultUri
        if (render?.phase == RenderPhase.COMPLETE && result != null) {
            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.tertiaryContainer)) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(if (render.proof) "Proof ready" else "Delivery ready", style = MaterialTheme.typography.titleMedium)
                    Text(render.message, style = MaterialTheme.typography.bodyMedium)
                    Text(Time.formatBytes(render.resultBytes), style = MaterialTheme.typography.labelSmall)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        TextButton(onClick = {
                            val intent = Intent(Intent.ACTION_VIEW).apply {
                                setDataAndType(result, "video/mp4")
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            }
                            try { context.startActivity(intent) }
                            catch (_: Exception) { viewModel.notify("warning", "No video player available", "Save a copy instead.") }
                        }) { Text("Open") }
                        TextButton(onClick = { copySource = result; createVideoCopy.launch(render.fileName) }) { Text("Save copy") }
                        TextButton(onClick = {
                            try { OutputDelivery.shareVideo(context, result, render.fileName) }
                            catch (_: Exception) { viewModel.notify("warning", "Couldn't share this file", "Save a copy instead.") }
                        }) {
                            Icon(Icons.Default.Share, contentDescription = null)
                            Spacer(Modifier.width(4.dp)); Text("Share")
                        }
                    }
                }
            }
        }

        SectionHeader("Also export")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            SubtitleFormat.entries.forEach { format ->
                OutlinedButton(onClick = {
                    pendingSubtitle = format
                    createSubtitle.launch(suggestedFileName(state.project, format.extension))
                }) { Text(format.label) }
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Button(enabled = state.projectTransfer == null,
                onClick = { createBundle.launch(suggestedFileName(state.project, BUNDLE_EXTENSION)) }) {
                Text("Save portable project")
            }
            OutlinedButton(enabled = state.projectTransfer == null,
                onClick = { createProject.launch(suggestedFileName(state.project, ".vidlyricsproject")) }) {
                Text("Project (JSON only)")
            }
            OutlinedButton(onClick = { viewModel.synthesizeVoiceover() }, enabled = state.project.lyrics.lines.isNotEmpty()) {
                Text(if (isStoryboard(state.project)) "Generate narration" else "Add spoken guide")
            }
        }
        Text("Portable projects include media. JSON-only projects require the original media to be re-linked.",
            style = MaterialTheme.typography.bodySmall)
        state.projectTransfer?.let { progress ->
            LinearProgressIndicator(Modifier.fillMaxWidth())
            Text(progress, style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = viewModel::cancelProjectTransfer) { Text("Cancel transfer") }
        }
        if (state.project.voiceover != null) {
            TextButton(onClick = { viewModel.disableVoiceover() }) { Text("Remove voiceover") }
        }
        if (!state.speechPackStatus.installed) {
            Text("Optional: install a local CTC model in Settings for word-level alignment.",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.height(24.dp))
    }
}
