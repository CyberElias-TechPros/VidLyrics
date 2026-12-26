/**
 * AdSense integration.
 *
 * This is deliberately a thin, gated layer over the AdSense SDK. The app's
 * core promise is that audio and content never leave the device, so advertising
 * is opt-in at the deployment level: nothing here loads the AdSense script
 * unless an operator sets `enabled: true` and a real `publisherId` in the edge
 * config. When disabled (the default), ad slots render nothing and the only
 * network request during normal use remains the page itself.
 *
 * The SDK is loaded lazily and exactly once per publisher id. Each `AdSlot`
 * renders a responsive `<ins>` element and pushes its ad unit after the script
 * is ready. If the script fails to load, the slot renders a discreet,
 * non-ad placeholder rather than a broken empty box.
 *
 * Ads appear only on content pages (landing, guide). The editor never mounts
 * an ad slot — advertising a tool in the middle of a work session would break
 * the experience and the product's credibility.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getEdgeClient, type AdsenseConfig } from '../../backend/edge';

/** AdSense SDK globals, as defined by pagead2.googlesyndication.com. */
declare global {
  interface Window {
    adsbygoogle?: unknown[];
    google_ads_client?: string;
  }
}

/** AdSense script base URL. Loaded once per publisher id. */
const ADSENSE_SCRIPT_URL = (publisherId: string) =>
  `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${publisherId}`;

/** In-flight script loads, keyed by publisher id, so we never inject twice. */
const pendingLoads = new Map<string, Promise<boolean>>();
/** Loaded publisher ids, so repeated calls short-circuit. */
const loadedPublishers = new Set<string>();

/**
 * Idempotently load the AdSense SDK for a publisher id. Resolves true when the
 * script has been injected (not necessarily when it has finished executing —
 * the `push` calls queue on `window.adsbygoogle` until the script runs).
 */
export function loadAdsenseScript(publisherId: string): Promise<boolean> {
  if (!publisherId) return Promise.resolve(false);
  if (loadedPublishers.has(publisherId)) return Promise.resolve(true);
  const existing = pendingLoads.get(publisherId);
  if (existing) return existing;

  const promise = new Promise<boolean>((resolve) => {
    try {
      if (typeof document === 'undefined') {
        resolve(false);
        return;
      }
      const existingScript = Array.from(document.querySelectorAll('script[data-adsense-client]')).find(
        (node) => node.getAttribute('data-adsense-client') === publisherId
      );
      if (existingScript) {
        loadedPublishers.add(publisherId);
        resolve(true);
        return;
      }
      const script = document.createElement('script');
      script.src = ADSENSE_SCRIPT_URL(publisherId);
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.setAttribute('data-adsense-client', publisherId);
      script.onload = () => {
        loadedPublishers.add(publisherId);
        resolve(true);
      };
      script.onerror = () => {
        // Failed load: remove the marker so a later call can retry, but never
        // leave the slot showing a broken ad. resolve(false) lets the slot
        // render its discreet placeholder.
        pendingLoads.delete(publisherId);
        resolve(false);
      };
      const first = document.getElementsByTagName('script')[0];
      if (first && first.parentNode) first.parentNode.insertBefore(script, first);
      else document.head.appendChild(script);
    } catch {
      pendingLoads.delete(publisherId);
      resolve(false);
    }
  });
  pendingLoads.set(publisherId, promise);
  return promise;
}

/**
 * Push an ad unit onto the AdSense queue. Call after the `<ins>` element is
 * in the DOM. Returns false when AdSense is not available (script not loaded
 * or failed), so callers can fall back to a placeholder.
 */
export function pushAdUnit(adUnitId: string): boolean {
  if (!window.adsbygoogle) return false;
  try {
    // The SDK appends to this array; pushing an empty object triggers a render
    // for every registered <ins data-ad-slot=...> on the page.
    (window.adsbygoogle as unknown[]).push({});
    return true;
  } catch {
    return false;
  }
}

/** Whether the AdSense SDK has been injected for the given publisher. */
export function isAdsenseLoaded(publisherId: string): boolean {
  return publisherId !== '' && loadedPublishers.has(publisherId);
}

/** Ad slot sizes: responsive by default, with an optional fixed fallback. */
export interface AdSlotOptions {
  /** Accessible label for the slot (e.g. "Advertisement"). */
  label: string;
  /** Optional fixed width fallback in px (AdSense auto-responsive by default). */
  width?: number;
  /** Optional fixed height fallback in px. */
  height?: number;
}

/**
 * AdSense ad slot. Renders a responsive `<ins className="adsbygoogle">` and
 * pushes the ad unit once mounted. Renders nothing when ads are disabled or
 * the publisher id is unset; renders a discreet placeholder when the script
 * fails to load.
 *
 * The component is a pure consumer of edge config: it reads `enabled`,
 * `publisherId` and the slot's ad unit id from props (sourced from the edge
 * client), so the ad decision lives entirely in config, never in component
 * state that could drift.
 */
export function AdSlot({
  slotName,
  config,
  options
}: {
  slotName: string;
  config: AdsenseConfig | undefined;
  options: AdSlotOptions;
}): ReactNode {
  const enabled = config?.enabled === true && config.publisherId !== '';
  const adUnitId = config?.slots?.[slotName] ?? '';
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'fallback'>('idle');
  const insRef = useRef<HTMLModElement | null>(null);
  const pushedRef = useRef(false);

  useEffect(() => {
    if (!enabled || !adUnitId) {
      // Ads off or slot not configured: render nothing. No script, no request.
      setStatus('idle');
      return;
    }
    let cancelled = false;
    setStatus('loading');
    loadAdsenseScript(config!.publisherId).then((loaded) => {
      if (cancelled) return;
      if (loaded && insRef.current) {
        insRef.current.setAttribute('data-ad-client', config!.publisherId);
        insRef.current.setAttribute('data-ad-slot', adUnitId);
        insRef.current.setAttribute('data-ad-format', 'auto');
        insRef.current.setAttribute('data-full-width-responsive', 'true');
        if (options.width) insRef.current.setAttribute('data-ad-width', String(options.width));
        if (options.height) insRef.current.setAttribute('data-ad-height', String(options.height));
        const pushed = pushAdUnit(adUnitId);
        if (pushed) {
          setStatus('ready');
        } else {
          setStatus('fallback');
        }
      } else {
        setStatus('fallback');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, adUnitId, config, options.width, options.height]);

  if (!enabled || !adUnitId) return null;

  if (status === 'fallback') {
    // Script failed to load: a discreet, labelled placeholder. Not an ad, so
    // it carries no AdSense markup and makes no further network requests.
    return (
      <div className="ad-slot ad-slot-fallback" role="complementary" aria-label={options.label}>
        <span className="ad-slot-label">{options.label}</span>
      </div>
    );
  }

  return (
    <div className="ad-slot" role="complementary" aria-label={options.label} data-ad-status={status}>
      <ins
        ref={insRef}
        className="adsbygoogle ad-slot-ins"
        style={{ display: 'block', width: '100%', minHeight: options.height ?? 110 }}
      />
    </div>
  );
}


/**
 * Load the AdSense config from the edge client. Returns the config once the
 * edge manifest has been fetched (or the default, disabled config on failure
 * or offline). The fetch is idempotent and degrades to disabled — ad slots
 * render nothing when the config is unavailable, so the app never depends on
 * the edge service for ads.
 */
export function useAdsenseConfig(): AdsenseConfig | undefined {
  const [config, setConfig] = useState<AdsenseConfig | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void getEdgeClient()
      .getConfig()
      .then((edgeConfig) => {
        if (!cancelled) setConfig(edgeConfig.adsense);
      })
      .catch(() => {
        /* offline or edge unavailable: leave config undefined, slots render nothing */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return config;
}
