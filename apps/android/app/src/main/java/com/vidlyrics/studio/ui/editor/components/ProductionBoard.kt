package com.vidlyrics.studio.ui.editor.components

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.vidlyrics.core.*
import com.vidlyrics.studio.ui.editor.EditorState
import com.vidlyrics.studio.ui.editor.EditorViewModel
import com.vidlyrics.studio.ui.editor.Panel

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ProductionBoard(state: EditorState, viewModel: EditorViewModel, modifier: Modifier = Modifier) {
    val cut = state.project
    val lines = remember(cut.lyrics.lines) { cut.lyrics.lines.filter { it.text.isNotBlank() }.sortedBy { it.start } }
    val duration = remember(cut) { bodyDurationUs(cut) }
    val narrationCurrent = remember(cut) { narrationIsCurrent(cut) }
    val estimated = remember(lines) { lines.count { it.source == TimingSource.ESTIMATE } }
    val activeLine = if (state.playback.playing) remember(lines, state.playback.positionUs, cut.export.globalOffsetUs) {
        val time = state.playback.positionUs - cut.export.globalOffsetUs
        lines.lastOrNull { it.start <= time && it.end > time }?.id
    } else state.selectedLineId
    LazyColumn(modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(9.dp),
        contentPadding = PaddingValues(14.dp)) {
        item {
            Text("Production board", style = MaterialTheme.typography.titleLarge)
            Text("Build → Review → Deliver", style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary)
            Spacer(Modifier.height(8.dp))
            Text(if (lines.isEmpty()) "Start with a song, a script, or a timed JSON spec."
                else "${lines.size} ${if (isStoryboard(cut)) "scenes" else "lines"} · ${Time.formatDuration(duration)} body · ${cut.design.aspectId.wire}",
                style = MaterialTheme.typography.bodyMedium)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = viewModel::openDraft, enabled = !state.loading) { Text("Build draft") }
                if (lines.isNotEmpty()) {
                    OutlinedButton(onClick = { viewModel.setPanel(Panel.LYRICS) }) { Text("Edit timing") }
                    OutlinedButton(onClick = { viewModel.exportVideo(proof = true) }, enabled = !state.renderStatus.active) { Text("Render 10 s proof") }
                    TextButton(onClick = { viewModel.setPanel(Panel.EXPORT) }) { Text("Delivery") }
                }
            }
        }
        if (lines.isNotEmpty()) item {
            val routes = audioRoutes(cut, 0, true)
            val audio = when {
                state.audioMissing -> "Original audio missing"
                routes.master && routes.voice -> "Music + narration"
                routes.voice -> "Narration"
                routes.master -> "Original audio"
                else -> "Silent visual cut"
            }
            Text("$audio · ${if (cut.design.background.kind == BackgroundKind.IMAGE) "Artwork" else getTheme(cut.design.themeId).name}",
                style = MaterialTheme.typography.titleSmall)
            if (cut.voiceover?.enabled == true && !narrationCurrent) {
                Text("Narration needs regenerating after the timing or spoken text changed.", color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall)
            }
            if (estimated > 0) Text("$estimated estimated. Listen and adjust timing before delivery.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("Tap a card to seek. Proofs start at the playhead and don't change your export range.",
                style = MaterialTheme.typography.bodySmall)
            if (cut.design.intro.enabled) Text("Intro card · ${Time.formatDuration(cut.design.intro.durationUs)} on export",
                style = MaterialTheme.typography.labelMedium)
        }
        itemsIndexed(lines) { index, line ->
            val start = (line.start + cut.export.globalOffsetUs).coerceAtLeast(0)
            val end = (line.end + cut.export.globalOffsetUs).coerceAtLeast(start)
            Card(onClick = { viewModel.selectLine(line.id); viewModel.seek(start) }, modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = if (activeLine == line.id) MaterialTheme.colorScheme.primaryContainer
                    else MaterialTheme.colorScheme.surfaceContainerHigh)) {
                Column(Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("${(index + 1).toString().padStart(2, '0')} · ${Time.formatTimecode(start)} – ${Time.formatTimecode(end)}" +
                        if (line.source == TimingSource.ESTIMATE) " · Estimated" else "", style = MaterialTheme.typography.labelSmall)
                    Text(line.text, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                    if (isStoryboard(cut) && line.id == state.selectedLineId) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            TextButton(enabled = index > 0 && !line.locked, onClick = { viewModel.reorderScene(line.id, -1) }) { Text("Move earlier") }
                            TextButton(enabled = index < lines.lastIndex && !line.locked, onClick = { viewModel.reorderScene(line.id, 1) }) { Text("Move later") }
                        }
                    }
                }
            }
        }
        if (cut.design.outro.enabled) item { Text("Outro card · ${Time.formatDuration(cut.design.outro.durationUs)} on export",
            style = MaterialTheme.typography.labelMedium) }
    }
}
