# VidLyrics — native Android studio

Kotlin, Jetpack Compose, Media3, Android Canvas, EGL, MediaCodec and MediaMuxer. No WebView, bundled JavaScript, account, or `INTERNET` permission. Android OS backup settings can back up project metadata; the backup rules exclude imported media. Android 8.0+ (API 26) is the build target floor; codec, decoder and voice availability vary by device. For a browser/native comparison and design research, see [Studio capabilities and OpenMontage review](../../docs/studio-capabilities.md).

## Use the studio

1. Open or create a project. On **Board**, choose **Build draft**. Pick **Song** (recording + pasted lyrics or a timing file), **Script** (paragraphs or sentences), **Timed JSON** (declarative `vidlyrics.spec`) or **Current cut** (keep the lines and timings). Optionally choose a soundtrack, artwork and theme. In a script or spec, a music bed stops at the visual cut; it does not extend it or loop.
2. For a script or spec, optionally **Narrate with an installed offline voice**. Prose scenes are timed to measured speech. A spec's timings stay fixed: shorten speech or extend a scene if it doesn't fit. A build can be cancelled; a successful build is one undoable edit. Binaries staged by a cancelled build may remain in private storage so they cannot accidentally be deleted from another project's history or a running render.
3. Review the actual cut on **Board**. Tap a row to seek. Use **Timing** to edit words/lines; for songs, align from the waveform or use taps against the audio clock. A selected unlocked storyboard scene can be moved earlier/later if its neighbor doesn't overlap. Edits to narrated text/timing invalidate baked narration until regenerated or removed. Use **Design** for typography, backgrounds, guides, motion, title cards and aspect.
4. **Render 10 s proof** checks the device and renders a body excerpt starting near the playhead, with any enabled intro/outro. It does not change your saved range or publish to Movies. Listen and inspect the proof before a full export. **Export → Render MP4** uses the selected range and supported H.264 or HEVC, with AAC if audio is expected. If an audio encode or MP4 verification fails, the cut is unchanged and the unfinished file is not delivered.
5. A verified full MP4 is saved to **Movies/VidLyrics** on API 29+ when possible. Otherwise use **Save copy** to choose a folder. Use **Open** or **Share** on the result card. Proofs and private fallback results are in cache and aren't permanent backups. Use **Export → Save portable project** for a separate copy of the editable cut, source audio, background and narration. **Project (JSON only)** and subtitles are separate exports.

### Transfer a cut from the web

Use **Import** in the project library to open a `.vidlyricsbundle`. A compatible cut is copied to local storage with its media; no re-link or TTS regeneration is needed for current WAV narration. Files with unpreservable web features are rejected before a copy is saved. See the [handoff steps and limits](../../docs/portable-projects.md). Legacy `.vidlyricsproject` JSON still opens with local media re-linking where required.

### Supported timed JSON

Paste or open a `vidlyrics.spec` v1–v3 object (or a single `json` code fence). Android supports the main title/author/language, native theme, aspect/custom dimensions, frame rate, H.264/HEVC, solid/gradient/mesh/image/visualizer background styling, typography and native motion settings, karaoke, text watermark, and intro/outro cards. Use the file picker for artwork. Each scene accepts an ID, caption/title/quote layout, display text and subtext, optional distinct `narration`, optional `start`, `end` **or** `duration`, `pauseAfter`, speaker A/B, section, lock and line style. Times are seconds in this file. `duration: "auto"` or omitted timing uses a reading estimate. A/B speaker labels are not two distinct native voice selections.

```json
{
  "kind": "vidlyrics.spec",
  "version": 3,
  "title": "A studio in your pocket",
  "aspect": "9:16",
  "scenes": [
    {"layout": "title", "text": "Start with a story", "duration": 3},
    {"text": "Review the cut", "narration": "Review your cut before you deliver it.", "duration": 4}
  ]
}
```

This is an explicit subset. Sprites, charts, animated scene-specific backgrounds, custom provider voices, extra web audio cues and some other web features require the browser editor. Unsupported populated spec fields are rejected. Portable transfer does not expand what the Android renderer can represent. Android exports mixed PCM as mono AAC; stereo preservation and multitrack editing are future work. The preview playhead is the body clock; proofs and MP4s include enabled cards.

## Architecture

- **`:core`** is plain JVM Kotlin: strict file contracts, draft recipes, narration slots, timeline/frame state, timing/DSP, export planning and tests. No Android APIs or reflection in the codecs.
- **`app/media`** uses platform decoders and installed offline TTS. Decoding and mixing use bounded chunks; a temporary seekable PCM file lets preview and export mix against the same body clock. The Android player also provides a clock for silent scenes.
- **`app/ui/editor`** owns the project and one undo stack. Jobs stage input and check ownership before replacing a cut. The board derives its scene list from the applied cut, not a separate storyboard database.
- **`app/export`** checks encoder settings and storage, snapshots the cut, and uses a foreground service with progress and cancellation. It prepares AAC first, interleaves it with video, and inspects the closed MP4 before sending it to a destination. This checks structure, not scene quality; review a proof for legibility and mix.

## Verification and release

Install **JDK 17**, Android SDK **35**, Build Tools, and Platform Tools (or open this directory in a compatible Android Studio). With a configured SDK:

```bash
cd apps/android
./gradlew :core:check :app:assembleDebug :app:lintDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:connectedDebugAndroidTest  # emulator or physical device required
```

For JVM-only verification, use `./core/verify.sh` with `kotlinc` 2.0+ and a compatible Java runtime. The [Android CI workflow](../../.github/workflows/android.yml) builds and uploads a debug APK, then runs Android instrumentation on an API 35 emulator. Those tests cover a staged song, silent delivery, a trimmed narration-only AAC mix, video-frame decoding, cancellation, and importing the web-produced bundle before rendering an audible MP4 and saving a return bundle. The test mix uses generated PCM, not an Android TTS voice; real TTS requires a device/voice smoke test. The optional CTC speech aligner additionally requires an ONNX Android runtime dependency and a compatible imported model and vocabulary; it is not provided by the default APK.

**Verified in the coding workspace:** the JVM suite passed and the Android media, storage, render and ViewModel sources were checked with Kotlin 2.0.21 against API 35 and compile-only Jetpack signatures. That partial check is not a Compose, resource, Gradle, or APK build. This sandbox cannot download the Gradle distribution/Google Maven dependencies or run the Android emulator. No install, codec render, real TTS smoke test, signing or publication was run here. The CI gates must run before calling the app release-ready.

Before release, test at least an older API 26–28 device, a scoped-storage API 29–34 device, and API 35+. Check an ordinary H.264/AAC song, a portrait silent spec, a web-to-phone portable cut with original audio, narration and artwork, a real offline voice with and without music, unavailable TTS, device encoder rejection, a render cancelled during prepare and during frames, an app switch/screen lock, and save/open/share/reopen. Use the release owner's keystore locally or through their signed build pipeline; never commit it. Build the signed `:app:bundleRelease` after those gates pass.
