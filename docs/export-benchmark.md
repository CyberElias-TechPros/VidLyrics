# Export and timing benchmarks

## Reproduce the 3-minute export

The **Night Current** fixture is original CC0 synth accompaniment, not a recording of a singer. It has 180 seconds of 48 kHz stereo PCM, 45 cue-timed lyric lines (including a repeated phrase), and the [CC0 Moonbot artwork](../examples/assets/LICENSE.md). It exercises a song-length encode and audio mix, not transcription. No external audio or speech model is required.

```sh
npm ci
npx playwright install --with-deps chromium
npm run build:app-only
npm run preview  # keep this running at http://127.0.0.1:4173
# In another terminal, with no other exports running:
npm run bench:export
npm run bench:export -- --lightweight
```

The runner imports through the editor UI. It starts a render, waits for frame progress, cancels, checks for no download or temporary output, then renders the same cut again and checks dimensions, frame count, audio channels and duration. It writes the inputs, MP4 and JSON measurement to `renders/song-benchmark/` (ignored by Git). `CHROMIUM_PATH` selects a local compatible Chromium binary; `VIDLYRICS_BENCH_DIR` changes the artifact location. `npm run bench:export -- --fixture-only` creates the input files without running a browser. Full playback/decoding can also be checked with `ffmpeg -v error -i <output.mp4> -f null -`.

### Sandbox measurements

One run per preset in an isolated Linux sandbox with 2 logical Xeon @ 2.60 GHz CPUs, about 3.85 GiB RAM, headless Chromium 158.0.8127.0 and temporary disk output (OPFS). Both downloads had H.264 video and stereo 48 kHz Opus; video duration was 180.000 s and the audio track was 180.020 s (packet padding). Both full downloads decoded with FFmpeg without errors. These are **not physical-device results or a before/after speedup measurement**.

| Same 180 s cut | Video frames | Click → verified download | Including download copy | MP4 size | Chromium PSS before render → sampled retry peak | Cancel → ready again |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| YouTube, 1920×1080 · 30 fps · 8 Mbps target | 5,400 | 120.0 s | 122.3 s | 28.77 MiB | 558 → 709 MiB | 0.63 s |
| Lightweight, 1280×720 · 24 fps · 2.5 Mbps target | 4,320 | 47.0 s | 48.5 s | 16.71 MiB | 558 → 671 MiB | 0.37 s |

Both runs cancelled after initial frame progress (the sampled label read 10 frames); neither downloaded anything or left a temp file, and both retries completed without a reload. Preparing/importing the fixture before rendering took about 9 s. Memory is proportional set size (PSS) summed across the headless Chromium process tree, sampled once per second, **not** JS heap, hardware/GPU memory or an absolute peak. File size depends on motion, content and encoder; the 1080p estimated file is larger than the 128 MiB memory fallback even though the measured file fits. Use the disk writer or a smaller preset when the estimate exceeds the fallback.

A separate short parity check decoded browser and local FFmpeg renders of a 36-frame trimmed cut with an intro, a master tone and a half-gain SFX cue. Minimum frame SSIM was **0.992177** (gate ≥0.93); on the cue windows, browser/FFmpeg RMS was **0.21265/0.21241** for the track and **0.09902/0.09891** for SFX. Intro and the gap remained quiet. The earlier browser/FFmpeg proof and device Android gates are separate.

## Physical phone and modest laptop checklist — not run here

1. Use a fresh browser profile or an empty test site (back up existing work first). Record device/SoC, RAM, OS, exact browser version, battery/charging/thermal state, available disk and **Support** capabilities. Test a modest laptop and a mid-range phone; test each target browser separately. Use the same HTTPS build and fixture files above. For an additional realistic workload, use a licensed 3-minute song with vocals and a hand-timed caption file. Do not upload a private track to obtain timings.
2. First visit only the landing page, wait for **Editor ready offline** in Support, then turn on airplane mode/disable networking. Open `/app` directly and cold reload. Open the demo, play and edit it, export a proof and make a portable backup. Verify this without downloading speech models. On a full-pack release, separately warm the selected models online and rerun one narration and one transcription offline; record actual generation and status, not simply cached-weight presence.
3. Import the fixture WAV and SRT, use **Design → Choose image** for the PNG (or drop it), and select **Export → YouTube**. Set **Advanced settings → Full cut**; verify 180 s, 1920×1080 and 30 fps. Record the disclosed codecs and whether **Export complete** reports temporary disk or memory output. Run one short proof, then a full render with the tab foreground. Stopwatch from pressing **Render video** to download; record bytes, memory, dropped/tab crashes and device thermal behavior. Use OS process memory/Chromium Task Manager or Android `adb shell dumpsys meminfo` with the test browser isolated. Record the method and sampling interval; mark memory unavailable rather than substituting JS heap. Run three times per preset if comparing speeds; include failures in the report.
4. Cancel another run near 25% (and optionally during final mux/validation). Record time until the button is available and confirm no partial download. Retry the **same** cut; reopen the cut after reload and recheck playback. Repeat with **Lightweight** 720p24. Play each full download in the target device/player; verify audio at the intro/body, middle and end, subtitle attachment and visible karaoke. Report codec unsupported, WAV split, quota, background throttling and thermal failures separately. Do not infer target-player compatibility from an encoder probe.
5. Check the [Android release gates](../apps/android/README.md) separately. Browser Playwright mobile viewports aren't Android device runs. Full-model speech release tests (`npm run build && npm run test:release-voice`) require access to upstream weight hosts; only the pack dry run and the app-only browser tests were available in this sandbox.

## Repeated choruses: measure repairs, not just matched phrases

`apps/web/tests/chorusEffort.test.ts` supplies a 15-second authored timing reference with five lines, three occurrences of **Go again** with different word holds, and controlled segment timings. A line needs correction if either boundary differs by **more than 100 ms**; the shared interior boundary of the two refrain words is counted once. The review queue counts all uncertain words, including good estimates that still need listening. Word repair counts are not added to line repair counts when a line also needs moving.

| Input to the editor | Lines needing boundary repair (of 5) | Refrain lines needing repair (of 3) | Refrain word joins off >100 ms (of 3) | Words flagged for listening (of 12) |
| --- | ---: | ---: | ---: | ---: |
| Untimed text estimate | 5 | 3 | 2 | 12 |
| Match all reference segments in order | 0 | 0 | 3 | 12 |
| Match with the middle refrain segment missing | 5 | 3 | 2 | 12 |
| Correct the three joins in the complete match | 0 | 0 | 0 | 9 |

Accurate segment starts can save line edits but not karaoke corrections. A dropped repeated phrase can give **no** improvement over the unassisted estimate: the matcher conservatively leaves the run when accepting it would cross an unchanged line. In the browser's two-refrain fixture, two separate confirmations corrected the two occurrences and survived reopen; the other estimated words stayed reviewable. These are controlled edit counts, **not** ASR accuracy on vocals, user time, or a usability study.

For a real listening test, pick a licensed track with at least three repeats, held syllables, an instrumental break and one varied chorus. Hand-mark line starts/ends and word boundaries as reference, then start separately from plain-text estimate, matched local transcript and tap-sync/import. In a randomized order record every line move, word confirmation, re-listen/seek and total editing time **after** the initial draft until starts/ends and word joins meet the same tolerance. Record wrong-occurrence pulls, intact words/anchors, undo count and rendering readiness. Keep timing effort separate from model download/inference time. Do not call a workflow better unless it reduces the work of getting to a checked cut.
