// Tiny PNG encoder (RGBA8, no filtering) for the tools that draw or capture pictures. The decoder is the
// engine's (src/engine/png.ts); `pngChunk` lets tests build PNGs of other kinds for it.
import { crc32, deflateSync } from 'node:zlib';

/** One chunk: length, type, data and its CRC. */
export function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function encodePng({ width, height, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6], 8); // 8 bits a channel, RGBA
  const line = width * 4;
  const raw = Buffer.alloc((line + 1) * height); // each row begins with its filter: 0, none
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * line, (y + 1) * line), y * (line + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', new Uint8Array(0))]);
}
