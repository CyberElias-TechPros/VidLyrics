/**
 * Phase 5 — the 3D model layer: GLB/GLTF models rendered through a lazily
 * loaded three.js + GLTFLoader chunk, composited onto the 2D context the same
 * way the particle WebGL layer does (`drawImage` of an offscreen WebGL canvas).
 *
 * Why a separate layer from `webglLayer.ts`:
 *   - Particles use an orthographic camera and a single `Points` object;
 *     models need a perspective camera, lighting, and per-model Object3D
 *     transforms. Sharing one renderer would force one camera/scene for both.
 *   - Each layer owns its own WebGLRenderer/context (browsers allow up to 16),
 *     and the 2D context composites both in paint order. Keeping them separate
 *     keeps each layer's state small and the fallback paths independent.
 *
 * The load-bearing architectural rule is identical to the particle layer:
 * both the live preview and the offline exporter call the SAME `renderFrame`,
 * which calls `drawWebglModels` (falling back to `paintModels2D`). Rendering is
 * a pure function of (placement, model, timeUs): the model is parsed ONCE and
 * cached, so the same timeUs yields the same pixels in preview and export.
 *
 * This is the bridge that consumes the `.glb` assets produced by the
 * wrong-nebula 3D pipeline (Forma/Sculta → Hullyeah → BoneDry → Jolteon):
 * every one of those engines exports GLB, and this layer renders them.
 */

import type { ModelAsset, ModelPlacement } from '../types';

type ThreeRoot = typeof import('three');
type WebGLRendererInstance = import('three').WebGLRenderer;
type SceneInstance = import('three').Scene;
type PerspectiveCameraInstance = import('three').PerspectiveCamera;
type Object3DInstance = import('three').Object3D;
type AmbientLightInstance = import('three').AmbientLight;
type DirectionalLightInstance = import('three').DirectionalLight;
type GLTF = import('three/examples/jsm/loaders/GLTFLoader.js').GLTF;
type GLTFLoaderInstance = import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;

let three: ThreeRoot | null = null;
let loader: GLTFLoaderInstance | null = null;
let renderer: WebGLRendererInstance | null = null;
let scene3: SceneInstance | null = null;
let camera: PerspectiveCameraInstance | null = null;
let ambient: AmbientLightInstance | null = null;
let keyLight: DirectionalLightInstance | null = null;
let loadPromise: Promise<boolean> | null = null;
let failed = false;
let canvasWidth = 0;
let canvasHeight = 0;

/** Compiled model cache: assetId → Object3D (already normalized to a unit box). */
const compiled = new Map<string, Object3DInstance>();
/** In-flight parse promises, so concurrent draws share one parse per asset. */
const inflight = new Map<string, Promise<Object3DInstance | null>>();
/** Failure marker so a bad buffer never re-parses on every frame. */
const failedAssets = new Set<string>();

/** World units per composition width. Models are normalized to this box. */
const WORLD_WIDTH = 1;

/** True when the GPU model layer is ready to draw (otherwise painters use 2D). */
export function modelLayerReady(): boolean {
  return !failed && renderer !== null && three !== null;
}

/**
 * Idempotent warm-up: kick it from any paint; export awaits it before the
 * first frame. Resolves false when webgl2/three/GLTFLoader are unavailable —
 * the Canvas2D placeholder keeps rendering, which is the capability fallback.
 */
export function loadModelLayer(): Promise<boolean> {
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
      const GLTFLoaderModule = await import('three/examples/jsm/loaders/GLTFLoader.js');
      three = THREE;
      loader = new GLTFLoaderModule.GLTFLoader();
      renderer = new THREE.WebGLRenderer({ canvas: canvas as unknown as HTMLCanvasElement, context: gl, alpha: true });
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(1);
      // Hardening: a lost context drops this layer permanently to the 2D
      // placeholder instead of freezing the last GPU frame on screen.
      renderer.domElement.addEventListener(
        'webglcontextlost',
        (event) => {
          event.preventDefault();
          failed = true;
          renderer = null;
          three = null;
          loader = null;
        },
        { once: true }
      );
      scene3 = new THREE.Scene();
      // Fixed, deterministic lighting — no animation, no time dependence.
      ambient = new THREE.AmbientLight(0xffffff, 0.65);
      scene3.add(ambient);
      keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
      keyLight.position.set(0.6, 0.9, 1.2);
      scene3.add(keyLight);
      // Perspective camera framing the composition; distance recomputed on resize.
      camera = new THREE.PerspectiveCamera(45, 1, 0.05, 100);
      camera.position.set(0, 0, 2);
      camera.lookAt(0, 0, 0);
      return true;
    } catch {
      // Missing chunk, blocked CDN-less offline, no GPU driver — 2D fallback.
      failed = true;
      three = null;
      loader = null;
      renderer = null;
      return false;
    }
  })();
  return loadPromise;
}

/**
 * Compile a GLB/GLTF buffer into a normalized Object3D (largest dimension = 1
 * world unit, centered at origin, base on the XZ plane). Cached by asset id so
 * the parse happens once per asset across all scenes and frames.
 * Returns null when the buffer is missing or unparseable (2D fallback).
 */
export function compileModelAsset(assetId: string, asset: ModelAsset): Promise<Object3DInstance | null> {
  if (failedAssets.has(assetId)) return Promise.resolve(null);
  const cached = compiled.get(assetId);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(assetId);
  if (existing) return existing;

  const promise = (async () => {
    if (!loader || !three) {
      const ok = await loadModelLayer();
      if (!ok) return null;
    }
    if (!loader || !three) return null;
    try {
      const gltf: GLTF = await new Promise<GLTF>((resolve, reject) => {
        // GLTFLoader.parse takes (data, path, onLoad, onError). The buffer is
        // self-contained (no external resource fetches), so an empty path is
        // correct for GLB bytes held in IndexedDB.
        loader!.parse(asset.buffer, '', resolve, reject);
      });
      const root = gltf.scene;
      // Normalize to a unit box: compute bounding box, center it, scale so the
      // largest dimension is 1 world unit. Deterministic for any source size.
      const box = new three.Box3().setFromObject(root);
      const size = new three.Vector3();
      const center = new three.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const scale = 1 / maxDim;
      root.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
      root.scale.setScalar(scale);
      // Y-up → sit on the XZ plane with Y as up (matches the composition).
      root.rotation.x = -Math.PI / 2;
      // Enable per-material transparency for opacity blending.
      root.traverse((child) => {
        const mesh = child as { isMesh?: boolean; material?: { transparent?: boolean; needsUpdate?: boolean } };
        if (mesh.isMesh && mesh.material) {
          mesh.material.transparent = true;
          mesh.material.needsUpdate = true;
        }
      });
      compiled.set(assetId, root);
      return root;
    } catch {
      failedAssets.add(assetId);
      return null;
    } finally {
      inflight.delete(assetId);
    }
  })();
  inflight.set(assetId, promise);
  return promise;
}

/** Whether a model asset has a compiled (cached) Object3D in the model layer. */
export function modelLayerCompiled(assetId: string): boolean {
  return compiled.has(assetId) || failedAssets.has(assetId);
}

/** Drop a compiled model from the cache (asset removed from the project). */
export function evictModelAsset(assetId: string): void {
  const root = compiled.get(assetId);
  if (root) {
    scene3?.remove(root);
    root.traverse((child) => {
      const mesh = child as { isMesh?: boolean; geometry?: { dispose?: () => void }; material?: unknown };
      if (mesh.isMesh) {
        mesh.geometry?.dispose?.();
        const mats = mesh.material;
        if (Array.isArray(mats)) mats.forEach((m) => (m as { dispose?: () => void })?.dispose?.());
        else (mats as { dispose?: () => void } | undefined)?.dispose?.();
      }
    });
  }
  compiled.delete(assetId);
  failedAssets.delete(assetId);
}

interface ModelDrawInput {
  width: number;
  height: number;
  placements: ModelPlacement[];
  models: Map<string, ModelAsset>;
  timeUs: number;
}

/**
 * Render all model placements into the WebGL layer canvas and composite onto
 * `ctx`. Returns false when the GPU path is not ready (caller draws 2D).
 *
 * Rendering is a pure function of (placement, model, timeUs): placements are
 * sorted by zIndex, each model's Object3D is positioned/scaled/rotated per
 * frame, and the whole scene renders once. Same timeUs → same pixels in preview
 * and export, by construction.
 */
export function drawWebglModels(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  input: ModelDrawInput
): boolean {
  if (!modelLayerReady() || !renderer || !three || !scene3 || !camera) return false;
  const { width, height, placements, models, timeUs } = input;
  try {
    if (canvasWidth !== width || canvasHeight !== height) {
      renderer.setSize(width, height, false);
      // Frame the composition: visible world width at z=0 equals WORLD_WIDTH.
      const aspect = width / Math.max(1, height);
      camera.aspect = aspect;
      // d = (WORLD_WIDTH / 2) / tan(fov/2)
      const distance = (WORLD_WIDTH / 2) / Math.tan((camera.fov * Math.PI) / 360);
      camera.position.set(0, 0, distance);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      canvasWidth = width;
      canvasHeight = height;
    }
    // Sort by zIndex so lower-index models render behind higher ones.
    const sorted = [...placements].sort((a, b) => a.zIndex - b.zIndex);
    const worldHeight = height / Math.max(1, width) * WORLD_WIDTH;
    for (const placement of sorted) {
      const asset = models.get(placement.assetId);
      if (!asset) continue;
      let root = compiled.get(placement.assetId);
      if (!root) continue; // compilation is async; 2D fallback covers the first frames
      // Remove from scene if it was already added (re-placement on the same asset).
      if (root.parent) scene3.remove(root);
      // Position: center on placement (x, y), y-up world, z in front of camera.
      root.position.set(
        (placement.x - 0.5) * WORLD_WIDTH,
        (0.5 - placement.y) * worldHeight,
        0
      );
      // Scale to placement width (model is unit-normalized, so width = placement.width).
      const scale = placement.width * WORLD_WIDTH;
      root.scale.setScalar(scale);
      // Yaw rotation + deterministic orbit (degrees per ~10s of project time).
      const orbit = placement.motion === 'orbit' ? (timeUs / 10_000_000) * 360 : 0;
      root.rotation.set(-Math.PI / 2, ((placement.rotation + orbit) * Math.PI) / 180, 0);
      // Opacity across all materials.
      root.traverse((child) => {
        const mesh = child as { isMesh?: boolean; material?: { opacity?: number } };
        if (mesh.isMesh && mesh.material) mesh.material.opacity = placement.opacity;
      });
      scene3.add(root);
    }
    renderer.render(scene3, camera);
    const layer = renderer.domElement as unknown as CanvasImageSource;
    ctx.drawImage(layer, 0, 0, width, height);
    return true;
  } catch {
    // Context loss or driver hiccup: drop to the 2D placeholder permanently.
    failed = true;
    return false;
  }
}

/**
 * Canvas2D placeholder for a model placement. Deterministic: a rounded frame
 * sized to the placement width and model aspect, rotated by placement.rotation,
 * with the placement opacity. Used when WebGL2/three/GLTFLoader are unavailable
 * so the composition still has a visible stand-in at the right position.
 */
export function paintModels2D(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  placements: ModelPlacement[],
  models: Map<string, ModelAsset>
): void {
  const sorted = [...placements].sort((a, b) => a.zIndex - b.zIndex);
  for (const placement of sorted) {
    const asset = models.get(placement.assetId);
    const aspect = asset && asset.width > 0 ? asset.height / asset.width : 1;
    const boxW = placement.width * width;
    const boxH = boxW * aspect;
    const cx = placement.x * width;
    const cy = placement.y * height;
    ctx.save();
    ctx.globalAlpha = placement.opacity;
    ctx.translate(cx, cy);
    ctx.rotate((placement.rotation * Math.PI) / 180);
    ctx.strokeStyle = 'rgba(120,150,180,0.8)';
    ctx.lineWidth = Math.max(1, width / 900);
    ctx.setLineDash([Math.max(2, width / 360), Math.max(2, width / 360)]);
    ctx.strokeRect(-boxW / 2, -boxH / 2, boxW, boxH);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(120,150,180,0.12)';
    ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH);
    ctx.restore();
  }
}
