// What three writes for the engine's materials, in Node: its own WebGPU renderer on a device that does nothing
// but keep the shaders it is given. (The e2e suites `world` and `filters-webgpu` give every room's and every
// look's to a real compiler.)
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { BoxGeometry, DirectionalLight, Mesh, type Object3D, PerspectiveCamera, RenderTarget, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import { uniform } from 'three/tsl';
import { sunShadow } from './sunShadow';
import { toonMaterial } from './toon';

/** Takes any call, and gives the like. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a whole GPUDevice, as far as anything asks of it
const anything = (made: Record<string, any> = {}): any =>
  new Proxy(made, { get: (o, k) => (k in o ? o[k as string] : k === 'then' || typeof k === 'symbol' ? undefined : (o[k] = () => anything())) });

beforeAll(() => {
  // what three takes from a page
  const flags = new Proxy({}, { get: () => 1 });
  vi.stubGlobal('self', Object.assign(Object.create(globalThis) as object, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} }));
  vi.stubGlobal('navigator', { gpu: { getPreferredCanvasFormat: () => 'bgra8unorm' } });
  for (const name of ['GPUBufferUsage', 'GPUTextureUsage', 'GPUMapMode']) vi.stubGlobal(name, flags);
  vi.stubGlobal('GPURenderBundleEncoder', class {});
});
afterAll(() => vi.unstubAllGlobals());

/** The WGSL of every shader three makes to draw `objects` under a sun whose shadow is `shadow`. */
async function written(objects: Object3D[], shadow: (sun: DirectionalLight) => object): Promise<string[]> {
  const codes: string[] = [];
  const device = anything({
    features: new Set(['core-features-and-limits']),
    limits: new Proxy({}, { get: () => 65536 }),
    lost: new Promise(() => {}),
    popErrorScope: () => Promise.resolve(null),
    queue: anything(),
    createShaderModule: ({ code }: { code: string }) => (codes.push(code), anything()),
    createBuffer: ({ size }: { size: number }) => anything({ size, getMappedRange: () => new ArrayBuffer(size) }),
    createTexture: ({ size: { width, height } }: { size: { width: number; height: number } }) => anything({ width, height }),
  });
  const canvas = Object.assign(new EventTarget(), { width: 64, height: 64, style: {}, getContext: () => anything() });
  const renderer = new WebGPURenderer({ device, canvas } as never);
  await renderer.init();
  renderer.shadowMap.enabled = true;
  const scene = new Scene();
  const sun = new DirectionalLight();
  sun.castShadow = true;
  Object.assign(sun.shadow, shadow(sun));
  scene.add(sun, sun.target, ...objects);
  const camera = new PerspectiveCamera();
  camera.position.z = 5;
  renderer.setRenderTarget(new RenderTarget(16, 16));
  renderer.render(scene, camera);
  return codes;
}

it('the sun’s shadow is compared at the one level its map has: in a branch WGSL allows no other', async () => {
  const box = new Mesh(new BoxGeometry(), toonMaterial(0xb13e53));
  box.castShadow = box.receiveShadow = true;
  const codes = await written([box], (sun) => sunShadow({ direction: new Vector3(0, 1, 0), right: new Vector3(1, 0, 0), up: new Vector3(0, 0, 1), mapSize: sun.shadow.mapSize, texelDepth: uniform(0.01) as never }));
  const reads = codes.flatMap((code) => code.match(/textureSampleCompare\w*/g) ?? []);
  expect(reads).toEqual(Array(5).fill('textureSampleCompareLevel'));
});
