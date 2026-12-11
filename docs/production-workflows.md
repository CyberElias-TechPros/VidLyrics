# Producing a video

Open the web studio at `/app`. The workflow bar follows one project through **Create → Timing → Design → Preview → Export**. Start with **Import a song** or **Try a song demo**. From a blank cut, **Other ways to start** opens script, storyboard, and code tools. All paths use the same editable timeline. Follow the suggested action or jump to any step. On phones, the workflow bar stays available in both the full-width inspector and the preview. Project and file operations are under **Actions**.

| Step | Tools it brings together |
| --- | --- |
| **Create** | Import and analyze a song, paste or import lyrics, transcribe locally, build storyboard scenes, apply a validated code template, or generate and sync narration. |
| **Timing** | Review uncertain words and tap-sync lyrics against the track, or inspect storyboard scene bounds, gaps, and transitions. |
| **Design** | Use track energy and scene direction to shape the look. Edit typography, visual backgrounds, motion, effects, karaoke, and audio layers; save styles as reusable presets. |
| **Preview** | Play and scrub the same timeline, then use **Compare aspect ratios** to check framing without changing the output settings. |
| **Export** | Choose output settings and render MP4, or download subtitles, a reusable spec, or a local project backup. |

The steps open the existing editor tools. Navigation does not regenerate speech, reapply a spec, or commit a draft. The project, undo history, clock, and autosave are shared across the steps. Unapplied script and code drafts stay in the current editing session; render and project downloads use the last applied scenes.

- **Script:** paste prose or a scene spec and choose **Build & narrate** or **Apply & narrate**. This generates speech on-device, then sets scene times from the audio. Regenerate after changing spoken copy. Select **Download WAV** to keep the exact recording. To put music under narration, add it as a Music layer in **Design → Audio layers** rather than replacing the original track.
- **Song:** choose a track. Import LRC, SRT, VTT, ASS or timed JSON if you have timings. For an empty timeline, **Create lyric video draft** uses local Whisper and applies a visual treatment. Alternatively **Transcribe audio** lets you inspect cues before replacing anything. With existing lyrics, **Keep lyrics · match…** matches recognized phrases in sequence; it skips unmatched and already confirmed lines. It is not phoneme-level alignment. The optional stereo centre filter can suppress panned accompaniment but cannot isolate centred drums from vocals; export always uses the original track.
- **Code/template:** open a template or paste a validated `vidlyrics.spec`. Edit and preview it, optionally narrate it, or export a silent composition. Script preferences and spoken overrides remain separate from on-screen typography.
- **Correct:** **Review uncertain timings** seeks just before a word. Edit its start/end in seconds and confirm. The edit is undoable, including changes to adjacent estimated boundaries. Repeated words have distinct IDs.
- **Direct:** under **Design → Scene director**, choose Sanctuary, Afterglow or Editorial, inspect the storyboard and apply it to one scene or all scenes. The director uses section evidence and the audio spectrum when available. Afterglow projects an animated perspective grid. The director is deterministic and rule-based, not a hosted LLM. Source words, timing, narration, layout content and image overrides survive the edit.
- **Deliver:** use **Projects** to reopen local work. If the original track is unavailable, **Re-link options** takes you to the exact-file relink. If enabled narration is stale or missing, **Fix narration** takes you to the voiceover controls: regenerate it, or explicitly turn off voiceover inclusion. These checks stop MP4 rendering, not subtitle or JSON-only download. Restore required media before rendering. **Export video** opens the options and **Render video** uses the displayed codec plan. An MP4/WAV split delivery requires explicit consent; keep both files. See [keeping and delivering a cut](reliable-delivery.md) for backup, conflicts, trim, captions and codec choices.

## Build one editable draft

In **Create**, choose **Build draft** to run the applicable production tools together rather than opening each inspector in turn:

| Starting point | What the build does |
| --- | --- |
| **Song** | Uses the current or selected original track, analyzes the audio and adds lyrics from a file or paste. Explicit cue times stay intact. Optional local Whisper can generate lyric cues, or match the timing of unconfirmed supplied lyrics without changing their words. |
| **Script** | Splits text into timed scenes. Opt into local Piper speech to set scene times from the generated narration instead of estimates. |
| **Code / template** | Validates the JSON and compiles its scenes, layout and timings. Optional narration starts at the authored cue times; it does not move them. |
| **Current cut** | Applies only the requested layers to the existing scenes, keeping original audio, narration, words and cue times. |

Choose any combination of background music, artwork, saved style and scene direction. Music goes onto a separate Music layer, trimmed to fit; it never replaces the original song. Artwork becomes the project background, so scene-specific backgrounds still take priority. A saved style sets the typography, motion, karaoke and accent; scene direction uses the track's energy when available. Nothing requires a model unless you select transcription or narration. Those options require the full model-pack build and run locally. A new script or code project can be silent.

To replace existing scenes with a different source, confirm the replacement. The original track and existing audio layers stay linked unless you explicitly select a different original song. The studio waits for the selected generation and asset writes before applying the cut. A cancelled or failed build leaves the previous cut unchanged; a completed build is one undoable edit and is autosaved. It opens **Timing** for review. Use **Preview** to check the cut, and **Export** only when ready. The manual tools are still available for editing individual scenes, words, assets or output settings.

## Review actual output frames

Open **Preview → Frame review**, or **Export → Review export frames**, after applying your edits. Opening review pauses playback; stepping through frames does not move the editor playhead unless you choose **Show on timeline**.

1. **Step or jump.** Use the previous/next buttons, ←/→, the slider, or the frame-index field. Frame **0** is the first frame of the selected export range, not necessarily the start of the cut. The readout shows both the index and absolute cut time. If the composition and output aspects differ, the preview shows the black bars that will be in the output. Use **Compare aspect ratios** separately to check a different composition format with guides.
2. **Save a still or a sheet.** **Download frame PNG** uses the configured output dimensions, without editor guides or confidence heat. Use **Download contact sheet PNG** for up to six labeled samples (first/last, card interiors, representative scene entries and other points as space permits). Click any sample to inspect it. Warnings identify missing visuals or a graphic block scaled down substantially at the sampled frame; they are not a full overlap or clipping scan. Both PNG downloads work without a supported video encoder.
3. **Render a short proof.** **Render short proof** encodes up to 10 seconds of the current range, starting on the selected frame. It uses the video settings and audio mix, and ends early near the end of the range. It downloads a separate `*-proof-fN.mp4` (and a matching WAV if you approved the separate-audio fallback). The Export panel shows progress, and **Cancel render** stops the job. The project and its full-delivery settings are not rewritten. If you’re testing playback compatibility, play the downloaded proof on the intended device.

The review only uses the last **applied** cut. It works on the frame grid before video compression; the PNG does not include compression artifacts. For a review that includes the title cards, set **Export → Advanced settings → Full cut** before opening it. The browser renderer uses a minimum export span of 200 ms. The Android studio’s own proof workflow is unchanged.

## Transfer the editable cut

Use **Projects → Save backup with media** (also **Export → Save portable project**) to download the applied timeline and its referenced media together. Open the `.vidlyricsbundle` as a new cut in the browser studio or import it in Android's project library. See [portable projects](portable-projects.md) for the shared feature subset, file limits and the web → Android proof and MP4 test. Use **Export project (JSON only)** for the batch-render workflow below.

## Native Android studio

On Android, start from **Board → Build draft**, then preview, make a short proof and deliver explicitly. See the [Android guide and build gates](../apps/android/README.md); the Kotlin app is distinct from the FFmpeg batch runner below.

## Native H.264/AAC fallback (offline batch runner)

A computer or trusted private render worker can render without a browser video encoder. Install Node 22, a local FFmpeg binary with `libx264` and AAC, then run from the checkout:

```sh
npm ci
npx playwright install --with-deps chromium
npm run render:native -- song.vidlyricsproject song.mp4 original.wav voiceover.wav background.png
# A spec without external assets renders silently:
npm run render:native -- scenes.spec.json scenes.mp4
```

Pass only assets needed by this project. The runner matches by SHA-256, not filename. For narrated projects use the WAV downloaded from the studio; a spec alone is not an audio recording. Missing media or stale enabled narration is an error. In-memory browser routes serve only supplied files; there is no upload, listening service or paid API. The runner validates input, uses the studio's frame painter in headless Chromium, streams PNG frames with backpressure to FFmpeg, and publishes the MP4 only after encoding succeeds. It refuses to overwrite an existing output. `FFMPEG_PATH` and `CHROMIUM_PATH` optionally select locally installed binaries.

Use the same fonts on both machines. This runner uses Chromium's audio decoder, writes H.264/AAC regardless of the browser codec choice, uses the same bounded mix reader including independent audio cues and buses, and limits the PCM16 WAV to 128 MiB. Pass the original cue files when the cut uses them. Use a shorter range for larger jobs. It is not a public multi-tenant job service. Web users do not download FFmpeg or native codecs.

## Verification

`npm run verify` runs lint, types, unit tests and an app-only build. `npm run test:e2e` includes an original two-tone song fixture, repeated SRT lyrics, word correction, direction, save/reopen and decoding actual exported audio. This fixture verifies synchronization mechanics, not recognition accuracy for real singers. PR CI also renders browser-exported project fixtures through FFmpeg and compares frames and audio. `npm run test:offline` checks the built shell from a cold first visit with no model downloads. Frame-review tests check the exact frame grid, local PNGs without WebCodecs (including at 320px), and an actual short MP4 with the expected first frame, audible audio and unchanged delivery settings. The browser suite also uses controlled worker responses to check draft completion, errors and cancellation. The full-pack speech workflow runs with actual model weights to exercise local narration and transcription. No browser-wide, visual-model or sung-word accuracy benchmark is implied by these checks.

**Save a reusable style:** under Design → My style presets, name and save the current typography, motion, karaoke and accent. The versioned library is device-local. Applying a style copies those values into the project as a single undoable edit; deleting the library entry does not change earlier exports or projects.

**Shape a song's dynamics:** Design → Track energy map suggests quiet, steady and lift spans from the decoded spectrum. Select a marker to seek, change its level, add another boundary, or remove it. Accepting/editing saves the map with the track hash. The director follows the accepted level at each cue midpoint. Energy is not evidence that a particular lyric is a chorus.
