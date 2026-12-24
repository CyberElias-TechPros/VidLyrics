import type { ReactNode } from 'react';

/**
 * The Create landing screen — the first thing an empty project shows.
 *
 * Four entry points into the same production engine (music video, script,
 * storyboard, video-as-code) plus project-level actions. Every capability this
 * screen offers also exists inside the studio; this is a routing surface, not
 * a separate application. Handlers are injected so the component stays free of
 * session/media logic and easy to test.
 */

export type StarterId = 'music' | 'script' | 'storyboard' | 'code';

interface StarterCard {
  id: StarterId;
  title: string;
  description: string;
  cta: string;
  /** Example input shown on the card — answers "I don't know what to type". */
  hint: string;
  primary?: boolean;
  icon: ReactNode;
}

const CARDS: StarterCard[] = [
  {
    id: 'music',
    title: 'Music video',
    description: 'Turn a song and its lyrics into a synchronised lyric video.',
    cta: 'Import a song',
    hint: 'e.g. lyrics with [Verse] / [Chorus] tags',
    primary: true,
    icon: (
      <>
        <path d="M9 18V6l10-2v11" />
        <circle cx="6.5" cy="18" r="2.5" />
        <circle cx="16.5" cy="15" r="2.5" />
      </>
    )
  },
  {
    id: 'script',
    title: 'Script video',
    description: 'Turn a written script into timed scenes with optional narration.',
    cta: 'Paste a script',
    hint: "e.g. \"The door creaked open. Nobody was there.\"",
    icon: (
      <>
        <path d="M5 6h14M5 12h14M5 18h9" />
      </>
    )
  },
  {
    id: 'storyboard',
    title: 'Storyboard',
    description: 'Build your video scene by scene, with artwork and motion.',
    cta: 'Start a storyboard',
    hint: 'e.g. Scene 1 — city skyline at dusk',
    icon: (
      <>
        <rect x="3.5" y="5" width="7" height="6" rx="1" />
        <rect x="13.5" y="5" width="7" height="6" rx="1" />
        <rect x="3.5" y="14" width="7" height="6" rx="1" />
        <rect x="13.5" y="14" width="7" height="6" rx="1" />
      </>
    )
  },
  {
    id: 'code',
    title: 'Video as Code',
    description: 'Create programmable videos from a JSON specification or template.',
    cta: 'Open a template',
    hint: 'e.g. {"scenes": [{"text": "My scene", "duration": 3}]}',
    icon: (
      <>
        <path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />
      </>
    )
  }
];

export function StartScreen({ onStarter, onContinue, onExample, onOpenFile, busy }: {
  onStarter: (id: StarterId) => void;
  onContinue: () => void;
  onExample: () => void;
  onOpenFile: () => void;
  busy?: boolean;
}) {
  return (
    <div className="ed-empty" style={{ gridRow: '1 / 3', placeSelf: 'center' }}>
      <h2 id="ed-start" tabIndex={-1}>What would you like to create?</h2>
      <p>Choose a starting point — you can change everything later. Timing, preview and rendering happen on this device.</p>
      <div className="ed-start-paths ed-start-cards" aria-label="Creation starters">
        {CARDS.map((card) => (
          <button
            key={card.id}
            type="button"
            className="ed-start-card"
            data-starter={card.id}
            data-primary={card.primary ? 'true' : undefined}
            disabled={busy}
            onClick={() => onStarter(card.id)}
          >
            <svg className="ed-start-card-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
              fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              {card.icon}
            </svg>
            <span className="ed-start-card-title">{card.title}</span>
            <span className="ed-start-card-desc">{card.description}</span>
            <span className="ed-start-card-cta">{card.cta}</span>
            <span className="ed-start-card-hint">{card.hint}</span>
          </button>
        ))}
      </div>
      <div className="ed-start-secondary" role="group" aria-label="Other ways to start">
        <button type="button" className="btn btn-sm btn-ghost" onClick={onContinue} disabled={busy}>Continue a project</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onExample} disabled={busy}>Try a song demo</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenFile} disabled={busy}>Open project file</button>
      </div>
    </div>
  );
}
