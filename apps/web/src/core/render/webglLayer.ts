/**
 * Phase 4 — the LayerRenderer seam: a seeded WebGL particle world rendered
 * through a lazily-loaded three.js chunk. `loadWebglLayer()` dynamically
 * imports three so the app-only bundle never pays for it; until the module
 * (and a webgl2 context) are available — or forever, on hardware without
 * webgl2 — painters fall back to the identical Canvas2D world in
 * `particles.ts`. Both backends consume `particleWorld()` positions, so
 * preview and export agree by construction.
 */

import {
  particleCount,
  particleRand,
  particleSize,
  particleWorld,
  type ParticleFrameInput,
  type ParticleWorldSpec
} from './particles';

type ThreeRoot = typeof import('three');
type WebGLRendererInstance = import('three').WebGLRenderer;
type SceneInstance = import('three').Scene;
type PointsInstance = import('three').Points;
type BufferGeometryInstance = import('three').BufferGeometry;
type OrthographicCameraInstance = import('three').OrthographicCamera;
type ShaderMaterialInstance = import('three').ShaderMaterial;

let three: ThreeRoot | null = null;
let renderer: WebGLRendererInstance | null = null;
let scene3: SceneInstance | null = null;
let points: PointsInstance | null = null;
let geometry: BufferGeometryInstance | null = null;
let material: ShaderMaterialInstance | null = null;
let camera: OrthographicCameraInstance | null = null;
let loadPromise: Promise<boolean> | null = null;
let failed = false;
let canvasWidth = 0;
let canvasHeight = 0;

/** True when the GPU path is ready to draw (otherwise painters use 2D). */
export function webglLayerReady(): boolean {
  return !failed && renderer !== null && three !== null;
}

/**
 * Idempotent warm-up: kick it from any paint; export awaits it before the
 * first frame. Resolves false when webgl2/three are unavailable — the
 * Canvas2D world keeps rendering, which is the capability fallback.
 */
export function loadWebglLayer(): Promise<boolean> {
  if (failed) return Promise.resolve(false);
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const canvases = typeof OffscreenCanvas !== 'undefined' ? OffscreenCanvas : typeof document !== 'undefined' ? HTMLCanvasElement : null;
      if (!canvases) {
        failed = true;
        return false;
      }
      const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(2, 2) : document.createElement('canvas');
      const gl = (canvas as OffscreenCanvas).getContext('webgl2', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: true,
        // Needed so drawImage can read the frame in the same task.
        preserveDrawingBuffer: true
      }) as WebGL2RenderingContext | null;
      if (!gl) {
        failed = true;
        return false;
      }
      const THREE = await import('three');
      three = THREE;
      renderer = new THREE.WebGLRenderer({ canvas: canvas as unknown as HTMLCanvasElement, context: gl, alpha: true });
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(1);
      scene3 = new THREE.Scene();
      camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
      camera.position.z = 2;
      geometry = new THREE.BufferGeometry();
      material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `
          attribute float aSize;
          attribute float aAlpha;
          attribute vec3 aColor;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vColor = aColor;
            vAlpha = aAlpha;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize;
          }
        `,
        fragmentShader: `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            gl_FragColor = vec4(vColor, vAlpha);
          }
        `
      });
      points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      scene3.add(points);
      return true;
    } catch {
      // Missing chunk, blocked CDN-less offline, no GPU driver — 2D fallback.
      failed = true;
      three = null;
      renderer = null;
      return false;
    }
  })();
  return loadPromise;
}

/**
 * Draw the world into the layer canvas and composite it onto `ctx`.
 * Returns false when the GPU path is not ready (caller draws 2D instead).
 * Positions, sizes, colours and alphas come from the same pure functions
 * the Canvas2D painter uses — parity by construction.
 */
export function drawWebglParticles(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  spec: ParticleWorldSpec,
  input: ParticleFrameInput,
  palette: string[]
): boolean {
  if (!webglLayerReady() || !renderer || !three || !scene3 || !points || !geometry || !camera || !material) return false;
  try {
    if (canvasWidth !== width || canvasHeight !== height) {
      renderer.setSize(width, height, false);
      canvasWidth = width;
      canvasHeight = height;
    }
    const count = particleCount(width, height, 'webgl');
    const world = particleWorld(spec, input, count);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const color = new three.Color();
    const paletteLen = Math.max(1, palette.length);

    for (let i = 0; i < count; i += 1) {
      const nx = world[i * 3] ?? 0;
      const ny = world[i * 3 + 1] ?? 0;
      const nz = world[i * 3 + 2] ?? 0;
      const scale = 1 + nz * 0.18;
      // Same pixel mapping as particlePixel(), expressed in clip space.
      positions[i * 3] = nx * 0.92 * scale;
      positions[i * 3 + 1] = -ny * 0.92 * scale;
      positions[i * 3 + 2] = 0;
      color.set(palette[i % paletteLen] ?? '#ffffff');
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      const depthScale = 1 + nz * 0.3;
      sizes[i] = Math.max(1, particleSize(spec.seed, i) * (width / 900) * (1 + input.energy * 0.5) * depthScale);
      alphas[i] = Math.min(1, 0.35 + 0.55 * particleRand(spec.seed, i, 3) + input.energy * 0.1);
    }

    geometry.setAttribute('position', new three.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new three.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new three.BufferAttribute(sizes, 1));
    geometry.setAttribute('aAlpha', new three.BufferAttribute(alphas, 1));
    geometry.setDrawRange(0, count);
    geometry.computeBoundingSphere = () => undefined; // fully dynamic; skip culling work

    renderer.render(scene3, camera);
    const layer = renderer.domElement as unknown as CanvasImageSource;
    ctx.drawImage(layer, 0, 0, width, height);
    return true;
  } catch {
    // Context loss or driver hiccup: drop to the Canvas2D world permanently.
    failed = true;
    return false;
  }
}
