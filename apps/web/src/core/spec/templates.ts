import { DEFAULT_VOICE, DEFAULT_VOICE_B, PIPER_VOICES } from '../audio/voices';
import type { SceneLayout } from '../types';
import { VIDEO_SPEC_VERSION, type SpecScene, type VideoSpec } from './schema';

export interface VideoTemplate {
  id: string;
  name: string;
  badge: string;
  blurb: string;
  spec: VideoSpec;
}

export const VIDEO_TEMPLATES: VideoTemplate[] = [
  {
    id: 'script-explainer',
    name: 'Video as Code',
    badge: '16:9 · Explainer',
    blurb: 'Full motion-graphics pipeline showcasing title, bullets, code window, hero stat and animated chart.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Video as Code',
      author: 'VidLyrics Studio',
      theme: 'nocturne',
      aspect: '16:9',
      fps: 30,
      voice: {
        voiceId: DEFAULT_VOICE,
        pauseMs: 300,
        wpm: 155
      },
      scenes: [
        {
          id: 'scn_hook',
          layout: 'title',
          kicker: 'PROGRAMMATIC VIDEO',
          text: 'Create Videos as Code',
          subtext: 'Define scenes, motion, data charts and voiceovers in JSON — rendered locally in your browser.',
          duration: 3.6,
          enter: 'spring',
          transition: 'fade',
          accent: '#ffb454',
          background: { kind: 'mesh', colors: ['#070911', '#14233d', '#2b193f', '#5c3314'], motion: 0.35, scrim: 0.38 }
        },
        {
          id: 'scn_workflow',
          layout: 'bullets',
          kicker: '4-STEP PIPELINE',
          text: 'From Written Script to MP4 on Your Device',
          items: [
            'Split your script into structured visual scenes',
            'Generate free on-device Piper TTS voiceovers',
            'Sync animations automatically to audio duration',
            'Export constant-frame-rate H.264 MP4 via WebCodecs'
          ],
          duration: 5.2,
          enter: 'rise',
          transition: 'slide',
          accent: '#38bdf8',
          background: { kind: 'gradient', colors: ['#060b16', '#0d2744', '#08121f'], motion: 0.25, scrim: 0.35 }
        },
        {
          id: 'scn_code',
          layout: 'code',
          kicker: 'video.spec.json',
          text: 'Every frame is a deterministic function of scene and time.',
          items: [
            '{',
            '  "layout": "stat",',
            '  "value": "100%",',
            '  "text": "On-device rendering — zero cloud fees",',
            '  "enter": "spring",',
            '  "transition": "wipe"',
            '}'
          ],
          subtext: 'Live canvas preview and offline MP4 encoder run the exact same renderer.',
          duration: 4.6,
          enter: 'zoom',
          transition: 'wipe',
          accent: '#ffb454',
          background: { kind: 'gradient', colors: ['#07080f', '#131829', '#090b12'], motion: 0.18, scrim: 0.3 }
        },
        {
          id: 'scn_stat',
          layout: 'stat',
          kicker: 'CLOUD COST & WATERMARKS',
          value: '$0',
          text: 'Private, local-first encoding with zero usage limits',
          subtext: 'Audio, scripts and assets never leave your browser.',
          duration: 3.6,
          enter: 'spring',
          transition: 'zoom',
          accent: '#34d399',
          background: { kind: 'mesh', colors: ['#041214', '#0b3b36', '#14532d'], motion: 0.32, scrim: 0.4 }
        },
        {
          id: 'scn_chart',
          layout: 'chart',
          kicker: 'STUDIO BENCHMARK',
          text: 'Built for Creator & Agent Workflows',
          chart: [
            { label: 'On-device privacy', value: 100, color: '#34d399' },
            { label: 'Preview / export parity', value: 100, color: '#38bdf8' },
            { label: 'Frame-accurate TTS sync', value: 99, color: '#ffb454' },
            { label: 'Template reusability', value: 96, color: '#a78bfa' }
          ],
          subtext: 'Edit this spec live or generate new scenes from any prompt.',
          duration: 4.6,
          enter: 'rise',
          transition: 'slide',
          accent: '#38bdf8',
          background: { kind: 'gradient', colors: ['#080914', '#1b1638', '#090d1a'], motion: 0.22, scrim: 0.36 }
        }
      ],
      outro: {
        title: 'Export Your MP4',
        subtitle: 'Click Sync Speech or Export Video anytime',
        duration: 2.4
      }
    }
  },
  {
    id: 'social-reel',
    name: 'Vertical Social Reel',
    badge: '9:16 · Shorts / Reels',
    blurb: 'Fast-paced 9:16 mobile reel keeping every element inside TikTok, Reels and Shorts safe areas.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Stop Editing Frame by Frame',
      author: '@vidlyrics',
      theme: 'neon-circuit',
      aspect: '9:16',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE_B, pauseMs: 220, wpm: 168 },
      scenes: [
        {
          id: 'reel_1',
          layout: 'title',
          kicker: 'CREATOR WORKFLOW',
          text: 'Stop Dragging Clips by Hand',
          subtext: 'Turn plain scripts into crisp 9:16 reels in seconds.',
          duration: 2.8,
          enter: 'spring',
          transition: 'fade',
          accent: '#00e5ff',
          background: { kind: 'mesh', colors: ['#05060f', '#0b2a4a', '#4c1d95'], motion: 0.45, scrim: 0.42 }
        },
        {
          id: 'reel_2',
          layout: 'stat',
          kicker: 'FASTER TURNAROUND',
          value: '10x',
          text: 'Write the script once — re-render in any aspect ratio',
          subtext: '16:9, 9:16, 4:5 and 1:1 with automatic safe-area insets.',
          duration: 3.2,
          enter: 'zoom',
          transition: 'wipe',
          accent: '#ffb454',
          background: { kind: 'mesh', colors: ['#12081f', '#581c87', '#9a3412'], motion: 0.45, scrim: 0.45 }
        },
        {
          id: 'reel_3',
          layout: 'bullets',
          kicker: 'HOW IT WORKS',
          text: 'Three Steps. Zero Cloud.',
          items: [
            'Paste a script or JSON spec',
            'Auto-sync with local neural TTS',
            'Download ready-to-post H.264 MP4'
          ],
          duration: 3.8,
          enter: 'rise',
          transition: 'slide',
          accent: '#00e5ff',
          background: { kind: 'gradient', colors: ['#040814', '#0e3756', '#1e1b4b'], motion: 0.35, scrim: 0.4 }
        },
        {
          id: 'reel_4',
          layout: 'quote',
          text: 'Code turns video production from manual timeline labor into a repeatable pipeline.',
          subtext: 'VidLyrics Studio',
          duration: 3.6,
          enter: 'fade',
          transition: 'fade',
          accent: '#f472b6',
          background: { kind: 'gradient', colors: ['#090612', '#2e1042', '#090612'], motion: 0.25, scrim: 0.4 }
        }
      ],
      watermark: { text: '@vidlyrics', position: 'top-left', opacity: 0.75 }
    }
  },
  {
    id: 'data-deck',
    name: 'Data & Metrics Report',
    badge: '16:9 · Charts',
    blurb: 'Animated KPI callouts and spring-driven horizontal bar charts for product updates and explainers.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Q4 Product Highlights',
      author: 'Analytics Team',
      theme: 'aurora',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: 'en_GB-alan-medium', pauseMs: 320, wpm: 150 },
      scenes: [
        {
          id: 'kpi_intro',
          layout: 'title',
          kicker: 'QUARTERLY BRIEFING',
          text: 'Q4 Growth & Reliability Report',
          subtext: 'Automated metrics summary generated straight from structured data.',
          duration: 3.4,
          enter: 'spring',
          transition: 'fade',
          accent: '#34d399'
        },
        {
          id: 'kpi_users',
          layout: 'stat',
          kicker: 'ACTIVE CREATORS',
          value: '48,500',
          text: 'Monthly active creators shipping videos worldwide',
          subtext: 'Up 64% quarter-over-quarter with zero server render queue.',
          duration: 3.8,
          enter: 'spring',
          transition: 'wipe',
          accent: '#38bdf8',
          background: { kind: 'gradient', colors: ['#04121c', '#0c3547', '#071926'], motion: 0.2, scrim: 0.38 }
        },
        {
          id: 'kpi_channels',
          layout: 'chart',
          kicker: 'EXPORTS BY FORMAT (K)',
          text: 'Short-Form Vertical Leads Total Output',
          chart: [
            { label: '9:16 Vertical Reels', value: 142, color: '#34d399' },
            { label: '16:9 YouTube HD', value: 98, color: '#38bdf8' },
            { label: '4:5 Social Feed', value: 54, color: '#a78bfa' },
            { label: '1:1 Square Clips', value: 31, color: '#ffb454' }
          ],
          subtext: 'Measured across Q4 completed renders.',
          duration: 4.8,
          enter: 'rise',
          transition: 'slide',
          accent: '#34d399',
          background: { kind: 'mesh', colors: ['#04121a', '#0d3b3f', '#312e81'], motion: 0.25, scrim: 0.42 }
        },
        {
          id: 'kpi_uptime',
          layout: 'stat',
          kicker: 'EXPORT RELIABILITY',
          value: '99.9%',
          text: 'Constant-frame-rate exports completed without dropped frames',
          duration: 3.5,
          enter: 'zoom',
          transition: 'zoom',
          accent: '#ffb454'
        }
      ]
    }
  },
  {
    id: 'podcast-dialogue',
    name: 'Two-Voice Dialogue',
    badge: '16:9 · Dual TTS',
    blurb: 'Alternating Host (A) and Guest (B) script wired to two distinct local Piper neural voices.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Two-Minute Tech Chat',
      author: 'Studio Podcast',
      theme: 'sunset-drive',
      aspect: '16:9',
      fps: 30,
      karaoke: 'word',
      voice: {
        voiceId: DEFAULT_VOICE,
        voiceIdB: DEFAULT_VOICE_B,
        pauseMs: 360,
        wpm: 155
      },
      scenes: [
        {
          id: 'dlg_1',
          layout: 'caption',
          kicker: 'HOST · VOICE A',
          text: 'Welcome back! Today we are exploring how developers build complete videos using just code.',
          speaker: 'A',
          duration: 4.2,
          enter: 'rise',
          transition: 'fade',
          accent: '#ffd166'
        },
        {
          id: 'dlg_2',
          layout: 'caption',
          kicker: 'GUEST · VOICE B',
          text: 'Instead of nudging clips on a timeline for hours, each sentence becomes a timed scene automatically.',
          speaker: 'B',
          duration: 4.5,
          enter: 'rise',
          transition: 'fade',
          accent: '#38bdf8',
          background: { kind: 'mesh', colors: ['#0b132b', '#1c2541', '#3a506b'], motion: 0.3, scrim: 0.42 }
        },
        {
          id: 'dlg_3',
          layout: 'caption',
          kicker: 'HOST · VOICE A',
          text: 'And because synthesis and encoding happen right inside the browser, nothing is uploaded anywhere.',
          speaker: 'A',
          duration: 4.4,
          enter: 'rise',
          transition: 'fade',
          accent: '#ffd166'
        },
        {
          id: 'dlg_4',
          layout: 'title',
          kicker: 'TRY IT NOW',
          text: 'Click Auto-Time with TTS',
          subtext: 'Speaker A and Speaker B render with distinct voices and exact timing.',
          speaker: 'B',
          duration: 3.6,
          enter: 'spring',
          transition: 'wipe',
          accent: '#ff7a45'
        }
      ]
    }
  },
  {
    id: 'code-walkthrough',
    name: 'Code Tutorial',
    badge: '16:9 · Dev',
    blurb: 'Step-by-step developer walkthrough with animated code cards, terminal commands and takeaway list.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Deterministic Rendering 101',
      author: 'Dev Docs',
      theme: 'nocturne',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 320, wpm: 150 },
      scenes: [
        {
          id: 'dev_1',
          layout: 'title',
          kicker: 'ENGINEERING GUIDE',
          text: 'Deterministic Video Rendering',
          subtext: 'Why every frame should be a pure function of scene and timestamp.',
          duration: 3.5,
          enter: 'spring',
          transition: 'fade',
          accent: '#7dd3fc'
        },
        {
          id: 'dev_2',
          layout: 'code',
          kicker: 'render.ts',
          text: 'Compute pure layout state first, then paint onto any canvas surface.',
          items: [
            'function renderAt(scene, timeUs, ctx) {',
            '  const state = computeFrameState(scene, timeUs);',
            '  paintBackground(ctx, scene, state);',
            '  for (const block of state.blocks) {',
            '    paintBlock(ctx, scene, block);',
            '  }',
            '}'
          ],
          subtext: 'Zero Date.now() or Math.random() — preview and export never diverge.',
          duration: 5.0,
          enter: 'rise',
          transition: 'slide',
          accent: '#7dd3fc',
          background: { kind: 'solid', colors: ['#070a12'], motion: 0, scrim: 0 }
        },
        {
          id: 'dev_3',
          layout: 'bullets',
          kicker: 'KEY TAKEAWAYS',
          text: 'Production Export Checklist',
          items: [
            'Encode offline frame-by-frame at constant FPS',
            'Respect VideoEncoder queue backpressure',
            'Compensate AAC 1024-sample priming silence',
            'Await font readiness before drawing frame 0'
          ],
          duration: 4.8,
          enter: 'rise',
          transition: 'wipe',
          accent: '#34d399',
          background: { kind: 'gradient', colors: ['#060d14', '#0f2938', '#060d14'], motion: 0.15, scrim: 0.3 }
        }
      ]
    }
  },
  {
    id: 'karaoke-lyric',
    name: 'Karaoke Lyric Video',
    badge: '16:9 · Karaoke',
    blurb: 'A sing-along lyric video with the Karaoke Stage theme — bottom-anchored words, hard outlines and progressive fill tuned for following along.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Karaoke Lyric',
      author: 'VidLyrics Studio',
      theme: 'karaoke-stage',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 280, wpm: 160 },
      scenes: [
        {
          id: 'karaoke_1',
          layout: 'title',
          kicker: 'SING ALONG',
          text: 'Every Word, On the Beat',
          subtext: 'A karaoke lyric video tuned for following along, rendered entirely on your device.',
          duration: 3.4,
          enter: 'rise',
          transition: 'fade',
          accent: '#fbbf24',
          background: { kind: 'gradient', colors: ['#12062b', '#4c1d95', '#12062b'], motion: 0.2, scrim: 0.55 }
        },
        {
          id: 'karaoke_2',
          layout: 'caption',
          kicker: 'VERSE 1',
          text: 'The music starts and the words begin to glow',
          duration: 4.0,
          enter: 'rise',
          transition: 'slide',
          accent: '#fbbf24',
          background: { kind: 'gradient', colors: ['#1a0833', '#5b21b6', '#1a0833'], motion: 0.18, scrim: 0.5 }
        },
        {
          id: 'karaoke_3',
          layout: 'caption',
          kicker: 'CHORUS',
          text: 'Sing it loud, let the whole room know',
          duration: 4.2,
          enter: 'rise',
          transition: 'slide',
          accent: '#fcd34d',
          background: { kind: 'mesh', colors: ['#2b0f3a', '#7c3aed', '#fbbf24'], motion: 0.25, scrim: 0.5 }
        },
        {
          id: 'karaoke_4',
          layout: 'caption',
          kicker: 'CHORUS',
          text: 'Every word lands exactly on the beat',
          duration: 4.0,
          enter: 'rise',
          transition: 'slide',
          accent: '#fbbf24',
          background: { kind: 'gradient', colors: ['#1a0833', '#5b21b6', '#1a0833'], motion: 0.18, scrim: 0.5 }
        }
      ],
      outro: { title: 'Thanks for singing', subtitle: 'Replace these lines with your own lyrics', duration: 2.4 }
    }
  },
  {
    id: 'ad-promo',
    name: 'Promotional Ad',
    badge: '16:9 · Ad',
    blurb: 'A punchy advertising cut: hook, benefit, proof and a clear call to action — tuned to hold attention.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'New Feature Launch',
      author: 'Product Marketing',
      theme: 'neon-circuit',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 260, wpm: 165 },
      scenes: [
        {
          id: 'ad_hook',
          layout: 'title',
          kicker: 'NOW LAUNCHING',
          text: 'Ship Videos in Minutes, Not Hours',
          subtext: 'Everything runs on your device — no render queue, no upload.',
          duration: 3.0,
          enter: 'spring',
          transition: 'fade',
          accent: '#00e5ff'
        },
        {
          id: 'ad_benefit',
          layout: 'bullets',
          kicker: 'WHAT YOU GET',
          text: 'Three Things That Save Your Day',
          items: [
            'Paste a script and get a timed video instantly',
            'Karaoke word highlighting synced to any audio',
            'Export a crisp H.264 MP4 right in the browser'
          ],
          duration: 4.6,
          enter: 'rise',
          transition: 'slide',
          accent: '#ff2fb9',
          background: { kind: 'mesh', colors: ['#04050c', '#0b2a4a', '#3a0a3d'], motion: 0.35, scrim: 0.4 }
        },
        {
          id: 'ad_proof',
          layout: 'stat',
          kicker: 'TRUSTED BY CREATORS',
          value: '100%',
          text: 'Of rendering happens locally — your content never leaves this device',
          duration: 3.4,
          enter: 'zoom',
          transition: 'wipe',
          accent: '#00e5ff'
        },
        {
          id: 'ad_cta',
          layout: 'title',
          kicker: 'START FREE',
          text: 'Open the Studio and Create Your First Video',
          subtext: 'No account, no per-video cost, no credits to run out.',
          duration: 3.2,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#ffb454'
        }
      ],
      outro: { title: 'Try it now', subtitle: 'Open the studio and pick this template', duration: 2.2 }
    }
  },
  {
    id: 'product-showcase',
    name: 'Product Showcase',
    badge: '9:16 · Product',
    blurb: 'Vertical product ad: hero shot, key features, a spec highlight and a call to action, all inside mobile safe areas.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Product Spotlight',
      author: 'Brand Studio',
      theme: 'sunset-drive',
      aspect: '9:16',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE_B, pauseMs: 240, wpm: 160 },
      scenes: [
        {
          id: 'prod_hero',
          layout: 'title',
          kicker: 'PRODUCT SPOTLIGHT',
          text: 'Meet the New Era of Everyday',
          subtext: 'Designed to fit the way you already work.',
          duration: 3.0,
          enter: 'spring',
          transition: 'fade',
          accent: '#ff7a45'
        },
        {
          id: 'prod_features',
          layout: 'bullets',
          kicker: 'WHAT MATTERS',
          text: 'Built Around Three Essentials',
          items: [
            'Effortless setup in seconds',
            'Polished output, every time',
            'Works fully offline when you need it'
          ],
          duration: 4.4,
          enter: 'rise',
          transition: 'slide',
          accent: '#ffd166',
          background: { kind: 'mesh', colors: ['#2b0f3a', '#b4366b', '#ff7a45'], motion: 0.32, scrim: 0.4 }
        },
        {
          id: 'prod_spec',
          layout: 'stat',
          kicker: 'BY THE NUMBERS',
          value: '9.5',
          text: 'Out of 10 user satisfaction from early adopters',
          duration: 3.2,
          enter: 'zoom',
          transition: 'wipe',
          accent: '#ffd166'
        },
        {
          id: 'prod_cta',
          layout: 'title',
          kicker: 'GET STARTED',
          text: 'See It in Action Today',
          subtext: 'Open this template and make it yours.',
          duration: 3.0,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#ff7a45'
        }
      ],
      outro: { title: 'Yours to explore', subtitle: 'Replace the copy with your product', duration: 2.2 }
    }
  },
  {
    id: 'sales-pitch',
    name: 'Sales Pitch',
    badge: '16:9 · Sales',
    blurb: 'A complete pitch arc: name the problem, present the solution, prove it, then make the offer.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'The Solution Pitch',
      author: 'Sales Team',
      theme: 'nocturne',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 300, wpm: 155 },
      scenes: [
        {
          id: 'pitch_problem',
          layout: 'title',
          kicker: 'THE PROBLEM',
          text: 'Video Production Should Not Take a Day',
          subtext: 'Manual syncing, uploads and render queues slow every team down.',
          duration: 3.4,
          enter: 'spring',
          transition: 'fade',
          accent: '#f4f5f7'
        },
        {
          id: 'pitch_solution',
          layout: 'bullets',
          kicker: 'THE SOLUTION',
          text: 'One Browser, One Workflow',
          items: [
            'Bring your own audio and script',
            'Auto-align and design in minutes',
            'Export a ready-to-publish MP4'
          ],
          duration: 4.6,
          enter: 'rise',
          transition: 'slide',
          accent: '#38bdf8'
        },
        {
          id: 'pitch_proof',
          layout: 'stat',
          kicker: 'THE PROOF',
          value: '0',
          text: 'Cloud render costs — every frame is produced on your own device',
          duration: 3.4,
          enter: 'zoom',
          transition: 'wipe',
          accent: '#ffb454'
        },
        {
          id: 'pitch_offer',
          layout: 'title',
          kicker: 'THE OFFER',
          text: 'Start Free — No Credits, No Account',
          subtext: 'Open the studio and pitch your next idea today.',
          duration: 3.4,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#38bdf8'
        }
      ],
      outro: { title: 'Ready when you are', subtitle: 'Open the studio to begin', duration: 2.2 }
    }
  },
  {
    id: 'music-video',
    name: 'Music Video',
    badge: '9:16 · Music',
    blurb: 'A vertical music video with word-level karaoke highlighting — entertainment content tuned for Shorts and Reels.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Late Night Drive',
      author: 'Indie Artist',
      theme: 'neon-circuit',
      aspect: '9:16',
      fps: 30,
      karaoke: 'word',
      voice: { voiceId: DEFAULT_VOICE_B, pauseMs: 240, wpm: 168 },
      scenes: [
        {
          id: 'mv_1',
          layout: 'title',
          kicker: 'NEW SINGLE',
          text: 'Late Night Drive',
          subtext: 'Press play and sing along.',
          duration: 3.0,
          enter: 'spring',
          transition: 'fade',
          accent: '#00e5ff'
        },
        {
          id: 'mv_2',
          layout: 'caption',
          kicker: 'VERSE 1',
          text: 'City lights blur past the window as the bassline drops',
          duration: 4.0,
          enter: 'rise',
          transition: 'slide',
          accent: '#ff2fb9',
          background: { kind: 'mesh', colors: ['#04050c', '#0b2a4a', '#3a0a3d'], motion: 0.4, scrim: 0.45 }
        },
        {
          id: 'mv_3',
          layout: 'caption',
          kicker: 'CHORUS',
          text: 'We ride the glow of a neon dream all night',
          duration: 4.2,
          enter: 'rise',
          transition: 'slide',
          accent: '#00e5ff',
          background: { kind: 'gradient', colors: ['#090612', '#2e1042', '#090612'], motion: 0.3, scrim: 0.45 }
        },
        {
          id: 'mv_4',
          layout: 'caption',
          kicker: 'OUTRO',
          text: 'Until the morning comes and the music fades away',
          duration: 4.0,
          enter: 'rise',
          transition: 'fade',
          accent: '#ff2fb9'
        }
      ],
      outro: { title: 'Follow for more', subtitle: 'Replace these lyrics with your own', duration: 2.4 }
    }
  },
  {
    id: 'how-to-tutorial',
    name: 'How-To Tutorial',
    badge: '16:9 · Tutorial',
    blurb: 'A clear step-by-step walkthrough: title, numbered steps, a key tip and a recap — perfect for how-to content.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'How to Sync Lyrics',
      author: 'Creator Academy',
      theme: 'paper-light',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 300, wpm: 150 },
      scenes: [
        {
          id: 'how_title',
          layout: 'title',
          kicker: 'HOW-TO GUIDE',
          text: 'How to Sync Your Lyrics in Five Steps',
          subtext: 'From an audio file to a polished, timed lyric video.',
          duration: 3.4,
          enter: 'spring',
          transition: 'fade',
          accent: '#b91c1c'
        },
        {
          id: 'how_steps',
          layout: 'bullets',
          kicker: 'THE STEPS',
          text: 'Follow Each Step in Order',
          items: [
            'Drop your audio file into the studio',
            'Paste or import your lyrics',
            'Tap-sync each line as the track plays',
            'Pick a theme and export your MP4'
          ],
          duration: 5.2,
          enter: 'rise',
          transition: 'slide',
          accent: '#c2410c',
          background: { kind: 'solid', colors: ['#f7f5f0'], motion: 0, scrim: 0 }
        },
        {
          id: 'how_tip',
          layout: 'quote',
          kicker: 'PRO TIP',
          text: 'Use auto-align first, then tap-sync the lines that need a closer look.',
          subtext: 'Estimated timings are marked low-confidence so you know where to focus.',
          duration: 4.0,
          enter: 'fade',
          transition: 'fade',
          accent: '#b91c1c'
        },
        {
          id: 'how_recap',
          layout: 'title',
          kicker: 'YOU DID IT',
          text: 'Your Lyric Video Is Ready to Export',
          subtext: 'Open the Export step to render and download.',
          duration: 3.0,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#c2410c'
        }
      ],
      outro: { title: 'Now go make it', subtitle: 'Open the studio to try it yourself', duration: 2.2 }
    }
  },
  {
    id: 'business-report',
    name: 'Business Report',
    badge: '16:9 · Business',
    blurb: 'A polished corporate report: headline, KPI callouts and an animated chart — for quarterly and strategy updates.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Quarterly Business Review',
      author: 'Strategy Office',
      theme: 'aurora',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: 'en_GB-alan-medium', pauseMs: 340, wpm: 148 },
      scenes: [
        {
          id: 'biz_title',
          layout: 'title',
          kicker: 'QUARTERLY REVIEW',
          text: 'Quarterly Business Performance',
          subtext: 'A data-driven summary of the quarter’s results.',
          duration: 3.4,
          enter: 'spring',
          transition: 'fade',
          accent: '#16a085'
        },
        {
          id: 'biz_kpi1',
          layout: 'stat',
          kicker: 'REVENUE GROWTH',
          value: '+28%',
          text: 'Year-over-year revenue across all product lines',
          subtext: 'Driven by expansion in three key markets.',
          duration: 3.6,
          enter: 'spring',
          transition: 'wipe',
          accent: '#34d399',
          background: { kind: 'mesh', colors: ['#04121a', '#0d3b3f', '#312e81'], motion: 0.22, scrim: 0.4 }
        },
        {
          id: 'biz_chart',
          layout: 'chart',
          kicker: 'MARKET SHARE (%)',
          text: 'Share Across Four Regions',
          chart: [
            { label: 'North America', value: 42, color: '#16a085' },
            { label: 'Europe', value: 28, color: '#38bdf8' },
            { label: 'Asia Pacific', value: 19, color: '#a78bfa' },
            { label: 'Latin America', value: 11, color: '#ffb454' }
          ],
          subtext: 'Consolidated across the quarter.',
          duration: 4.6,
          enter: 'rise',
          transition: 'slide',
          accent: '#16a085'
        },
        {
          id: 'biz_outlook',
          layout: 'bullets',
          kicker: 'OUTLOOK',
          text: 'Three Priorities for Next Quarter',
          items: [
            'Expand into two new regions',
            'Launch the next product line',
            'Improve export reliability further'
          ],
          duration: 4.6,
          enter: 'rise',
          transition: 'slide',
          accent: '#7dd3fc'
        }
      ],
      outro: { title: 'Thank you', subtitle: 'Questions? Open the studio to explore', duration: 2.2 }
    }
  },
  {
    id: 'news-announcement',
    name: 'News Announcement',
    badge: '16:9 · News',
    blurb: 'A fast headline-led news bump: breaking headline, the key facts, context and a return to the story.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Breaking Update',
      author: 'News Desk',
      theme: 'mono-brutal',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 220, wpm: 170 },
      scenes: [
        {
          id: 'news_break',
          layout: 'title',
          kicker: 'BREAKING',
          text: 'Major Update Announced Today',
          subtext: 'Here is what you need to know.',
          duration: 2.8,
          enter: 'clip',
          transition: 'fade',
          accent: '#ffffff'
        },
        {
          id: 'news_facts',
          layout: 'bullets',
          kicker: 'THE FACTS',
          text: 'Three Points at a Glance',
          items: [
            'The change takes effect immediately',
            'It applies to all users worldwide',
            'Details and timelines are now published'
          ],
          duration: 4.4,
          enter: 'rise',
          transition: 'slide',
          accent: '#ffffff',
          background: { kind: 'solid', colors: ['#000000'], motion: 0, scrim: 0 }
        },
        {
          id: 'news_context',
          layout: 'caption',
          kicker: 'CONTEXT',
          text: 'The update follows months of development and broad testing.',
          duration: 3.6,
          enter: 'rise',
          transition: 'fade',
          accent: '#ffffff'
        },
        {
          id: 'news_return',
          layout: 'title',
          kicker: 'BACK TO YOU',
          text: 'Stay Tuned for More',
          subtext: 'We will continue to cover this story.',
          duration: 2.8,
          enter: 'clip',
          transition: 'fade',
          accent: '#ffffff'
        }
      ],
      outro: { title: 'More soon', subtitle: 'Open the studio to reuse this layout', duration: 2.0 }
    }
  },
  {
    id: 'testimonial',
    name: 'Testimonial',
    badge: '16:9 · Testimonial',
    blurb: 'Social-proof video built around quotes: a strong opening line, supporting quotes and a call to action.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'What Creators Say',
      author: 'Community',
      theme: 'sunset-drive',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE_B, pauseMs: 320, wpm: 150 },
      scenes: [
        {
          id: 'tst_open',
          layout: 'title',
          kicker: 'TESTIMONIALS',
          text: 'Loved by Creators Everywhere',
          subtext: 'Here is what people are saying.',
          duration: 3.2,
          enter: 'spring',
          transition: 'fade',
          accent: '#ff7a45'
        },
        {
          id: 'tst_1',
          layout: 'quote',
          kicker: 'FROM A MUSICIAN',
          text: '“It turned my rough recording into a polished lyric video in minutes.”',
          subtext: 'Satisfied creator',
          duration: 4.0,
          enter: 'fade',
          transition: 'fade',
          accent: '#ffd166',
          background: { kind: 'mesh', colors: ['#2b0f3a', '#b4366b', '#ff7a45'], motion: 0.28, scrim: 0.42 }
        },
        {
          id: 'tst_2',
          layout: 'quote',
          kicker: 'FROM A PODCASTER',
          text: '“The dual-voice layout made my episodes feel instantly professional.”',
          subtext: 'Satisfied creator',
          duration: 4.0,
          enter: 'fade',
          transition: 'fade',
          accent: '#ffd166'
        },
        {
          id: 'tst_cta',
          layout: 'title',
          kicker: 'JOIN THEM',
          text: 'Make Your Next Video with VidLyrics',
          subtext: 'Open the studio and start from a template.',
          duration: 3.2,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#ff7a45'
        }
      ],
      outro: { title: 'Your turn', subtitle: 'Add your own testimonials', duration: 2.2 }
    }
  },
  {
    id: 'event-promo',
    name: 'Event Promo',
    badge: '9:16 · Event',
    blurb: 'A vertical event promo: date and location up front, what to expect, and a clear register call to action.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Summer Launch Event',
      author: 'Events Team',
      theme: 'cinema-classic',
      aspect: '9:16',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 260, wpm: 158 },
      scenes: [
        {
          id: 'evt_date',
          layout: 'title',
          kicker: 'JOIN US',
          text: 'Summer Launch Event',
          subtext: 'Save the date — one night, one launch.',
          duration: 3.0,
          enter: 'spring',
          transition: 'fade',
          accent: '#e8c87a'
        },
        {
          id: 'evt_when',
          layout: 'stat',
          kicker: 'WHEN & WHERE',
          value: 'Jul 18',
          text: 'Live at the Downtown Studio — doors open at 6 PM',
          duration: 3.4,
          enter: 'zoom',
          transition: 'wipe',
          accent: '#e8c87a',
          background: { kind: 'gradient', colors: ['#000000', '#1a1408', '#000000'], motion: 0.1, scrim: 0.35 }
        },
        {
          id: 'evt_what',
          layout: 'bullets',
          kicker: 'WHAT TO EXPECT',
          text: 'Three Things in One Night',
          items: [
            'Live demo of the new workflow',
            'Hands-on template workshop',
            'Networking with fellow creators'
          ],
          duration: 4.4,
          enter: 'rise',
          transition: 'slide',
          accent: '#f7f3e8'
        },
        {
          id: 'evt_cta',
          layout: 'title',
          kicker: 'REGISTER NOW',
          text: 'Grab Your Free Spot',
          subtext: 'Seats are limited — sign up today.',
          duration: 3.0,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#e8c87a'
        }
      ],
      outro: { title: 'See you there', subtitle: 'Replace the details with your event', duration: 2.2 }
    }
  },
  {
    id: 'edu-explainer',
    name: 'Educational Explainer',
    badge: '16:9 · Education',
    blurb: 'A teaching explainer: concept intro, the key idea with a chart, and a recap — for lessons and explainers.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Understanding the Render Loop',
      author: 'Education Team',
      theme: 'aurora',
      aspect: '16:9',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 320, wpm: 148 },
      scenes: [
        {
          id: 'edu_intro',
          layout: 'title',
          kicker: 'LEARN IT',
          text: 'How a Render Loop Actually Works',
          subtext: 'A simple, visual explanation of frame rendering.',
          duration: 3.4,
          enter: 'spring',
          transition: 'fade',
          accent: '#16a085'
        },
        {
          id: 'edu_idea',
          layout: 'bullets',
          kicker: 'THE KEY IDEA',
          text: 'Every Frame Is a Pure Function',
          items: [
            'Compute the state for a moment in time',
            'Paint that state onto the canvas',
            'Repeat for every frame at a constant rate'
          ],
          duration: 4.8,
          enter: 'rise',
          transition: 'slide',
          accent: '#38bdf8'
        },
        {
          id: 'edu_chart',
          layout: 'chart',
          kicker: 'WHY IT MATTERS',
          text: 'Preview Matches Export',
          chart: [
            { label: 'Preview', value: 100, color: '#16a085' },
            { label: 'Exported file', value: 100, color: '#38bdf8' }
          ],
          subtext: 'The same renderer produces both — no surprises.',
          duration: 4.0,
          enter: 'rise',
          transition: 'slide',
          accent: '#16a085',
          background: { kind: 'mesh', colors: ['#04121a', '#0d3b3f', '#312e81'], motion: 0.22, scrim: 0.4 }
        },
        {
          id: 'edu_recap',
          layout: 'title',
          kicker: 'RECAP',
          text: 'Deterministic, Reproducible, Local',
          subtext: 'That is the whole idea — now apply it to your own videos.',
          duration: 3.2,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#7dd3fc'
        }
      ],
      outro: { title: 'Now try it', subtitle: 'Open the studio to build your own', duration: 2.2 }
    }
  },
  {
    id: 'fitness-workout',
    name: 'Fitness Workout',
    badge: '9:16 · Fitness',
    blurb: 'A vertical workout clip: session title, exercise timer stats and a motivational close — for short fitness content.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: '10-Minute Mobility Flow',
      author: 'Fitness Studio',
      theme: 'neon-circuit',
      aspect: '9:16',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE_B, pauseMs: 220, wpm: 165 },
      scenes: [
        {
          id: 'fit_title',
          layout: 'title',
          kicker: 'WORKOUT',
          text: '10-Minute Mobility Flow',
          subtext: 'No equipment, anywhere. Press play.',
          duration: 3.0,
          enter: 'spring',
          transition: 'fade',
          accent: '#00e5ff'
        },
        {
          id: 'fit_stat',
          layout: 'stat',
          kicker: 'SESSION',
          value: '10 min',
          text: 'Four moves, 45 seconds each, 15 seconds rest',
          duration: 3.4,
          enter: 'zoom',
          transition: 'wipe',
          accent: '#ff2fb9',
          background: { kind: 'mesh', colors: ['#04050c', '#0b2a4a', '#3a0a3d'], motion: 0.35, scrim: 0.4 }
        },
        {
          id: 'fit_moves',
          layout: 'bullets',
          kicker: 'THE MOVES',
          text: 'What You Will Do',
          items: [
            'Hip circles to warm up',
            'Cat-cow for the spine',
            'Inchworms for the shoulders',
            'Deep squats to finish'
          ],
          duration: 4.6,
          enter: 'rise',
          transition: 'slide',
          accent: '#00e5ff'
        },
        {
          id: 'fit_close',
          layout: 'title',
          kicker: 'FINISH STRONG',
          text: 'Cool Down and Feel the Release',
          subtext: 'Save this and move with it tomorrow.',
          duration: 3.0,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#ff2fb9'
        }
      ],
      outro: { title: 'See you next session', subtitle: 'Replace with your own routine', duration: 2.2 }
    }
  },
  {
    id: 'recipe-steps',
    name: 'Recipe Steps',
    badge: '1:1 · Recipe',
    blurb: 'A square recipe video: title, the ingredients, step-by-step instructions and a satisfying finish.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Five-Minute Pasta',
      author: 'Home Kitchen',
      theme: 'paper-light',
      aspect: '1:1',
      fps: 30,
      voice: { voiceId: DEFAULT_VOICE, pauseMs: 300, wpm: 150 },
      scenes: [
        {
          id: 'rec_title',
          layout: 'title',
          kicker: 'RECIPE',
          text: 'Five-Minute Garlic Pasta',
          subtext: 'A fast, comforting weeknight dinner.',
          duration: 3.0,
          enter: 'spring',
          transition: 'fade',
          accent: '#b91c1c'
        },
        {
          id: 'rec_ingredients',
          layout: 'bullets',
          kicker: 'YOU WILL NEED',
          text: 'Four Simple Ingredients',
          items: [
            'Spaghetti, a generous portion',
            'Three cloves of garlic',
            'Olive oil and a pinch of chilli',
            'Fresh parsley to finish'
          ],
          duration: 4.4,
          enter: 'rise',
          transition: 'slide',
          accent: '#c2410c',
          background: { kind: 'solid', colors: ['#f7f5f0'], motion: 0, scrim: 0 }
        },
        {
          id: 'rec_steps',
          layout: 'bullets',
          kicker: 'THE STEPS',
          text: 'Cook It in Three Moves',
          items: [
            'Boil the pasta until just tender',
            'Gently warm the garlic in olive oil',
            'Toss them together and finish with parsley'
          ],
          duration: 4.6,
          enter: 'rise',
          transition: 'slide',
          accent: '#b91c1c'
        },
        {
          id: 'rec_finish',
          layout: 'title',
          kicker: 'SERVE',
          text: 'Plate It and Enjoy',
          subtext: 'Tweak the chilli to taste.',
          duration: 3.0,
          enter: 'wordPop',
          transition: 'fade',
          accent: '#c2410c'
        }
      ],
      outro: { title: 'Bon appétit', subtitle: 'Replace with your own recipe', duration: 2.2 }
    }
  },
  {
    id: 'blank-starter',
    name: 'Blank Starter',
    badge: '16:9 · Blank',
    blurb: 'A clean empty starting point with one title card — build anything you want from scratch, or save your own template.',
    spec: {
      kind: 'vidlyrics.spec',
      version: VIDEO_SPEC_VERSION,
      title: 'Untitled Video',
      author: 'You',
      theme: 'nocturne',
      aspect: '16:9',
      fps: 30,
      scenes: [
        {
          id: 'blank_title',
          layout: 'title',
          kicker: 'START HERE',
          text: 'Your Video Title',
          subtext: 'Replace this card and add your own scenes.',
          duration: 3.5,
          enter: 'spring',
          transition: 'fade',
          accent: '#ffb454'
        },
        {
          id: 'blank_placeholder',
          layout: 'caption',
          kicker: 'YOUR CONTENT',
          text: 'Add your first line of text or narration here',
          duration: 3.5,
          enter: 'rise',
          transition: 'slide',
          accent: '#38bdf8'
        }
      ]
    }
  }
];

export function getVideoTemplate(id: string): VideoTemplate {
  return VIDEO_TEMPLATES.find((t) => t.id === id) ?? VIDEO_TEMPLATES[0]!;
}

/** Ready-to-append scene snippets surfaced in the Code panel's quick-insert bar. */
export const SCENE_SNIPPETS: { layout: SceneLayout; label: string; create: () => SpecScene }[] = [
  {
    layout: 'title',
    label: '+ Title',
    create: () => ({
      layout: 'title',
      kicker: 'SECTION',
      text: 'Your Scene Headline',
      subtext: 'Supporting line that reinforces the main idea.',
      duration: 3.5,
      enter: 'spring',
      transition: 'fade'
    })
  },
  {
    layout: 'stat',
    label: '+ Stat',
    create: () => ({
      layout: 'stat',
      kicker: 'KEY METRIC',
      value: '98%',
      text: 'Describe what this number proves',
      subtext: 'Optional context or data source.',
      duration: 3.5,
      enter: 'spring',
      transition: 'wipe'
    })
  },
  {
    layout: 'bullets',
    label: '+ Bullets',
    create: () => ({
      layout: 'bullets',
      kicker: 'OVERVIEW',
      text: 'Three Core Takeaways',
      items: ['First clear takeaway', 'Second supporting point', 'Third actionable step'],
      duration: 4.8,
      enter: 'rise',
      transition: 'slide'
    })
  },
  {
    layout: 'code',
    label: '+ Code',
    create: () => ({
      layout: 'code',
      kicker: 'example.ts',
      text: 'Explain what this snippet does in one sentence.',
      items: ['const message = "Hello from code!";', 'console.log(message);'],
      subtext: 'Runs locally with zero setup.',
      duration: 4.5,
      enter: 'zoom',
      transition: 'wipe'
    })
  },
  {
    layout: 'chart',
    label: '+ Chart',
    create: () => ({
      layout: 'chart',
      kicker: 'COMPARISON',
      text: 'Results Across Categories',
      chart: [
        { label: 'Option A', value: 92, color: '#38bdf8' },
        { label: 'Option B', value: 74, color: '#ffb454' },
        { label: 'Option C', value: 58, color: '#a78bfa' }
      ],
      duration: 4.5,
      enter: 'rise',
      transition: 'slide'
    })
  },
  {
    layout: 'quote',
    label: '+ Quote',
    create: () => ({
      layout: 'quote',
      text: 'Simplicity is prerequisite for reliability.',
      subtext: 'Edsger W. Dijkstra',
      duration: 3.8,
      enter: 'fade',
      transition: 'fade'
    })
  },
  {
    layout: 'caption',
    label: '+ Caption',
    create: () => ({
      layout: 'caption',
      text: 'Spoken narration line with synced word highlighting.',
      duration: 'auto',
      enter: 'rise'
    })
  }
];

/**
 * Self-contained prompt users can copy into any AI coding assistant (Claude Code,
 * ChatGPT, Gemini, etc.) to turn a raw script or topic into a valid VidLyrics spec.
 */
export function buildAiSpecPrompt(): string {
  return `Convert my script or topic below into a single valid JSON object matching VidLyrics's \`vidlyrics.spec\` v2 format (output JSON only, no markdown commentary):

{
  "kind": "vidlyrics.spec",
  "version": 2,
  "title": "Video Title",
  "author": "Channel Name",
  "theme": "nocturne | neon-circuit | paper-light | sunset-drive | mono-brutal | aurora | cinema-classic | karaoke-stage",
  "aspect": "16:9 | 9:16 | 1:1 | 4:5 | 4:3",
  "fps": 30,
  "voice": {
    "voiceId": "${DEFAULT_VOICE}",
    "voiceIdB": "${DEFAULT_VOICE_B}",
    "pauseMs": 300,
    "wpm": 155
  },
  "scenes": [
    {
      "layout": "title | caption | stat | bullets | quote | code | chart",
      "kicker": "OPTIONAL EYEBROW OR FILENAME",
      "text": "On-screen headline or caption (required)",
      "value": "Required for stat layout (e.g. '10x', '$0', '99.5%')",
      "subtext": "Optional supporting line or quote author",
      "narration": "Optional spoken override for local TTS (helpful on code/chart/stat scenes)",
      "items": ["Bullet points for bullets layout, or code lines for code layout"],
      "chart": [{ "label": "Bar name", "value": 85, "color": "#38bdf8" }],
      "duration": "auto (or a positive number of seconds)",
      "speaker": "A | B",
      "enter": "spring | rise | fade | zoom | clip | blur | wordCascade",
      "transition": "fade | slide | wipe | zoom | none",
      "accent": "#ffb454",
      "sprites": [{ "id": "hero-instance", "assetId": "EXACT_ID_OF_AN_IMPORTED_LOCAL_IMAGE", "assetName": "Hero", "x": 0.3, "y": 0.72, "width": 0.24, "rotation": 0, "opacity": 1, "zIndex": 1, "motion": "float" }],
      "background": { "kind": "mesh | gradient | solid", "colors": ["#070911", "#14233d", "#2b193f"], "motion": 0.3, "scrim": 0.38 }
    }
  ],
  "outro": { "title": "Thanks for watching", "subtitle": "Optional call to action", "duration": 2.5 }
}

Guidelines:
- Use ${DEFAULT_VOICE} for US English narration or ${DEFAULT_VOICE_B} for a female US voice. Both models are public domain. Other bundled IDs if requested: ${PIPER_VOICES.map(v => v.id).join(', ')}.
- Split the script into punchy 3–6 second scenes mixing \`title\`, \`bullets\`, \`stat\`, \`chart\`, \`code\`, \`quote\`, and \`caption\` layouts where they fit naturally.
- Use \`"duration": "auto"\` so VidLyrics's local Piper TTS can auto-sync exact scene durations to spoken voiceover.
- Put words viewers should see in "text" or "subtext". "narration" is for speech only. Split long passages across scenes instead of crowding a card.
- Keep colors high-contrast and legible inside mobile/desktop safe areas.
- Only include a \`sprites\` array when I provide exact IDs for images already imported into VidLyrics; never invent asset IDs. Without supplied image IDs, omit sprites and use backgrounds/layouts instead.

MY SCRIPT / TOPIC:
[Paste your script or topic here]`;
}
