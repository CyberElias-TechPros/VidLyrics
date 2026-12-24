/**
 * English message catalogue — the source of truth for every converted
 * string. Keys are stable IDs, values are the exact literals the app shipped
 * before i18n (e2e asserts them byte-for-byte, so never reword an `en` value
 * without checking the specs). Surfaces not yet in this catalogue remain
 * English-only by design until their conversion batch lands.
 */
export const en = {
  // ---- Create screen (StartScreen) ----
  'start.heading': 'What would you like to create?',
  'start.sub': 'Choose a starting point — you can change everything later. Timing, preview and rendering happen on this device.',
  'start.starterCards': 'Creation starters',
  'start.otherWays': 'Other ways to start',
  'start.language': 'Language',
  'start.continue': 'Continue a project',
  'start.demo': 'Try a song demo',
  'start.openFile': 'Open project file',
  'start.card.music.title': 'Music video',
  'start.card.music.description': 'Turn a song and its lyrics into a synchronised lyric video.',
  'start.card.music.cta': 'Import a song',
  'start.card.music.hint': 'e.g. lyrics with [Verse] / [Chorus] tags',
  'start.card.script.title': 'Script video',
  'start.card.script.description': 'Turn a written script into timed scenes with optional narration.',
  'start.card.script.cta': 'Paste a script',
  'start.card.script.hint': 'e.g. "The door creaked open. Nobody was there."',
  'start.card.storyboard.title': 'Storyboard',
  'start.card.storyboard.description': 'Build your video scene by scene, with artwork and motion.',
  'start.card.storyboard.cta': 'Start a storyboard',
  'start.card.storyboard.hint': 'e.g. Scene 1 — city skyline at dusk',
  'start.card.code.title': 'Video as Code',
  'start.card.code.description': 'Create programmable videos from a JSON specification or template.',
  'start.card.code.cta': 'Open a template',
  'start.card.code.hint': 'e.g. {"scenes": [{"text": "My scene", "duration": 3}]}',

  // ---- Guided tour (GuidedTour) ----
  'tour.aria': 'Guided tour',
  'tour.step': 'Step {n} of {m}',
  'tour.skip': 'Skip tour',
  'tour.finish': 'Finish',
  'tour.next': 'Next',
  'tour.1.title': '1 · Add your content',
  'tour.1.body': 'Start from the Add menu: a song from this device, a lyric file, or a fresh scene. Everything stays on this device.',
  'tour.2.title': '2 · Write or paste lyrics',
  'tour.2.body': 'Drop a script or lyrics into the Script panel and build scenes you can freely edit — nothing is locked in.',
  'tour.3.title': '3 · Review timing',
  'tour.3.body': 'Open the Timing step to check word timing. The confidence counter points at whatever still needs a look.',
  'tour.4.title': '4 · Export',
  'tour.4.body': 'Render an MP4, download subtitles, or save a portable backup with media from the Export step.',

  // ---- Replace-track re-match wizard (RematchPrompt) ----
  'rematch.aria': 'Re-match cues',
  'rematch.title': 'Track replaced',
  'rematch.body': "Your cues still follow the previous track's timing. Re-match them to the new track now, re-transcribe it, or keep everything as it is — any re-match can be undone.",
  'rematch.redistribute': 'Redistribute cues',
  'rematch.transcribe': 'Re-transcribe new track',
  'rematch.keep': 'Keep current timing',

  // ---- Language switching ----
  'lang.switched': 'Interface language: {name}'
} as const;

export type MessageKey = keyof typeof en;
