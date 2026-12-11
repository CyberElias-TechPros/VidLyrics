package com.vidlyrics.studio.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

private data class GuideSection(val title: String, val body: String)

private val SECTIONS = listOf(
    GuideSection("1 · Build a cut",
        "Tap New project, then Board → Build draft. Use Song with an original recording and lyrics, Script for prose, Timed JSON for supported VidLyrics specs, or Current cut to change only the layers you select. A draft is editable and undoable; it doesn't render anything."),
    GuideSection("2 · Review timing and sound",
        "Tap a board card to seek. Use Timing to edit lines, import timestamped lyrics or adjust estimates. For a song, use Auto-sync or tap each line to the audio clock. Tap compensation is available in Settings for Bluetooth or consistently late taps. Unlock adjacent storyboard scenes to change their order."),
    GuideSection("3 · Add artwork or an offline voice",
        "Choose a theme, aspect ratio and background. Safe-area guides show where platform controls may cover the video. Script and Timed JSON can use installed offline Android voices. If a timed scene is too short for its speech, extend the scene or shorten the spoken text. After editing narrated timing or text, regenerate the voice or remove it."),
    GuideSection("4 · Render a proof, then deliver",
        "Render a 10-second proof to check readability, cadence and sound. It doesn't change the full range. In Export, choose a supported codec, size and range. Render MP4 checks the completed tracks before delivery. If audio is expected and fails, no silent substitute is saved. Turn Include audio off only if silence is what you want."),
    GuideSection("5 · Keep a copy",
        "Full videos save to Movies/VidLyrics when supported. Use Open, Share or Save copy from the result card. Proofs are temporary. Use Export → Save portable project to keep the editable cut and media together. Open that file with Import on Android or Open project in the web studio. A JSON-only project still needs the original media."),
    GuideSection("Troubleshooting",
        "• Audio won't decode: try WAV or M4A/AAC.\n" +
        "• No offline voice: install one for the selected language in Android voice settings or build without narration.\n" +
        "• Render unavailable: try an H.264 proof, a shorter range or lower resolution, and check free space.\n" +
        "• Missing artwork or audio in an imported cut: re-link the original or choose replacement media.\n" +
        "• Advanced web scenes or extra tracks: open the original cut in the browser studio instead.")
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GuideScreen(onBack: () -> Unit) {
    Scaffold(topBar = {
        TopAppBar(title = { Text("Guide") }, navigationIcon = {
            IconButton(onClick = onBack) { Icon(Icons.Default.ArrowBack, contentDescription = "Back") }
        })
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(16.dp)
            .verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("From an idea to an MP4", style = MaterialTheme.typography.headlineMedium)
            Text("Build, review and deliver on your phone. This guide stays offline with the app.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
            SECTIONS.forEach { section ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(section.title, style = MaterialTheme.typography.titleMedium)
                        Text(section.body, style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}
