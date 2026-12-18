# Move an editable cut between the web studio and Android

A **portable project** (`.vidlyricsbundle`) is the applied cut plus its referenced media. It is not a rendered video or a cloud backup. Moving the file does not require an account, speech model, or an upload to VidLyrics.

1. In the web studio, open **Export → Save portable project**. On Android, use the same action under **Export**. Keep the resulting file somewhere you control; it contains the original audio, generated narration, and artwork, so treat it like the source media.
2. Copy the file to the other device. In the web studio, choose **Open project** (under **Actions** on a phone). In Android, tap **Import** on the project library. The destination creates a **new editable copy**, with no manual re-linking. If a bundle is incomplete or the destination can't preserve it, the current project stays open.
3. On Android, check the cut on **Board**, use **Render 10 s proof**, and review the timing, appearance and audio before **Render MP4**. H.264/AAC output depends on the device's encoders. The [Android guide](../apps/android/README.md#verification-and-release) has the emulator and physical-device checks.

## What travels

- Applied lyrics and scenes, timing, sections, style and render settings, and the audio and image files they reference. Web-to-web includes web-only sprite art, image logos, scene backgrounds and audio cues. Generated narration is copied as recorded audio, not synthesized again. Editing the cut can still make that narration stale.
- Waveforms and derived analysis are rebuilt from the media. Local history, unapplied drafts, user settings, speech models, and delivered videos are not included. Your accepted song energy markers travel with the cut.
- Use **Export project (JSON only)** (Android: **Project (JSON only)**) for a lightweight `.vidlyricsproject` without media. Existing JSON files are still supported. The [FFmpeg batch runner](production-workflows.md#native-h264aac-fallback-offline-batch-runner) uses JSON plus separate input files, not the portable bundle.

## Handoff limits

For a cut that needs to open on both platforms, use **H.264**, lyric or caption scenes, one original audio track, optional baked narration, and a project-wide background. With intro/outro cards, set **Full cut** in the Export panel before saving. Without cards, a body range of at least 200 ms can transfer. If a music bed runs beyond the last scene or narration, shorten it before transferring. Use a zero global offset with current narration and turn off web **Music ducking** when mixing a song with narration.

Extra audio tracks, custom buses/ducking, characters, image logos, per-scene art and transitions, advanced web layouts, web-only animations and visual effects are not flattened into Android. Leave those cuts in the web studio or simplify a duplicate. Android HEVC cuts need to select H.264 to return to the browser. The receiving app also checks for usable media; use PNG/JPEG or PCM WAV, MP3 or M4A if a device can't read your inputs. Both editors preserve editable data in the supported subset, not pixel-identical output: native fonts, layout, motion and the mono audio mix can differ. Review a proof after moving the project.

Bundle limits: **128 MiB per audio or image asset, 256 MiB of unique media, 200 media references and 16 MiB of metadata**. After the browser editor is loaded, opening a bundle doesn't need a connection for common locally decodable formats. Browser transfer requires a secure context for SHA-256. Android processes bundles in private storage and does not request network access. The file itself is not encrypted.

## Version 1 file contract

Both writers use the same bounded, uncompressed container. It has no filename table, compression, embedded URLs or filesystem paths to extract:

| Offset | Contents |
| --- | --- |
| 0 | Eight ASCII bytes `VLBUNDLE`. |
| 8 | Four-byte unsigned **big-endian** UTF-8 manifest byte count. |
| 12 | 64 ASCII lowercase hex characters: SHA-256 of exactly the manifest bytes. |
| 76 | UTF-8 JSON: `{ "kind": "vidlyrics.bundle", "version": 1, "origin": "web" or "android", "project": …, "assets": […] }`. |
| After manifest | Original asset bytes, in order of first occurrence of each unique SHA-256 in `assets`; no separators, padding or trailing bytes. |

`project` is web project schema **v10** or native schema **v2**, according to `origin`. `assets` contains exactly the referenced audio and image records, excluding waveform cache IDs. Records use `id`, `kind`, `fileName`, `mimeType`, `bytes`, `contentHash` and `createdAt`. Two logical references can share a payload if their sizes and content hashes agree. The manifest and all payloads are checked before publication. Hashes detect corrupt or missing bytes, not authorship. References are rebound to local content keys; browser storage commits them with the copy in one transaction, and Android verifies staged files before publishing a project file.

The source clocks differ: web includes cards in export range; Android adds them around the body range. Converters handle a full cut explicitly and refuse unsupported combinations. Enabled narration must be current in its source editor before its timing signature is adapted. If a file or its source schema is too new, update VidLyrics instead of trying to edit it in an older version.

## Reproduce the transfer tests

- `npm test -- apps/web/tests/projectBundle.test.ts` checks format, media integrity, conversion and the deterministic browser-produced fixture. Use `UPDATE_PORTABLE_FIXTURE=1` with this command only when intentionally regenerating `apps/android/app/src/androidTest/assets/web-transfer.vidlyricsbundle`. It contains synthetic tones and a generated 8×8 PNG; it does not contain real speech, user media or trained weights.
- `apps/android/core/verify.sh` reads that same fixture and writes an Android-format return bundle if `VIDLYRICS_KOTLIN_BUNDLE` is set. With the same variable set, the web test opens the actual Kotlin output. The Android CI build runs this check in both directions.
- `npm run test:e2e -- e2e/portable-project.spec.ts` covers clean-browser import and rejection without changing the active cut. `:app:connectedDebugAndroidTest` covers the real Android import, store, render, and return path on an emulator or device. A JVM round trip does not establish that a phone can encode a playable MP4.
