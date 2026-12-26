import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VIDEO_TEMPLATES } from '../src/core/spec/templates';
import { GuideJsonLd } from '../src/ui/pages/GuidePage';

/**
 * SEO/AEO/discovery-channel tests.
 *
 * These cover the discovery-channel surface that search engines, AI answer
 * engines and other crawlers read: the template catalogue (so templates are
 * always discoverable and well-formed) and the per-page structured data the
 * guide emits for rich results.
 */

describe('VIDEO_TEMPLATES', () => {
  it('exposes a non-empty catalogue of preset templates', () => {
    expect(VIDEO_TEMPLATES.length).toBeGreaterThanOrEqual(6);
    for (const template of VIDEO_TEMPLATES) {
      expect(template.id).toBeTruthy();
      expect(template.name).toBeTruthy();
      expect(template.badge).toBeTruthy();
      expect(template.blurb).toBeTruthy();
      expect(template.spec).toBeDefined();
      expect(template.spec.scenes).toBeTruthy();
    }
  });

  it('includes a dedicated karaoke lyric template for the core use case', () => {
    const karaoke = VIDEO_TEMPLATES.find((t) => t.id === 'karaoke-lyric');
    expect(karaoke).toBeDefined();
    expect(karaoke!.badge).toContain('Karaoke');
    expect(karaoke!.spec.theme).toBe('karaoke-stage');
    expect(karaoke!.spec.scenes.some((s) => s.layout === 'caption')).toBe(true);
  });

  it('uses unique ids so each template is addressable', () => {
    const ids = VIDEO_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('covers distinct video types and aspect ratios', () => {
    const badges = VIDEO_TEMPLATES.map((t) => t.badge);
    // At least one vertical and one 16:9 template, across distinct use cases.
    expect(badges.some((b) => b.includes('9:16'))).toBe(true);
    expect(badges.some((b) => b.includes('16:9'))).toBe(true);
  });
});

describe('GuideJsonLd', () => {
  it('emits Article and BreadcrumbList structured data', () => {
    const html = renderToStaticMarkup(createElement(GuideJsonLd));
    expect(html).toContain('application/ld+json');
    expect(html).toContain('"@type":"Article"');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('How to make a lyric video');
    expect(html).toContain('/guide#breadcrumb');
  });
});
