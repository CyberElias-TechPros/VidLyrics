import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { AdSlot, useAdsenseConfig } from '../../core/ads/adsense';
import { translate } from '../../core/i18n/i18n';

/**
 * The guide is real content, not filler.
 *
 * It documents the workflows that exist in the build, and — just as importantly
 * — the failure modes and the recovery path for each. An app whose only
 * documentation is the happy path is not finished.
 */

const SECTIONS = [
  {
    id: 'start',
    title: 'Start a project',
    body: (
      <>
        <p>
          Open <Link to="/app">the studio</Link> and drop an audio file anywhere in the window, or use
          the Audio button. MP3, WAV, FLAC, M4A, AAC and OGG all decode in every modern browser. The
          file is hashed, decoded and stored locally so you can reopen the project without picking
          the file again.
        </p>
        <p>
          A project is created immediately and autosaved as you work. There is no save button to
          remember and no account to sign into.
        </p>
        <p>
          Follow <strong>Create → Timing → Design → Preview → Export</strong> above the editor. Song,
          script, storyboard and code starts all lead to the same timeline. The Timing step opens word
          review for lyrics or scene-boundary review for a storyboard. Jump back to any step without
          rebuilding the project. Preview and export use the last applied scenes, not unapplied drafts.
        </p>
        <p>
          Choose <strong>Create → Build draft</strong> to combine the tools in one pass. Start with a
          song, script or code template, or choose <strong>Current cut</strong> to keep your edits and
          add only music, artwork or styling. Transcription and narration are optional and use the
          bundled local models. A completed build opens Timing and can be undone in one step.
          Cancellation keeps the last applied cut. Export is always a separate action.
        </p>
      </>
    )
  },
  {
    id: 'storyboard',
    title: 'Build a storyboard or cartoon explainer',
    body: (
      <>
        <ol>
          <li>From an empty project, choose <strong>Other ways to start → Start a storyboard</strong> to create a timed title scene without importing audio. Use the scene list/storyboard to add, duplicate, reorder and delete scenes, then set their duration, transition and per-scene background.</li>
          <li>Select a scene, open its layout controls, then use <strong>Characters &amp; props → Add image</strong> to import transparent PNG/WebP artwork. Use <strong>Use existing art</strong> to reuse images already in this browser. Adjust the image layer’s position, size, opacity, rotation, z-order and available simple motion with numeric/accessibility-labelled controls.</li>
          <li>Use the safe-area comparison to check common output crops, then preview and export if this browser reports a supported MP4 codec. Project and artwork data stay local; save a portable project for a separate copy with its artwork.</li>
        </ol>
        <p><strong>Current limits:</strong> whole-image sprites have simple deterministic idle-bob, walk-in-place and single-jump actions; they move as one image and do not bend limbs. There are no skeletal rigs, body-part actions, phoneme lip-sync, independent dialogue tracks or AI artwork generation.</p>
        <p><strong>Sample:</strong> download the CC0 Moonbot artwork and sample project from the <Link to="/">landing page</Link>. Import the artwork into the local image library before opening the content-addressed project.</p>
      </>
    )
  },
  {
    id: 'video-script',
    title: 'Turn a script into a narrated video',
    body: (
      <ol>
        <li>Choose <strong>Other ways to start → Script to video</strong> in the studio. Paste a complete VidLyrics JSON spec and choose <strong>Apply &amp; narrate</strong>, or paste plain prose and choose <strong>Build &amp; narrate</strong>. VidLyrics generates speech locally and times each scene to it. First use may download the selected voice model, with progress/cancel shown; the script and media are not uploaded. No microphone or audio file is needed.</li>
        <li>Check the scene count and click scenes on the timeline to preview them. The headline, kicker, subtext, bullets and chart labels are visual; <code>narration</code> is the spoken script. To edit it without JSON, expand the selected scene’s layout controls.</li>
        <li>If you applied scenes without narration, choose <strong>Auto-time scenes to speech</strong> and <strong>Generate &amp; sync speech</strong>. Before synthesis, automatic timings are estimates. Without a song or generated speech, the video is silent.</li>
        <li>Preview the outro, then export. Use <strong>Projects</strong> to reopen local work or export the project to keep a backup. If a spec fails validation, correct the reported field and try again; the previous timeline stays intact.</li>
      </ol>
    )
  },
  {
    id: 'lyrics',
    title: 'Bring the lyrics',
    body: (
      <>
        <p>
          Use your own lyric text, timed captions or the local speech model. The studio does not fetch lyrics from third-party databases. Use recordings and lyrics you have permission to publish.
        </p>
        <ul>
          <li><strong>Create lyric video draft</strong> — with an empty timeline and a song loaded, generate timed lines and an editable visual treatment locally. Use Review uncertain timings to correct estimated word boundaries.</li>
          <li><strong>Paste text</strong> — one line per lyric. Structural tags such as <code>[Chorus]</code> or <code>(Verse 2)</code> are read as sections.</li>
          <li><strong>Import a file</strong> — LRC, enhanced LRC, SRT, VTT, ASS, JSON or a previous project file. Existing timings are kept.</li>
        </ul>
        <p>
          When a file carries no timings, the editor estimates them from lyric weight so you have
          something to correct rather than a blank timeline. Estimated timings are marked with low
          confidence and coloured accordingly.
        </p>
      </>
    )
  },
  {
    id: 'sync',
    title: 'Put the words in time',
    body: (
      <>
        <p>Three routes, in order of reliability:</p>
        <ol>
          <li>
            <strong>Tap-sync.</strong> Press the tap button in the tool rail, play the track, and press{' '}
            <code>T</code> at the start of each line. Timestamps come from the audio clock, not the wall
            clock, so there is no drift. <code>Z</code> undoes a mistap. Works in every browser and every
            language, with no download.
          </li>
          <li>
            <strong>Auto-timing.</strong> Estimates each line’s duration from its syllable weight across
            the track, then applies lead-in, gap-filling and a minimum readable duration. Good as a
            starting point; rarely final.
          </li>
          <li>
            <strong>Direct editing.</strong> Drag a block to move it, drag its edges to trim it, or select
            it and use <code>[</code> and <code>]</code> to nudge 50 ms at a time.
          </li>
        </ol>
      </>
    )
  },
  {
    id: 'design',
    title: 'Design the video',
    body: (
      <>
        <p>
          The Design panel holds themes, aspect ratio, karaoke behaviour, type, background motion and
          motion transitions. A theme is a complete composition rather than a colour palette, so picking
          one is usually enough.
        </p>
        <p>
          Vertical presets reserve the space platform UI covers — TikTok’s right-hand rail, Instagram’s
          caption area — so lyrics stay clear of them. Turn on safe-area guides with <code>G</code> to see
          the boundary. The editor’s Actions menu also has staging guides for thirds, center lines and a
          ground baseline; these are temporary preview overlays and never appear in exported video.
        </p>
      </>
    )
  },
  {
    id: 'frame-review',
    title: 'Review frames and make a proof',
    body: (
      <>
        <p>Choose <strong>Preview → Frame review</strong> or <strong>Export → Review export frames</strong>. Step with the arrow keys or choose a numbered frame. Frame 0 starts at your export range’s in-point, and the cut-time label shows its position in the whole video. Use <strong>Show on timeline</strong> to go back to that moment in the editor.</p>
        <ul>
          <li><strong>Download frame PNG</strong> saves the frame at the output resolution, without guides. <strong>Download contact sheet PNG</strong> saves up to six samples together. Select a sample to check its artwork or text fit. PNGs work without an MP4 encoder.</li>
          <li><strong>Render short proof</strong> makes up to ten seconds of MP4 from the selected frame at your output settings. Verify motion and audio before committing to the full render. The proof does not change the project’s export range.</li>
        </ul>
        <p>Use <strong>Full cut</strong> in advanced export settings if you want the range to include the intro and outro cards. Use <strong>Compare aspect ratios</strong> to review a different format with safe-area guides.</p>
      </>
    )
  },
  {
    id: 'export',
    title: 'Export',
    body: (
      <>
        <p>
          Export encodes offline at a constant frame rate: each frame is rendered, then handed to the
          video encoder with an exact timestamp. Frame review uses those same timestamps before
          compression. A slower machine takes longer to render rather than skipping frames.
        </p>
        <p>
          With an intro, the original song starts after the title card. Download SRT or VTT for the
          same range and offset as your MP4; download LRC for the original song’s timestamps.
        </p>
        <p>
          <strong>Export video</strong> opens your settings. Review the planned codec before choosing
          <strong> Render video</strong>. AAC is preferred for audio; MP4 with Opus may not play in older players.
          If neither audio encoder is available, choose whether to allow a video-only MP4 and separate WAV.
          Restore missing media before rendering, or explicitly turn off the unavailable audio.
        </p>
      </>
    )
  },
  {
    id: 'keyboard',
    title: 'Keyboard shortcuts',
    body: (
      <>
        <p>A complete sync can be done without a mouse.</p>
        <table>
          <tbody>
            {[
              ['Space', 'Play / pause'],
              ['T', 'Tap-sync the current line'],
              ['Z', 'Undo last tap'],
              ['J / K', 'Previous / next line'],
              ['← / →', 'Nudge playhead 100 ms'],
              ['Shift + ← / →', 'Nudge 1 second'],
              ['[ / ]', 'Nudge selected line start / end by 50 ms'],
              ['Alt + ← / →', 'Trim focused scene start by one export frame'],
              ['Alt + Shift + ← / →', 'Trim focused scene end by one export frame'],
              ['I / O', 'Set loop in / out at the playhead'],
              ['L', 'Clear loop'],
              ['+ / −', 'Zoom timeline'],
              ['G', 'Safe-area guides'],
              ['H', 'Confidence heat'],
              ['E', 'Export'],
              ['Ctrl/⌘ + Z', 'Undo'],
              ['Ctrl/⌘ + Shift + Z', 'Redo']
            ].map(([key, description]) => (
              <tr key={key}>
                <td><code>{key}</code></td>
                <td>{description}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Shortcuts are ignored while a text field has focus, so editing lyrics cannot trigger them.</p>
      </>
    )
  },
  {
    id: 'failures',
    title: 'When something goes wrong',
    body: (
      <>
        <p>Keep a separate backup so storage failures or a closed tab do not cost you your only copy.</p>
        <table>
          <thead>
            <tr><th>Failure</th><th>What happens</th><th>Recovery</th></tr>
          </thead>
          <tbody>
            {[
              ['Unsupported or corrupt audio', 'Format guidance and a list of what works', 'Re-export from your music software as WAV or MP3'],
              ['File too large', 'Blocked before decoding, with the practical ceiling explained', 'Export a shorter range, or use a smaller file'],
              ['WebCodecs missing', 'Export is refused with an explanation; the project stays intact', 'Use a Chromium browser, or export subtitles instead'],
              ['Out of memory mid-export', 'The render stops cleanly with timings untouched', 'Lower the resolution or shorten the range'],
              ['Tab backgrounded during render', 'Some browsers throttle or pause work', 'Keep the tab visible, or export in sections'],
              ['Storage quota exceeded', 'The active edit stays open and is marked Not saved', 'Download a backup with media before clearing storage. Retry when space is available.'],
              ['Save conflict', 'An older tab cannot overwrite the saved revision', 'Save this edit as a copy, or explicitly reopen the saved cut'],
              ['Project from a newer version', 'Refused outright instead of silently dropping fields', 'Update the app to open it'],
              ['Audio missing after import', 'Asked to re-link, verified by content hash', 'Choose the original file; a mismatch is rejected'],
              ['Alignment unconvincing', 'Timings marked low-confidence, never presented as certain', 'Tap-sync, which is always one keystroke away']
            ].map(([failure, behaviour, recovery]) => (
              <tr key={failure}>
                <td>{failure}</td>
                <td style={{ color: 'var(--text-dim)' }}>{behaviour}</td>
                <td style={{ color: 'var(--text-dim)' }}>{recovery}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    )
  },
  {
    id: 'data',
    title: 'Your data',
    body: (
      <>
        <p>
          Projects live in this browser. Choose <strong>Projects → Save backup with media</strong> to keep
          the editable cut, audio, narration and artwork together. Open the <code>.vidlyricsbundle</code>
          as a new copy in the browser or use <strong>Import</strong> in VidLyrics for Android. For Android,
          choose H.264 and a full cut with cards, and use captions and a single project background.
          Android explains when a cut uses unsupported layouts, artwork or extra audio tracks.
        </p>
        <p>
          <strong>Export project (JSON only)</strong> remains available for a metadata-only copy or
          desktop batch render. Keep the original files with it and re-link them when needed. Your browser
          may clear site storage, so save a portable copy of work you want to keep.
        </p>
      </>
    )
  }
];

export function GuideJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        '@id': 'https://vidlyric.freegameplay.site/guide#article',
        headline: 'How to make a lyric video with VidLyrics — full guide',
        description: 'A complete guide to the VidLyrics studio: starting a project, bringing lyrics, syncing timing, designing the look, reviewing frames and exporting MP4 and subtitles — plus the recovery path for every failure mode.',
        inLanguage: 'en',
        about: 'Lyric video composition, karaoke timing and local MP4 export',
        wordCount: 1500,
        articleSection: SECTIONS.map((s) => s.title).join(', '),
        isPartOf: {
          '@type': 'WebSite',
          '@id': 'https://vidlyric.freegameplay.site/#website',
          url: 'https://vidlyric.freegameplay.site/'
        }
      },
      {
        '@type': 'BreadcrumbList',
        '@id': 'https://vidlyric.freegameplay.site/guide#breadcrumb',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://vidlyric.freegameplay.site/' },
          { '@type': 'ListItem', position: 2, name: 'Guide', item: 'https://vidlyric.freegameplay.site/guide' }
        ]
      }
    ]
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}

export function GuidePage() {
  const adsenseConfig = useAdsenseConfig();
  useEffect(() => {
    document.title = 'Guide — Lyrics Video Studio';
  }, []);

  return (
    <div className="prose">
      <GuideJsonLd />
      <p><Link to="/" style={{ fontSize: '0.8rem', color: 'var(--text-faint)' }}>← Lyrics Video Studio</Link></p>
      <h1>Guide</h1>
      <p className="updated">Everything the studio does, and what to do when it does not work</p>

      <nav aria-label="Guide sections" style={{ marginBottom: 'var(--sp-6)' }}>
        <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 6 }}>
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>{s.title}</a>
            </li>
          ))}
        </ul>
      </nav>

      <AdSlot
        slotName="guide-infeed"
        config={adsenseConfig}
        options={{ label: translate('ads.label') }}
      />

      {SECTIONS.map((section) => (
        <section id={section.id} key={section.id}>
          <h2>{section.title}</h2>
          {section.body}
        </section>
      ))}
    </div>
  );
}
