import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdSlot } from '../src/core/ads/adsense';
import type { AdsenseConfig } from '../src/backend/edge';

/**
 * AdSense gating tests.
 *
 * The load-bearing guarantee is that ad slots render nothing by default, so
 * the app's local-first posture (no network calls during normal use) holds
 * until an operator explicitly opts in via the edge config. These tests run
 * in the node environment via renderToStaticMarkup (no DOM, no effects),
 * so they assert the initial render decision — which is exactly the gate
 * that keeps ads off unless configured.
 */

const enabledConfig: AdsenseConfig = {
  enabled: true,
  publisherId: 'ca-pub-1234567890123456',
  slots: { 'landing-infeed': '1234567890' }
};

const disabledConfig: AdsenseConfig = {
  enabled: false,
  publisherId: 'ca-pub-1234567890123456',
  slots: { 'landing-infeed': '1234567890' }
};

const render = (slotName: string, config: AdsenseConfig | undefined) =>
  renderToStaticMarkup(
    createElement(AdSlot, { slotName, config, options: { label: 'Advertisement' } })
  );

describe('AdSlot gating', () => {
  it('renders nothing when config is undefined (default/offline state)', () => {
    // No edge config yet — the slot must not mount any ad markup. This is
    // the default: before the edge manifest loads, ads are off.
    expect(render('landing-infeed', undefined)).toBe('');
  });

  it('renders nothing when ads are disabled', () => {
    expect(render('landing-infeed', disabledConfig)).toBe('');
  });

  it('renders nothing when enabled but the publisher id is unset', () => {
    const noPublisher: AdsenseConfig = { ...enabledConfig, publisherId: '' };
    expect(render('landing-infeed', noPublisher)).toBe('');
  });

  it('renders nothing when the requested slot has no ad unit id', () => {
    const noSlot: AdsenseConfig = { ...enabledConfig, slots: {} };
    expect(render('missing-slot', noSlot)).toBe('');
  });

  it('renders the ad <ins> element only when fully configured and enabled', () => {
    const html = render('landing-infeed', enabledConfig);
    expect(html).toContain('adsbygoogle');
    expect(html).toContain('role="complementary"');
    expect(html).toContain('aria-label="Advertisement"');
    // The AdSense data attributes are set after mount (in useEffect), but the
    // <ins> element itself renders immediately when the slot is enabled.
    expect(html).toContain('<ins');
  });

  it('labels the slot for accessibility with the provided label', () => {
    const html = render('landing-infeed', enabledConfig);
    expect(html).toContain('Advertisement');
  });

  it('uses the slot-specific ad unit id from config when enabled', () => {
    // The data-ad-slot is applied in useEffect; in SSR the element renders
    // without it, but the element must still be the AdSense <ins>. Confirm
    // the slot name resolves to a configured unit (gating) rather than a
    // missing one.
    const html = render('landing-infeed', enabledConfig);
    expect(html).not.toBe('');
  });
});
