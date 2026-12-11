# VidLyrics studio: capabilities and upstream reviews

**VidLyrics** is a local-first video studio. It turns recordings and lyrics, prose, or declarative video specs into an editable cut. The project is the source of truth; an MP4 is a delivery artifact. The browser studio is React/TypeScript; the Android studio is native Kotlin/Compose, not a WebView. The separate FFmpeg batch renderer is a desktop tool, not part of the Android app.

## OpenMontage: what it does

[OpenMontage](https://github.com/OpenMontageInc/OpenMontage/tree/d56b9ab8d55af571f53b13f74257dd8e2929bc74) is a production toolkit for a **coding agent**, not a mobile editor library. There is no separate LLM orchestrator in its Python runtime: the agent reads the pipeline, selects tools, reviews results, and records the next state. Its manifests and schemas describe the work; its Markdown director skills describe how to do it. The table covers the production recipes present in the pinned tree, not a claim that all of their provider combinations were run or are currently available.

| Recipe | What it produces |
| --- | --- |
| Animated Explainer | Research-led script, animation, narration, and music |
| Animation | Kinetic typography and motion graphics |
| Avatar Spokesperson | Synthetic presenter or announcement |
| Cinematic | Trailer, mood piece, and teaser |
| Clip Factory | Ranked short clips cut from a longer source |
| Documentary Montage | Retrieval-first real footage from a local/stock/archive corpus, with semantic clip ranking and provenance |
| Hybrid | Supplied footage plus generated/supporting visuals |
| Localization & Dub | Subtitling, translation, and dubbing |
| Podcast Repurpose | Highlights, social edits, and audiograms |
| Screen Demo | Screen capture and edited walkthrough |
| Talking Head | Footage-led edits, captions, and enhancements |
| Character Animation | Beta local character specs, rigs, pose/action timelines, and deterministic rendering |

There is also an internal `framework-smoke` pipeline. Across recipes, the upstream includes reference-video and source-media analysis; web research, proposals, scripts and scene plans; stock/open-archive retrieval; local and cloud tools for speech, music/SFX, visuals, video, 3D, avatars and lip-sync; editing, grading and enhancement; subtitles, mixing and delivery profiles. Composition paths include FFmpeg, Remotion and HyperFrames; the tree also includes Ink Theater for hand-drawn animation. The [provider guide](https://github.com/OpenMontageInc/OpenMontage/blob/d56b9ab8d55af571f53b13f74257dd8e2929bc74/docs/PROVIDERS.md) distinguishes local installs, API subscriptions, GPU requirements and unverified provider combinations.

### Patterns applied here

| Upstream pattern | VidLyrics implementation |
| --- | --- |
| [Pipeline contracts and checkpoints](https://github.com/OpenMontageInc/OpenMontage/blob/d56b9ab8d55af571f53b13f74257dd8e2929bc74/docs/ARCHITECTURE.md) | Typed Song, Script, Timed JSON and Current Cut recipes; assets staged before one editor commit; a saved project and an immutable render snapshot serve different jobs. |
| [Backlot](https://github.com/OpenMontageInc/OpenMontage/blob/d56b9ab8d55af571f53b13f74257dd8e2929bc74/backlot/README.md) shows actual artifacts and approvals | Native production board reads the actual cut. Tap to preview, move eligible scenes, review a 10-second body-range proof, then choose delivery. Building never starts a render. A proof is optional and does not rewrite the cut. |
| Provider capability preflight and no silent substitution | Check installed offline TTS voices, required file references, timing, range, actual device encoder support, and storage. Android doesn't switch codecs or drop expected audio behind the user's back. |
| [Review skill](https://github.com/OpenMontageInc/OpenMontage/blob/d56b9ab8d55af571f53b13f74257dd8e2929bc74/skills/meta/reviewer.md), inspect the output as well as the plan | Validate MP4 track count, codec, dimensions, sample presence and duration before public delivery. Emulator tests additionally decode a frame and measure audible audio. Visual/copy quality is still a human review. |

The upstream is AGPL-3.0; VidLyrics' npm package declares MIT. This review used source and docs as reference only. No OpenMontage runtime, skills, assets, provider credentials or setup scripts were imported or executed.

## HyperFrames and Remotion: render workflow review

| Repository reviewed | Existing overlap | What VidLyrics added |
| --- | --- | --- |
| [HeyGen HyperFrames](https://github.com/heygen-com/hyperframes/tree/ee94d702e1fcbbf07130b07fbe85fe384641f299), Apache-2.0 | Deterministic browser composition, scene timing, instant preview and a local FFmpeg route. HyperFrames accepts HTML/CSS/JS; VidLyrics uses a validated project/spec and Canvas. | Inspired by its [snapshot](https://github.com/heygen-com/hyperframes/blob/ee94d702e1fcbbf07130b07fbe85fe384641f299/packages/cli/src/commands/snapshot.ts) and [inspect](https://github.com/heygen-com/hyperframes/blob/ee94d702e1fcbbf07130b07fbe85fe384641f299/packages/cli/src/commands/inspect.ts) workflows: a downloadable contact sheet, clickable boundary samples, and review notes for missing artwork and strongly reduced graphic blocks. |
| [Hyperframes/Hyperframes](https://github.com/hyperframes/hyperframes/tree/734b4042ff2fba00d8eb45046d441e55baa20f0b) | The pinned tree has only a README, which links back to HeyGen’s implementation. | No separate runtime or feature to bring in. |
| [Remotion](https://github.com/remotion-dev/remotion/tree/d4997d9247e472f8f4fc275a032e15d5b9a204bb) | Timed scenes, data-driven templates, shared renderer and selectable export range already existed. | Inspired by [numbered stills](https://github.com/remotion-dev/remotion/blob/d4997d9247e472f8f4fc275a032e15d5b9a204bb/packages/docs/docs/renderer/render-still.mdx#frame) and [frame-range rendering](https://github.com/remotion-dev/remotion/blob/d4997d9247e472f8f4fc275a032e15d5b9a204bb/packages/docs/docs/renderer/render-media.mdx#framerange): step or jump to a real export frame, save a full-size PNG, or render up to 10 seconds from that frame without editing delivery settings. |

The review uses the applied cut, the MP4 renderer’s range-relative frame clock, local artwork/font preparation and aspect fit. Frame indices are zero-based; the label also gives the absolute time in the cut. The browser preview, output frames and timeline now agree on where enabled audio cues end and the outro starts. The existing aspect comparison and storyboard remain separate tools.

These were reference-only reviews. [Remotion’s license](https://github.com/remotion-dev/remotion/blob/d4997d9247e472f8f4fc275a032e15d5b9a204bb/LICENSE.md) has specific usage and derivative restrictions. No upstream code, dependencies, assets, agent skills or setup scripts were installed. This is not an HTML/React composition importer, cloud renderer, automatic layout audit or new Android feature. PNGs don’t require an MP4 encoder; short video proofs still do. See [how to use frame review](production-workflows.md#review-actual-output-frames).

## What is in VidLyrics today

“Android” below describes implemented source. The device tests and APK build are separate release gates; see [Android verification](../apps/android/README.md#verification-and-release).

| Area | Browser studio | Native Android studio |
| --- | --- | --- |
| Start a cut | Guided Create → Timing → Design → Preview → Export. Song, prose, storyboard and JSON template starts; Build draft combines source, local narration/transcription, music, artwork, direction and saved style as applicable. | Board → Build draft. Song + lyrics, prose, supported timed JSON or the current cut, with optional soundtrack, theme and artwork. Preview and delivery are separate steps. |
| Audio and assets | Browser-first decoding with bundled local format fallbacks; local asset library, cover art, content hashes, waveform, spectrum and energy analysis. | Storage Access Framework import, Android-supported audio decoders with streaming PCM, waveform/beat/spectrum analysis, private content-addressed assets, image backgrounds and cover-art palette. |
| Lyrics and timing | Pasted text; TXT, LRC/enhanced LRC, SRT, VTT, ASS and timed JSON; estimated/tap/word timing, local Whisper when the model pack is present, confidence review, locks, sections, global offset and timeline editing. | Same main lyric-file families, approximate waveform/onset alignment, audio-clock tap-sync, line editing/locks/translation/speaker fields and global offset. Imported timestamps including repeated lines are preserved by the Song recipe. Optional CTC alignment requires a compatible runtime and model pack; these are not bundled. |
| Script, voice and music | Editable storyboard and spec with speech-timed prose, separate spoken text, local Piper (including A/B voice options), music/SFX cues, trim/move/fades and audio buses. | Measured offline Android TTS per scene with independent spoken text, narration-only preview/export or narration mixed over one bed, and optional spoken guide over a song. No web Piper IDs or multi-bus/cue editor. Voice availability depends on installed voices. |
| Scenes and art | Scene layout controls/templates, storyboard thumbnails, safe-area comparisons, per-scene backgrounds and transitions, boundary review, imported whole-image sprites with transform and deterministic motions. | Seekable storyboard, caption/title/quote specs, reorder adjacent unlocked non-overlapping scenes, project-level artwork/themes, motion, karaoke/typography, brand text, platform safe areas and intro/outro cards. Spec fields Android cannot render fail explicitly. |
| Projects | Local autosave, undo/redo, library, content-addressed media, and [portable projects](portable-projects.md) with their artwork and audio. Metadata-only JSON remains available. | Atomic project files, recovery, library and portable project import/export for the shared subset. Known unsupported features cause an import error instead of flattening the cut. |
| Delivery | Exact-frame review and PNG still/contact-sheet downloads; short MP4 proof without edits; selected-cut codec plan and MP4 validation, explicit WAV fallback, cut-relative SRT/VTT, original-track lyrics and downloadable backups and a separate local FFmpeg H.264/AAC batch path. | Android H.264/HEVC + AAC MP4 when supported; 10-second proof, progress/cancel, track validation, MediaStore full delivery on API 29+, or open/share/save a copy. Subtitle and project exports are separate. |
| Privacy and access | Inference and media editing in the browser. Production weights are downloaded on demand from the app's own host. Optional Worker handles health/config/model routes and anonymous counters, not media storage. | No Internet permission, account, media backend or model download manager. A user can deliberately move media using Android's own file picker or share sheet. |

## What remains before “everything”

1. **Release on devices.** Run the APK/lint and emulator gates, then verify AAC/AVC/HEVC, installed and missing offline voices, cancellation, MediaStore/SAF and memory on physical low-, mid- and high-end devices. Sign an AAB using the app owner's release process. Nothing here is signed or published.
2. **Complete practical web parity.** Build on portable projects with renderer-backed board thumbnails, per-scene artwork and transitions, multiple editable music/SFX/dialogue cues, bus automation, broader compatibility fixtures, and an installed-and-tested offline transcription pack. Tiny usable deliverables beat silently accepting fields the renderer ignores.
3. **Go beyond lyrics.** Once chapters, mixes, visual assets and portable projects are solid, add local source-footage trim/composition, alt-aspect batch proofs and accessible review metadata. Character rigs, phoneme lip-sync, translation/dubbing, generative art/video, research and stock retrieval are distinct products, not hidden Android settings. Any cloud route would require an explicit privacy/licensing decision and opt-in; the default remains local.
