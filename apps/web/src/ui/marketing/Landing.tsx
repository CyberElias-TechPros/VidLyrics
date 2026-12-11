import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePrefersReducedMotion, useReveal, useScrolled } from '../../lib/hooks';
import { smoothNoise } from '../../core/render/easing';
import { SUBTITLE_FORMATS } from '../../core/export/subtitles';
import { EXPORT_PRESETS } from '../../core/design/tokens';
import { THEMES } from '../../core/design/tokens';
import moonbotAssetUrl from '../../../../../examples/assets/moonbot.png?url';
import moonbotProjectUrl from '../../../../../examples/moonbot-explainer.vidlyricsproject?url';
import { SampleStoryboardPreview } from './SampleStoryboardPreview';

/**
 * Marketing surface.
 *
 * The composition is derived from the product: a waveform, a playhead, a
 * timeline and type appearing in time. Nothing here is a stock hero-plus-cards
 * layout, because none of those say "lyric video".
 *
 * Performance rules this component must not break:
 *   - the hero canvas is the only continuously animating element
 *   - all animation is transform/opacity, so LCP and CLS are unaffected
 *   - every word is in the DOM for crawlers and screen readers
 */

const DEMO_LINE = ['Every', 'word', 'lands', 'exactly', 'on', 'the', 'beat'];

function HeroWave({ paused }: { paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduced = usePrefersReducedMotion();
  const [active, setActive] = useState(!document.hidden);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let inView = true;
    const update = () => setActive(inView && !document.hidden);
    const observer = typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(([entry]) => { inView = Boolean(entry?.isIntersecting); update(); });
    observer?.observe(canvas);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let width = 0;
    let height = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const barCount = () => Math.max(28, Math.floor(width / 9));

    const draw = (timeSec: number) => {
      ctx.clearRect(0, 0, width, height);
      const count = barCount();
      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (count - 1)) / count);
      const midY = height * 0.58;
      const playhead = reduced ? 0.42 : ((timeSec * 0.045) % 1);

      for (let i = 0; i < count; i += 1) {
        const x = i * (barWidth + gap);
        const t = i / count;

        // Two octaves of value noise plus a decaying envelope produce something
        // that reads as music rather than as a random bar chart.
        const envelope = Math.sin(Math.PI * t) ** 0.6;
        const wave =
          0.55 + 0.45 * smoothNoise(t * 9 + timeSec * 0.35, 1) * smoothNoise(t * 23 - timeSec * 0.2, 7);
        const distance = Math.abs(t - playhead);
        // Bars near the playhead light up: the visual argument for the product.
        const excite = reduced ? 0 : Math.max(0, 1 - distance * 9) * 0.9;
        const magnitude = Math.max(0.03, envelope * wave * 0.5 + excite);
        const barHeight = Math.max(2, magnitude * height * 0.46);

        const warm = Math.max(0, 1 - distance * 5);
        ctx.fillStyle =
          warm > 0.02
            ? `rgba(255, ${Math.round(150 + warm * 60)}, ${Math.round(80 + warm * 40)}, ${0.35 + warm * 0.6})`
            : `rgba(255, 255, 255, ${0.05 + magnitude * 0.14})`;
        ctx.fillRect(x, midY - barHeight, barWidth, barHeight * 2);
      }

      if (!reduced) {
        ctx.fillStyle = 'rgba(255, 107, 129, 0.85)';
        ctx.fillRect(playhead * width - 0.5, 0, 1.5, height);
      }
    };

    if (reduced || paused || !active) {
      draw(0);
    } else {
      const loop = (time: number) => {
        draw(time / 1000);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [reduced, paused, active]);

  return <canvas ref={canvasRef} className="hero-wave" aria-hidden="true" />;
}

/** The signature moment: a lyric line fills itself karaoke-style, in time. */
function KineticLyric({ paused }: { paused: boolean }) {
  const [index, setIndex] = useState(0);
  const reduced = usePrefersReducedMotion();
  const demoRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(!document.hidden);

  useEffect(() => {
    const element = demoRef.current;
    if (!element) return;
    let inView = true;
    const update = () => setActive(inView && !document.hidden);
    const observer = typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(([entry]) => { inView = Boolean(entry?.isIntersecting); update(); });
    observer?.observe(element);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  useEffect(() => {
    if (reduced) {
      setIndex(DEMO_LINE.length);
      return;
    }
    if (paused || !active) return;
    const id = setInterval(() => {
      setIndex((i) => (i >= DEMO_LINE.length ? 0 : i + 1));
    }, 260);
    return () => clearInterval(id);
  }, [reduced, paused, active]);

  return (
    <div ref={demoRef} className="hero-demo">
      <span className="hero-demo-time" aria-hidden="true">
        00:{String(Math.floor(index * 0.26)).padStart(2, '0')}.00
      </span>
      <p className="hero-demo-line" aria-label="Every word lands exactly on the beat">
        {DEMO_LINE.map((word, i) => (
          <b key={word} data-on={i < index ? 'true' : 'false'} aria-hidden="true">
            {word}
          </b>
        ))}
      </p>
    </div>
  );
}

function Section({
  id,
  eyebrow,
  title,
  lede,
  className = '',
  children
}: {
  id: string;
  eyebrow?: string;
  title: string;
  lede?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { ref, visible } = useReveal();
  return (
    <section id={id} className={`section ${className}`}>
      <div ref={ref} className="reveal" data-visible={visible ? 'true' : 'false'}>
        <header className="section-head">
          {eyebrow ? <span className="section-eyebrow">{eyebrow}</span> : null}
          <h2 className="section-title">{title}</h2>
          {lede ? <p className="section-lede">{lede}</p> : null}
        </header>
        {children}
      </div>
    </section>
  );
}

const OTHER_WORKFLOWS = [
  { step: 'STORYBOARD', title: 'Build a cartoon explainer', body: 'Create timed scenes, choose backgrounds, import and reuse whole-image character or prop art, and apply the available deterministic motions. This is a sprite-based workflow today—not a rigging, lip-sync or AI animation system.' },
  { step: 'SCRIPT', title: 'Narrate a story', body: 'Paste prose or a scene spec. Generate speech locally, time the scenes to the narration, then edit the visuals and export. No audio file or microphone is needed.' },
  { step: 'CODE', title: 'Compose with scenes', body: 'Open a template or write a video spec. Preview the layout, motion and transitions as you edit. Export with narration or without an audio track.' }
];

const FAQS = [
  {
    q: 'Does my audio get uploaded anywhere?',
    a: 'No. Decoding, analysis, rendering and encoding happen in this browser tab; audio, lyrics and project contents are not uploaded. Optional anonymous usage counts and same-origin model downloads may make network requests, but they do not contain your media or project content. You can verify this in your browser network panel while importing and exporting.'
  },
  {
    q: 'Do I need an account?',
    a: 'No. Projects are stored in your browser with IndexedDB, and you can export a project file to keep or move them. An account would only add friction to a workflow that never leaves your device.'
  },
  {
    q: 'Where do the lyrics come from?',
    a: 'From you. Lyrics are licensed separately from recordings, so this app never fetches, scrapes or bundles a lyrics database. You paste them, import a subtitle file, or type them in.'
  },
  {
    q: 'Will MP4 export work on my device?',
    a: 'It depends on the encoders available for your resolution, frame rate and soundtrack. The Export panel shows the actual format before rendering. Without a compatible video encoder, you can still work on the cut and save captions, stills and projects.'
  },
  {
    q: 'What is tap-sync, and why is it the default recovery path?',
    a: 'You play the track and press one key at the start of each line. It needs no model, no download and no GPU, it works without speech recognition and records the timing of each press. Whenever an automated step is unavailable or unconvincing, tap-sync is one keystroke away.'
  },
  {
    q: 'How long is too long?',
    a: 'Export speed and limits vary by device. Try a short proof first. If a long or high-resolution render struggles, use the Lightweight preset or export a shorter range.'
  },
  {
    q: 'Is it really free?',
    a: 'The entire core workflow runs on your hardware, so there is no per-video compute cost to recover. The only server is an optional edge worker that serves model files and counts anonymous events — it holds no user media.'
  }
];

export function Landing() {
  const scrolled = useScrolled(10);
  const prefersReducedMotion = usePrefersReducedMotion();
  const [demoPaused, setDemoPaused] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuButton = useRef<HTMLButtonElement | null>(null);
  const mobileNav = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileMenuOpen(false);
      mobileMenuButton.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !mobileNav.current?.contains(event.target)) setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
    document.title = 'Lyrics Video Studio — synced lyric videos, entirely in your browser';
  }, []);

  return (
    <div className="mkt">
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <nav ref={mobileNav} className="mkt-nav" data-scrolled={scrolled ? 'true' : 'false'} data-menu-open={mobileMenuOpen ? 'true' : 'false'} aria-label="Main">
        <Link to="/" className="mkt-brand" aria-label="VidLyrics home">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
            <rect x="1" y="9" width="3" height="8" rx="1.5" fill="currentColor" opacity="0.55" />
            <rect x="6" y="5" width="3" height="16" rx="1.5" fill="currentColor" opacity="0.8" />
            <rect x="11" y="2" width="3" height="22" rx="1.5" fill="#ffb454" />
            <rect x="16" y="7" width="3" height="12" rx="1.5" fill="currentColor" opacity="0.8" />
            <rect x="21" y="10" width="3" height="6" rx="1.5" fill="currentColor" opacity="0.55" />
          </svg>
          <span className="mkt-brand-name">
            Lyrics<span style={{ color: 'var(--amber)' }}>Video</span>
          </span>
        </Link>
        <ul className="mkt-nav-links" id="marketing-mobile-menu" onClick={() => setMobileMenuOpen(false)}>
          <li><a href="#how">How it works</a></li>
          <li><a href="#privacy">Privacy</a></li>
          <li><a href="#formats">Formats</a></li>
          <li><a href="#faq">FAQ</a></li>
          <li><a href="/support">Support</a></li>
        </ul>
        <div className="mkt-nav-actions">
          <button
            ref={mobileMenuButton}
            className="mkt-menu-toggle"
            type="button"
            aria-label="Site navigation"
            aria-expanded={mobileMenuOpen}
            aria-controls="marketing-mobile-menu"
            onClick={() => setMobileMenuOpen(open => !open)}
          >
            {mobileMenuOpen ? 'Close menu' : 'Menu'}
          </button>
          <Link to="/app" className="btn btn-primary btn-sm">
            Open the studio
          </Link>
        </div>
      </nav>

      <main id="main">
        <header className="hero">
          <HeroWave paused={demoPaused} />
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-vignette" aria-hidden="true" />

          <div>
            <span className="hero-eyebrow">Runs entirely on your device</span>
            <h1 className="hero-title">
              <span className="ln"><span>Turn your song</span></span>
              <span className="ln"><span>into a <span className="accent">lyric video.</span></span></span>
            </h1>
            <p className="hero-sub">
              Bring your track and lyrics. Tap along, fix individual words on the timeline, and export a karaoke video. Your song stays on this device.
            </p>
            <div className="hero-cta">
              <Link to="/app" className="btn btn-primary btn-lg">
                Make a lyric video
              </Link>
              <Link to="/app?demo=song" className="btn btn-ghost btn-lg">Try a song demo</Link>
            </div>

            <div className="hero-proof">
              <span><strong>100%</strong> client-side</span>
              <span><strong>0</strong> files uploaded</span>
              <span><strong>Word timing you can edit</strong></span>
              <span><strong>Video + captions</strong></span>
            </div>
          </div>

          <div className="hero-demo-controls">
            <KineticLyric paused={demoPaused} />
            <button className="hero-demo-toggle" type="button" aria-pressed={demoPaused || prefersReducedMotion} disabled={prefersReducedMotion} onClick={() => setDemoPaused(paused => !paused)}>
              {prefersReducedMotion ? 'Reduced motion active' : demoPaused ? 'Play animation' : 'Pause animation'}
            </button>
          </div>
        </header>

        <Section
          id="how"
          eyebrow="Inside the studio"
          title="From song to finished video."
          lede="Hear the timing as you edit. Keep the editable project even after you export."
        >
          <dl className="pipeline">
            <div className="pipeline-step"><dt>01</dt><dd><h3>Bring your track</h3><p>Import a song and paste lyrics or open an LRC, SRT or text file.</p></dd></div>
            <div className="pipeline-step"><dt>02</dt><dd><h3>Set the timing</h3><p>Tap along or start with an automatic draft. Review individual words against the waveform.</p></dd></div>
            <div className="pipeline-step"><dt>03</dt><dd><h3>Watch and export</h3><p>Check a short proof, then render the cut or save captions. Back up the editable project with its media.</p></dd></div>
          </dl>
          <p><Link to="/app?demo=song" className="btn btn-primary btn-sm">Open the editable song demo</Link></p>
          <details className="pipeline-advanced"><summary>More tools: scripts, storyboards and JSON</summary>
          <dl className="pipeline">
            {OTHER_WORKFLOWS.map((item) => (
              <div className="pipeline-step" key={item.step}>
                <dt>{item.step}</dt>
                <dd>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </dd>
              </div>
            ))}
          </dl>
          <p className="pipeline-note">
            Cartoon authoring currently supports timed scenes, backgrounds and whole-image sprites with simple deterministic motion. Reusable rigged characters, phoneme lip-sync, independent dialogue tracks and AI-generated artwork are not available features.
            {' '}<Link to="/guide">Read the workflow guide</Link> or <Link to="/app">open the studio</Link>.
          </p>
          <figure className="pipeline-sample">
            <SampleStoryboardPreview />
            <figcaption>
              <strong>Try the original CC0 Moonbot sample</strong>
              <p>Import the artwork into your image library first, then open the project so its content-addressed image can resolve locally.</p>
              <div>
                <a href={moonbotAssetUrl} download="moonbot.png">Download CC0 artwork</a>
                <a href={moonbotProjectUrl} download="moonbot-explainer.vidlyricsproject">Download sample project</a>
              </div>
            </figcaption>
          </figure>
          </details>
        </Section>

        <Section
          id="privacy"
          className="privacy"
          eyebrow="Privacy by architecture"
          title="Your audio never leaves your device — and that is verifiable, not a promise."
          lede="Most tools that claim privacy still upload media to a queue. This one has no media pipeline to upload to, because every stage runs in your browser tab."
        >
          <div className="privacy-grid">
            {[
              { t: 'Decoding', ok: true, d: 'AudioContext inside the tab. The bytes are read once from disk and stay in memory.' },
              { t: 'Analysis', ok: true, d: 'Peaks, spectral envelope and beat detection run in a worker on your CPU.' },
              { t: 'Rendering', ok: true, d: 'Canvas 2D frames, generated offline at a constant frame rate.' },
              { t: 'Encoding', ok: true, d: 'WebCodecs on your hardware encoder. The MP4 is assembled locally.' },
              { t: 'Storage', ok: true, d: 'IndexedDB on this device. Export a project file if you want a copy.' },
              { t: 'Media upload', ok: false, d: 'There is no endpoint that accepts audio. Not disabled — absent.' }
            ].map((row) => (
              <article className="privacy-card" key={row.t}>
                <h3>
                  <span className={row.ok ? 'tick' : 'cross'} aria-hidden="true">{row.ok ? '✓' : '✕'}</span>{' '}
                  {row.t}
                </h3>
                <p>{row.d}</p>
              </article>
            ))}
          </div>
        </Section>

        <Section
          id="formats"
          eyebrow="What comes out"
          title="One project, every format you need to post it."
          lede="The same timeline exports to video and to every subtitle format that matters. Nothing is re-timed on the way out."
        >
          <table className="compare">
            <caption className="sr-only">Export formats and aspect presets</caption>
            <thead>
              <tr>
                <th scope="col">Output</th>
                <th scope="col">Formats</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Video</td>
                <td>MP4</td>
                <td>Frame-based rendering. Export shows the codecs this device can use at the chosen settings.</td>
              </tr>
              <tr>
                <td>Lyric timings</td>
                <td>{SUBTITLE_FORMATS.filter((f) => f.id !== 'json').map((f) => f.label).join(', ')}</td>
                <td>Enhanced LRC carries per-word timing; ASS carries karaoke fill tags.</td>
              </tr>
              <tr>
                <td>Data</td>
                <td>Timed JSON</td>
                <td>Line and word timings, sections, confidence and instrumental regions. Declares its time unit.</td>
              </tr>
              <tr>
                <td>Project</td>
                <td>.vidlyricsbundle<br />.vidlyricsproject</td>
                <td>Portable projects include the cut and media. JSON-only projects need re-linking.</td>
              </tr>
            </tbody>
          </table>

          <div className="ed-aspects" style={{ marginTop: 'var(--sp-6)' }}>
            {EXPORT_PRESETS.filter((p) => p.id !== 'custom').map((preset) => (
              <div className="ed-aspect" key={preset.id} aria-label={`${preset.label}, ${preset.width} by ${preset.height}`}>
                <i
                  style={{
                    width: `${Math.max(14, Math.round((preset.width / preset.height) * 26))}px`,
                    height: '26px'
                  }}
                />
                <span>{preset.label}</span>
              </div>
            ))}
          </div>

          <p className="ed-hint" style={{ marginTop: 'var(--sp-5)', maxWidth: '62ch' }}>
            Vertical presets reserve the space platform UI covers, so lyrics stay clear of captions and
            buttons instead of sitting under them.
          </p>
        </Section>

        <Section
          id="themes"
          eyebrow="Art direction"
          title="Themes with an opinion."
          lede="Each theme is a full composition — type, colour, motion and karaoke behaviour chosen together, rather than a palette you assemble yourself."
        >
          <div className="ed-themes">
            {THEMES.map((theme) => (
              <article className="ed-theme" key={theme.id} style={{ cursor: 'default' }}>
                <span className="ed-theme-swatch" style={{ background: theme.background.colors[0] }}>
                  {theme.swatches.map((color) => (
                    <i key={color} style={{ background: color }} />
                  ))}
                </span>
                <span className="ed-theme-name">
                  <strong style={{ display: 'block', color: 'var(--text)' }}>{theme.name}</strong>
                  {theme.category}
                </span>
              </article>
            ))}
          </div>
        </Section>

        <Section id="faq" eyebrow="Questions" title="The things people ask before trusting a tool with their master.">
          <div className="faq">
            {FAQS.map((item) => (
              <details className="faq-item" key={item.q}>
                <summary>{item.q}</summary>
                <div className="faq-body">{item.a}</div>
              </details>
            ))}
          </div>
        </Section>

        <section className="final">
          <h2>Start with a script, a song or a scene.</h2>
          <p className="section-lede" style={{ margin: '0 auto var(--sp-6)', maxWidth: '52ch' }}>
            Try an editable demo or start with your own song. Keep your files on this device.
          </p>
          <Link to="/app" className="btn btn-primary btn-lg">
            Open the studio
          </Link>
        </section>
      </main>

      <footer className="mkt-footer">
        <div>
          <h4>Product</h4>
          <ul>
            <li><Link to="/app">Open the studio</Link></li>
            <li><a href="#how">How it works</a></li>
            <li><a href="#formats">Export formats</a></li>
          </ul>
        </div>
        <div>
          <h4>Resources</h4>
          <ul>
            <li><Link to="/guide">Guide</Link></li>
            <li><Link to="/support">Browser support</Link></li>
            <li><Link to="/guide#keyboard">Keyboard shortcuts</Link></li>
          </ul>
        </div>
        <div>
          <h4>Legal</h4>
          <ul>
            <li><Link to="/legal/terms">Terms of service</Link></li>
            <li><Link to="/legal/privacy">Privacy</Link></li>
            <li><Link to="/legal/takedown">Takedown policy</Link></li>
            <li><Link to="/legal/licenses">Open-source licences</Link></li>
          </ul>
        </div>
        <div className="mkt-footer-bottom">
          <span>© {new Date().getFullYear()} Lyrics Video Studio</span>
          <span>Processing is local. Rights in your content are yours to clear.</span>
        </div>
      </footer>
    </div>
  );
}

/** FAQ structured data, rendered alongside the visible FAQ it describes. */
export function FaqJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQS.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a }
    }))
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}
