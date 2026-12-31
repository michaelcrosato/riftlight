/** One PNG chunk: length, type, data and its CRC. */
export function pngChunk(type: string, data: Uint8Array): Buffer;

/** An RGBA8 picture as a PNG file's bytes. */
export function encodePng(image: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }): Buffer;
