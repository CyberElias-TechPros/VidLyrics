import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The Content-Security-Policy is shipped in three places (production
 * vercel.json, the legacy Cloudflare Pages _headers file, and the vite dev
 * server so CI e2e runs under the real policy). These tests fail CI when the
 * copies drift or when a dangerous relaxation is introduced — see
 * docs/adr/0005-csp-header.md.
 */

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function cspFromVercel(): string {
  const config = JSON.parse(readFileSync(join(repoRoot, 'apps/web/vercel.json'), 'utf8')) as {
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };
  const global = config.headers.find((block) => block.source === '/(.*)');
  const header = global?.headers.find((entry) => entry.key === 'Content-Security-Policy');
  expect(header, 'vercel.json must define Content-Security-Policy on /(.*)').toBeDefined();
  return header!.value;
}

function cspFromHeadersFile(): string {
  const text = readFileSync(join(repoRoot, 'apps/web/public/_headers'), 'utf8');
  const match = /^\s*Content-Security-Policy: (.+)$/m.exec(text);
  expect(match, 'public/_headers must define Content-Security-Policy').not.toBeNull();
  return match![1]!;
}

function cspFromViteConfig(): { production: string; development: string } {
  const text = readFileSync(join(repoRoot, 'apps/web/vite.config.ts'), 'utf8');
  const production = /const CSP =\s*\n?\s*"([^"]+)";/.exec(text);
  expect(production, 'vite.config.ts must define the canonical CSP constant').not.toBeNull();
  const devVariant = /const CSP_DEV = CSP\.replace\(/.test(text);
  expect(devVariant, 'vite.config.ts must derive the dev CSP from the canonical one').toBe(true);
  return { production: production![1]!, development: '' };
}

describe('security headers', () => {
  const vercel = cspFromVercel();
  const headersFile = cspFromHeadersFile();
  const vite = cspFromViteConfig();

  it('keeps the three CSP copies byte-identical', () => {
    expect(headersFile).toBe(vercel);
    expect(vite.production).toBe(vercel);
  });

  it('carries the load-bearing directives', () => {
    expect(vercel).toContain("default-src 'self'");
    expect(vercel).toContain("'wasm-unsafe-eval'"); // audio codecs, Whisper, Piper, ONNX
    expect(vercel).toContain("connect-src 'self'"); // no third-party beacons possible
    expect(vercel).toContain("frame-ancestors 'none'"); // clickjacking
    expect(vercel).toContain("object-src 'none'");
    expect(vercel).toContain("worker-src 'self'");
  });

  it('never allows inline or eval scripts', () => {
    const scriptSrc = /script-src ([^;]+)/.exec(vercel)![1]!;
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(scriptSrc).not.toContain('data:');
    // ONNX Runtime's pthread bootstrap runs importScripts(blob:…) inside a
    // worker; importScripts is governed by script-src (worker-src does not
    // cover it) — removing blob: silently breaks local speech generation.
    expect(scriptSrc).toContain('blob:');
  });

  it('scopes the unsafe-eval exemption to transcription assets only', () => {
    const expectedWorkerCsp = vercel.replace(
      "script-src 'self' 'wasm-unsafe-eval' blob:",
      "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' blob:"
    );
    expect(expectedWorkerCsp, 'global CSP must contain the strict script-src').not.toBe(vercel);
    expect(vercel).not.toContain("'unsafe-eval'"); // page policy stays strict

    // vercel.json: dedicated block for the transcription worker + whisper chunks
    const config = JSON.parse(readFileSync(join(repoRoot, 'apps/web/vercel.json'), 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const workerBlock = config.headers.find((block) => block.source.includes('transcribe'));
    expect(workerBlock, 'vercel.json must exempt transcription assets').toBeDefined();
    const workerCsp = workerBlock!.headers.find((entry) => entry.key === 'Content-Security-Policy');
    expect(workerCsp?.value).toBe(expectedWorkerCsp);

    // public/_headers: every CSP line after the global one is the eval variant
    const headersText = readFileSync(join(repoRoot, 'apps/web/public/_headers'), 'utf8');
    const allCopies = [...headersText.matchAll(/^\s*Content-Security-Policy: (.+)$/gm)].map((m) => m[1]!);
    expect(allCopies.length).toBeGreaterThanOrEqual(3); // global + 2 worker rules
    expect(allCopies[0]).toBe(vercel);
    for (const copy of allCopies.slice(1)) expect(copy).toBe(expectedWorkerCsp);

    // vite dev/preview derive their eval variants from the canonical constants
    const viteText = readFileSync(join(repoRoot, 'apps/web/vite.config.ts'), 'utf8');
    expect(/const CSP_EVAL = CSP\.replace\(/.test(viteText)).toBe(true);
    expect(/const CSP_DEV_EVAL = CSP_DEV\.replace\(/.test(viteText)).toBe(true);
    expect(/const EVAL_EXEMPT_ASSET = \/transcribe\\\.worker\[.-\]\|whisper-node\//.test(viteText)).toBe(true);
  });

  it('still ships COOP/COEP isolation next to the CSP in production', () => {
    const config = JSON.parse(readFileSync(join(repoRoot, 'apps/web/vercel.json'), 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const global = config.headers.find((block) => block.source === '/(.*)')!;
    const keys = global.headers.map((entry) => entry.key);
    expect(keys).toContain('Cross-Origin-Opener-Policy');
    expect(keys).toContain('Cross-Origin-Embedder-Policy');
  });
});
