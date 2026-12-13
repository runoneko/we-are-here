// Pure-JS codecs (no native code, so they run in Edge Functions). Decoding and re-encoding is what removes EXIF/GPS/ICC/comments and any data appended after the image.
import { PNG } from 'npm:pngjs@7';
import jpeg from 'npm:jpeg-js@0.4';
import type { Codecs } from './handler.ts';
export const codecs: Codecs = {
  decodePng: (b) => { const p = PNG.sync.read(b as any); return { width: p.width, height: p.height, data: new Uint8Array(p.data) }; },
  decodeJpeg: (b) => { const d = jpeg.decode(b, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 64, maxResolutionInMP: 12 }); return { width: d.width, height: d.height, data: new Uint8Array(d.data) }; },
  encodePng: (i) => { const p = new PNG({ width: i.width, height: i.height }); p.data = Buffer.from(i.data) as any; return new Uint8Array(PNG.sync.write(p)); },
  encodeJpeg: (i, q) => new Uint8Array(jpeg.encode({ width: i.width, height: i.height, data: i.data }, q).data),
};
