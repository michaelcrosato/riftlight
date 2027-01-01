/**
 * webgpu-webgl.js — a game made for WebGPU, on a device that has not the whole
 * of it: most TVs, an older phone, a browser that leaves the graphics chip out.
 *
 * Nine in ten of these games draw with three.js, which has a WebGL half of its
 * own and turns to it by itself; but they refuse it, and stop with a message.
 * So the companion brings that half where the game sets it aside (most write
 * renderer._getFallback = null), and what the game then asks of WebGPU is
 * answered here, with no game changed:
 *
 *   an adapter, a device   there are, and they do nothing: three.js draws. What
 *                          games ask of them is whether they are there, whether
 *                          the device is lost, and when its queue is done.
 *   isWebGPUBackend        true, and isWebGLBackend false, but to three.js itself
 *                          while it draws a scene or writes a shader: it asks
 *                          the same, to know which of the two it is on.
 *
 * The companion fetches this in the frame of such a game (assets/js/webgpu.js
 * webGlName), and only where the browser has not the whole of WebGPU.
 */
/** three.js's WebGPUCoordinateSystem. */
const WEBGPU_COORDINATES = 2001;

const nothing = () => {};
const features = new Set();
const info = { vendor: '', architecture: '', device: '', description: '', isFallbackAdapter: false };
/** The least any WebGPU has, by its specification. */
const limits = {
  maxTextureDimension1D: 8192,
  maxTextureDimension2D: 8192,
  maxTextureDimension3D: 2048,
  maxTextureArrayLayers: 256,
  maxBindGroups: 4,
  maxBindingsPerBindGroup: 1000,
  maxSampledTexturesPerShaderStage: 16,
  maxSamplersPerShaderStage: 16,
  maxStorageBuffersPerShaderStage: 8,
  maxStorageTexturesPerShaderStage: 4,
  maxUniformBuffersPerShaderStage: 12,
  maxUniformBufferBindingSize: 65536,
  maxStorageBufferBindingSize: 134217728,
  maxVertexBuffers: 8,
  maxBufferSize: 268435456,
  maxVertexAttributes: 16,
  maxVertexBufferArrayStride: 2048,
  maxColorAttachments: 8,
  maxComputeInvocationsPerWorkgroup: 256,
  maxComputeWorkgroupSizeX: 256,
  maxComputeWorkgroupSizeY: 256,
  maxComputeWorkgroupSizeZ: 64,
  maxComputeWorkgroupsPerDimension: 65535,
};

export const device = {
  label: '',
  features,
  limits,
  adapterInfo: info,
  lost: new Promise(nothing),
  onuncapturederror: null,
  queue: { label: '', submit: nothing, writeBuffer: nothing, writeTexture: nothing, onSubmittedWorkDone: async () => {} },
  addEventListener: nothing,
  removeEventListener: nothing,
  pushErrorScope: nothing,
  popErrorScope: async () => null,
  destroy: nothing,
};

export const adapter = {
  features,
  limits,
  info,
  isFallbackAdapter: false,
  requestAdapterInfo: async () => info,
  requestDevice: async () => device,
};

/**
 * Whether the frame is on a TV (the hub names it with the picture there, assets/js/ui/tv.js), and not set to *Sharper*. three.js
 * smooths edges by drawing the scene at four samples a pixel and then taking them together, which such a chip has to carry
 * through its memory twice. There it goes without.
 */
const onTv = () => / hub-picture:(?!sharp )/.test(` ${globalThis.name ?? ''} `);

/**
 * three.js's WebGL half for `renderer`, which was made with `fallback` to turn to. A game that never let it have one either
 * hid that from three.js's own renderer, and another one made alike still has it; or put the renderer together by hand, and
 * the half comes from the three.js its page names.
 */
export async function webglHalf(renderer, fallback) {
  const { parameters } = renderer.backend;
  if (onTv()) for (const samples of ['samples', '_samples']) if (Object.hasOwn(renderer, samples)) renderer[samples] = 0;
  const own = typeof fallback === 'function' || !renderer.isWebGPURenderer ? fallback : new renderer.constructor({ ...parameters })._getFallback;
  if (own) return dressed(own(), renderer);
  const { WebGLBackend } = await import('three/webgpu');
  return dressed(new WebGLBackend(parameters), renderer);
}

/** That half as a game that asks for WebGPU finds it: WebGPU's, but to three.js itself as it draws a scene or writes a shader. */
export function dressed(backend, renderer) {
  let inside = 0;
  const within = (object, name) => {
    const run = object[name];
    if (typeof run !== 'function') return;
    object[name] = function (...args) {
      inside++;
      let later = false;
      try {
        const out = run.apply(this, args);
        later = typeof out?.then === 'function';
        return later ? out.finally(() => inside--) : out;
      } finally {
        if (!later) inside--;
      }
    };
  };
  // A game may ask in one breath whether the coordinates are WebGPU's too. Only that one answer is not the real one: three.js
  // itself points its cameras by them.
  const { coordinateSystem } = backend;
  let justAsked = false;
  Object.defineProperties(backend, {
    isWebGPUBackend: {
      configurable: true,
      get() {
        if (inside) return false;
        justAsked = true;
        queueMicrotask(() => (justAsked = false));
        return true;
      },
    },
    isWebGLBackend: { configurable: true, get: () => inside > 0 },
    coordinateSystem: {
      configurable: true,
      get() {
        const webgpus = justAsked && !inside;
        justAsked = false;
        return webgpus ? WEBGPU_COORDINATES : coordinateSystem;
      },
    },
    device: { configurable: true, writable: true, value: device },
  });
  within(renderer, '_renderScene');
  const { createNodeBuilder } = backend;
  backend.createNodeBuilder = function (...args) {
    const builder = createNodeBuilder.apply(this, args);
    within(builder, 'build');
    within(builder, 'buildAsync');
    return builder;
  };
  return backend;
}
