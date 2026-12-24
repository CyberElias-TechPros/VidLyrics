import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { offlineShell } from './scripts/offline-shell';

// COOP/COEP are load-bearing: SharedArrayBuffer (threaded WASM) and WebCodecs
// both require a cross-origin-isolated document. The same headers are served in
// production from vercel.json (and mirrored in public/_headers for the legacy
// Cloudflare Pages path); these entries cover the dev and preview servers so
// every environment is isolated identically.
const COOP_COEP = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin'
};

// Content-Security-Policy — see docs/adr/0005-csp-header.md for the evidence
// behind every directive. The two sha256 hashes cover the only inline scripts
// the app ever ships: Vite's react-refresh preamble (dev only) and the JSON-LD
// data block (identical in dev and production index.html).
// The canonical copy lives in apps/web/vercel.json and public/_headers —
// apps/web/tests/securityHeaders.test.ts fails CI if the copies drift.
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob: 'sha256-Z2/iFzh9VMlVkEOar1f/oSHWwQk3ve1qk/C2WdsC4Xk=' 'sha256-INNyz0gyy1CUN2rbJQcJKgXQ+wEgS09dAIE6ptYFNHU='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

// Dev only: the HMR websocket is ws:// (a different origin from http://), so
// 'self' does not cover it. Production never sees this variant.
const CSP_DEV = CSP.replace(
  "connect-src 'self';",
  "connect-src 'self' ws://127.0.0.1:5173 ws://localhost:5173;"
);

const SECURITY_HEADERS = { ...COOP_COEP, 'Content-Security-Policy': CSP };
const SECURITY_HEADERS_DEV = { ...COOP_COEP, 'Content-Security-Policy': CSP_DEV };

export default defineConfig({
  plugins: [react(), offlineShell()],
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    headers: SECURITY_HEADERS_DEV,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true } }
  },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: true, headers: SECURITY_HEADERS },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          muxer: ['mp4-muxer']
        }
      }
    }
  }
});
