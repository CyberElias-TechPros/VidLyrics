import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePrefersReducedMotion, useReveal, useScrolled } from '../../lib/hooks';
import { smoothNoise } from '../../core/render/easing';
import { SUBTITLE_FORMATS } from '../../core/export/subtitles';
import { EXPORT_PRESETS } from '../../core/design/tokens';
import { THEMES } from '../../core/design/tokens';
import { VIDEO_TEMPLATES } from '../../core/spec/templates';
import moonbotAssetUrl from '../../../../../examples/assets/moonbot.png?url';
import moonbotProjectUrl from '../../../../../examples/moonbot-explainer.vidlyricsproject?url';
import { SampleStoryboardPreview } from './SampleStoryboardPreview';
import { translate, type MessageKey } from '../../core/i18n/i18n';
import { AdSlot, useAdsenseConfig } from '../../core/ads/adsense';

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
      <p className="hero-demo-line" aria-label={translate('landing.demoAria')}>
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

const OTHER_WORKFLOWS: { step: MessageKey; title: MessageKey; body: MessageKey }[] = [
  { step: 'landing.workflow.storyboardStep', title: 'landing.workflow.storyboardTitle', body: 'landing.workflow.storyboardBody' },
  { step: 'landing.workflow.scriptStep', title: 'landing.workflow.scriptTitle', body: 'landing.workflow.scriptBody' },
  { step: 'landing.workflow.codeStep', title: 'landing.workflow.codeTitle', body: 'landing.workflow.codeBody' }
];

const FAQS: { q: MessageKey; a: MessageKey }[] = [
  { q: 'landing.faq.q1', a: 'landing.faq.a1' },
  { q: 'landing.faq.q2', a: 'landing.faq.a2' },
  { q: 'landing.faq.q3', a: 'landing.faq.a3' },
  { q: 'landing.faq.q4', a: 'landing.faq.a4' },
  { q: 'landing.faq.q5', a: 'landing.faq.a5' },
  { q: 'landing.faq.q6', a: 'landing.faq.a6' },
  { q: 'landing.faq.q7', a: 'landing.faq.a7' }
];

export function Landing() {
  const scrolled = useScrolled(10);
  const prefersReducedMotion = usePrefersReducedMotion();
  const adsenseConfig = useAdsenseConfig();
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
        {translate('landing.skipToContent')}
      </a>

      <nav ref={mobileNav} className="mkt-nav" data-scrolled={scrolled ? 'true' : 'false'} data-menu-open={mobileMenuOpen ? 'true' : 'false'} aria-label={translate('landing.navMain')}>
        <Link to="/" className="mkt-brand" aria-label={translate('landing.navHome')}>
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
          <li><a href="#how">{translate('landing.navHow')}</a></li>
          <li><a href="#privacy">{translate('landing.navPrivacy')}</a></li>
          <li><a href="#formats">{translate('landing.navFormats')}</a></li>
          <li><a href="#faq">{translate('landing.navFaq')}</a></li>
          <li><a href="/support">{translate('landing.navSupport')}</a></li>
        </ul>
        <div className="mkt-nav-actions">
          <button
            ref={mobileMenuButton}
            className="mkt-menu-toggle"
            type="button"
            aria-label={translate('landing.navToggle')}
            aria-expanded={mobileMenuOpen}
            aria-controls="marketing-mobile-menu"
            onClick={() => setMobileMenuOpen(open => !open)}
          >
            {translate(mobileMenuOpen ? 'landing.menuClose' : 'landing.menuOpen')}
          </button>
          <Link to="/app" className="btn btn-primary btn-sm">
            {translate('landing.navOpenStudio')}
          </Link>
        </div>
      </nav>

      <main id="main">
        <header className="hero">
          <HeroWave paused={demoPaused} />
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-vignette" aria-hidden="true" />

          <div>
            <span className="hero-eyebrow">{translate('landing.heroEyebrow')}</span>
            <h1 className="hero-title">
              <span className="ln"><span>{translate('landing.heroLine1')}</span></span>
              <span className="ln"><span>{translate('landing.heroLine2a')} <span className="accent">{translate('landing.heroLine2b')}</span></span></span>
            </h1>
            <p className="hero-sub">
              {translate('landing.heroSub')}
            </p>
            <div className="hero-cta">
              <Link to="/app" className="btn btn-primary btn-lg">
                {translate('landing.heroCtaPrimary')}
              </Link>
              <Link to="/app?demo=song" className="btn btn-ghost btn-lg">{translate('landing.heroCtaDemo')}</Link>
            </div>

            <div className="hero-proof">
              <span><strong>100%</strong> {translate('landing.proofClientSide')}</span>
              <span><strong>0</strong> {translate('landing.proofFilesUploaded')}</span>
              <span><strong>{translate('landing.proofWordTiming')}</strong></span>
              <span><strong>{translate('landing.proofVideoCaptions')}</strong></span>
            </div>
          </div>

          <div className="hero-demo-controls">
            <KineticLyric paused={demoPaused} />
            <button className="hero-demo-toggle" type="button" aria-pressed={demoPaused || prefersReducedMotion} disabled={prefersReducedMotion} onClick={() => setDemoPaused(paused => !paused)}>
              {translate(prefersReducedMotion ? 'landing.demoReduced' : demoPaused ? 'landing.demoPlay' : 'landing.demoPause')}
            </button>
          </div>
        </header>

        <Section
          id="how"
          eyebrow={translate('landing.howEyebrow')}
          title={translate('landing.howTitle')}
          lede={translate('landing.howLede')}
        >
          <dl className="pipeline">
            <div className="pipeline-step"><dt>{translate('landing.howStep1Num')}</dt><dd><h3>{translate('landing.howStep1Title')}</h3><p>{translate('landing.howStep1Body')}</p></dd></div>
            <div className="pipeline-step"><dt>{translate('landing.howStep2Num')}</dt><dd><h3>{translate('landing.howStep2Title')}</h3><p>{translate('landing.howStep2Body')}</p></dd></div>
            <div className="pipeline-step"><dt>{translate('landing.howStep3Num')}</dt><dd><h3>{translate('landing.howStep3Title')}</h3><p>{translate('landing.howStep3Body')}</p></dd></div>
          </dl>
          <p><Link to="/app?demo=song" className="btn btn-primary btn-sm">{translate('landing.howOpenDemo')}</Link></p>
          <details className="pipeline-advanced"><summary>{translate('landing.howAdvancedSummary')}</summary>
          <dl className="pipeline">
            {OTHER_WORKFLOWS.map((item) => (
              <div className="pipeline-step" key={item.step}>
                <dt>{translate(item.step)}</dt>
                <dd>
                  <h3>{translate(item.title)}</h3>
                  <p>{translate(item.body)}</p>
                </dd>
              </div>
            ))}
          </dl>
          <p className="pipeline-note">
            {translate('landing.howNote')}
            {' '}<Link to="/guide">{translate('landing.howReadGuide')}</Link> or <Link to="/app">{translate('landing.howOpenStudio')}</Link>.
          </p>
          <figure className="pipeline-sample">
            <SampleStoryboardPreview />
            <figcaption>
              <strong>{translate('landing.sampleTitle')}</strong>
              <p>{translate('landing.sampleBody')}</p>
              <div>
                <a href={moonbotAssetUrl} download="moonbot.png">{translate('landing.sampleDownloadArtwork')}</a>
                <a href={moonbotProjectUrl} download="moonbot-explainer.vidlyricsproject">{translate('landing.sampleDownloadProject')}</a>
              </div>
            </figcaption>
          </figure>
          </details>
        </Section>

        <Section
          id="privacy"
          className="privacy"
          eyebrow={translate('landing.privacyEyebrow')}
          title={translate('landing.privacyTitle')}
          lede={translate('landing.privacyLede')}
        >
          <div className="privacy-grid">
            {([
              { t: 'landing.privacy.decoding', ok: true, d: 'landing.privacy.decodingDesc' },
              { t: 'landing.privacy.analysis', ok: true, d: 'landing.privacy.analysisDesc' },
              { t: 'landing.privacy.rendering', ok: true, d: 'landing.privacy.renderingDesc' },
              { t: 'landing.privacy.encoding', ok: true, d: 'landing.privacy.encodingDesc' },
              { t: 'landing.privacy.storage', ok: true, d: 'landing.privacy.storageDesc' },
              { t: 'landing.privacy.upload', ok: false, d: 'landing.privacy.uploadDesc' }
            ] as { t: MessageKey; ok: boolean; d: MessageKey }[]).map((row) => (
              <article className="privacy-card" key={translate(row.t)}>
                <h3>
                  <span className={row.ok ? 'tick' : 'cross'} aria-hidden="true">{row.ok ? '✓' : '✕'}</span>{' '}
                  {translate(row.t)}
                </h3>
                <p>{translate(row.d)}</p>
              </article>
            ))}
          </div>
        </Section>

        <Section
          id="formats"
          eyebrow={translate('landing.formatsEyebrow')}
          title={translate('landing.formatsTitle')}
          lede={translate('landing.formatsLede')}
        >
          <table className="compare">
            <caption className="sr-only">{translate('landing.formatsCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{translate('landing.formatsColOutput')}</th>
                <th scope="col">{translate('landing.formatsColFormats')}</th>
                <th scope="col">{translate('landing.formatsColNotes')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{translate('landing.formatsRowVideo')}</td>
                <td>{translate('landing.formatsRowVideoFormats')}</td>
                <td>{translate('landing.formatsRowVideoNotes')}</td>
              </tr>
              <tr>
                <td>{translate('landing.formatsRowLyrics')}</td>
                <td>{SUBTITLE_FORMATS.filter((f) => f.id !== 'json').map((f) => f.label).join(', ')}</td>
                <td>{translate('landing.formatsRowLyricsNotes')}</td>
              </tr>
              <tr>
                <td>{translate('landing.formatsRowData')}</td>
                <td>{translate('landing.formatsRowDataFormats')}</td>
                <td>{translate('landing.formatsRowDataNotes')}</td>
              </tr>
              <tr>
                <td>{translate('landing.formatsRowProject')}</td>
                <td>.vidlyricsbundle<br />.vidlyricsproject</td>
                <td>{translate('landing.formatsRowProjectNotes')}</td>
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
            {translate('landing.formatsAspectsHint')}
          </p>
        </Section>

        <Section
          id="themes"
          eyebrow={translate('landing.themesEyebrow')}
          title={translate('landing.themesTitle')}
          lede={translate('landing.themesLede')}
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

        <Section
          id="templates"
          eyebrow={translate('landing.templatesEyebrow')}
          title={translate('landing.templatesTitle')}
          lede={translate('landing.templatesLede')}
        >
          <div className="ed-templates">
            {VIDEO_TEMPLATES.map((template) => (
              <article className="ed-template" key={template.id}>
                <span className="ed-template-badge">{template.badge}</span>
                <h3 className="ed-template-name">{template.name}</h3>
                <p className="ed-template-blurb">{template.blurb}</p>
                <Link to="/app" className="ed-template-cta">
                  {translate('landing.templatesOpen')}
                </Link>
              </article>
            ))}
          </div>
          <p className="ed-hint" style={{ marginTop: 'var(--sp-5)', maxWidth: '62ch' }}>
            {translate('landing.templatesHint')}
          </p>
        </Section>

        <Section id="faq" eyebrow={translate('landing.faqEyebrow')} title={translate('landing.faqTitle')}>
          <div className="faq">
            {FAQS.map((item) => (
              <details className="faq-item" key={item.q}>
                <summary>{translate(item.q)}</summary>
                <div className="faq-body">{translate(item.a)}</div>
              </details>
            ))}
          </div>
        </Section>

        <AdSlot
          slotName="landing-infeed"
          config={adsenseConfig}
          options={{ label: translate('ads.label') }}
        />

        <section className="final">
          <h2>{translate('landing.finalTitle')}</h2>
          <p className="section-lede" style={{ margin: '0 auto var(--sp-6)', maxWidth: '52ch' }}>
            {translate('landing.finalLede')}
          </p>
          <Link to="/app" className="btn btn-primary btn-lg">
            {translate('landing.finalOpenStudio')}
          </Link>
        </section>
      </main>

      <footer className="mkt-footer">
        <div>
          <h4>{translate('landing.footerProduct')}</h4>
          <ul>
            <li><Link to="/app">{translate('landing.footerOpenStudio')}</Link></li>
            <li><a href="#how">{translate('landing.navHow')}</a></li>
            <li><a href="#formats">{translate('landing.footerFormats')}</a></li>
          </ul>
        </div>
        <div>
          <h4>{translate('landing.footerResources')}</h4>
          <ul>
            <li><Link to="/guide">{translate('landing.footerGuide')}</Link></li>
            <li><Link to="/support">{translate('landing.footerSupport')}</Link></li>
            <li><Link to="/guide#keyboard">{translate('landing.footerShortcuts')}</Link></li>
          </ul>
        </div>
        <div>
          <h4>{translate('landing.footerLegal')}</h4>
          <ul>
            <li><Link to="/legal/terms">{translate('landing.footerTerms')}</Link></li>
            <li><Link to="/legal/privacy">{translate('landing.footerPrivacy')}</Link></li>
            <li><Link to="/legal/takedown">{translate('landing.footerTakedown')}</Link></li>
            <li><Link to="/legal/licenses">{translate('landing.footerLicenses')}</Link></li>
          </ul>
        </div>
        <div className="mkt-footer-bottom">
          <span>{translate('landing.footerCopyright', { year: new Date().getFullYear() })}</span>
          <span>{translate('landing.footerLocal')}</span>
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
      name: translate(f.q),
      acceptedAnswer: { '@type': 'Answer', text: translate(f.a) }
    }))
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}
