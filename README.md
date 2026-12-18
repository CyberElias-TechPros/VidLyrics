# VidLyrics

Turn a song and lyrics into a timed video **in your browser**. Export an MP4, matching captions, or an editable backup with the audio and artwork included. Your media stays on your device; no account is required.

**[Make a lyric video](https://vidlyrics.app/app)** · **[Try a song demo](https://vidlyrics.app/app?demo=song)** · [Check your browser](https://vidlyrics.app/support)

[![Rendered frame from Follow the Beat: a lyric over a twilight sky and waveform](examples/assets/follow-the-beat-frame.webp)](https://vidlyrics.app/app?demo=song)

The demo opens an editable copy of *Follow the Beat*: an 8-second original CC0 instrumental with timed lyrics and artwork. Press Play, change a line in **Timing**, then use **Export → Render video**. No speech model is needed.

## What you can make

| Workflow | Start here |
| --- | --- |
| **Lyric video** | **Import a song**, then paste lyrics, import timed lyrics, or use tap-sync. Review words and timing, choose a look, and preview the cut. Optional local Whisper is a starting point, not a substitute for checking sung words and repeated choruses. |
| **Script, storyboard or JSON video** | **Other ways to start** opens the advanced tools. Build text scenes, add artwork, or apply a declarative JSON spec. Local Piper narration is optional on a full speech-model build. |
| **Frame review and proof** | In **Preview → Frame review**, inspect the exact export frame, download a PNG or contact sheet, or render up to 10 seconds to check the target player. |
| **Pick your interface mode** | The header switcher offers **Beginner** (a guided workflow with only Script, Design and Export), **Pro** (the full studio — the default, and where existing projects open) and **Advanced** (Pro plus audio-reactive effect bindings and raw export settings). |
| **Move or back up a project** | **Projects → Save backup with media** saves a `.vidlyricsbundle`. Reopen it as a copy in another browser; the Android studio can import a [supported subset](docs/portable-projects.md). |

### Deliver the cut you previewed

Use **Export video** to open settings. **Render video** runs the codec plan shown for the chosen range and preset. H.264 and AAC are preferred on compatible devices; other MP4 codecs may not play on every target. If no audio encoder is available, a video-only MP4 plus matching WAV requires separate consent. Missing media needed by the render blocks delivery instead of silently disappearing.

Download **SRT or VTT** for the video cut (including intro, offset and trim), or **LRC / other lyric formats** on the original-track clock. Try the **Lightweight** 720p/24 fps preset or a short proof if 1080p is too slow for your device. A [local FFmpeg runner](docs/production-workflows.md#native-h264aac-fallback-offline-batch-runner) is available for H.264/AAC on a computer.

### Saved locally is not backed up

Applied edits autosave in this browser. **Projects** lets you open a prior revision as a copy or recover a conflicting edit without overwriting the other tab. Keep a portable backup outside browser storage. A JSON-only project does **not** include media.

On a production build, **Support** reports **Editor ready offline** separately from downloaded speech models. Let the editor cache finish before disconnecting. Some optional decoders and the speech runtime still need a first online use. Clearing site data removes local projects and downloads.

## Run and verify locally

```sh
npm ci
npm run dev
# Lint, types, unit tests, and a built shell without large speech weights
npm run verify
npx playwright install --with-deps chromium
npm run test:e2e
npm run test:offline
```

For the production speech release, run `npm run build` with access to model hosts, then `npm run test:release-voice`. The app-only build deliberately omits weights; the offline editor and demo work independently of them.

[Workflow guide](docs/production-workflows.md) · [Delivery and durability details](docs/reliable-delivery.md) · [Benchmarks and device checklist](docs/export-benchmark.md) · [Android](apps/android/README.md) · [Capabilities](docs/studio-capabilities.md) · [Original build brief](docs/archive/build-brief.md)
