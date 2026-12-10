/**
 * Magic-byte detection. The browser-supplied MIME type and file name are never trusted: the bytes
 * decide. Anything that is not one of the six allowed formats (SVG, HTML, scripts, archives...)
 * returns null and is rejected. Pure functions, no dependencies.
 */
export type SniffedMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/webm' | 'model/gltf-binary';

const ascii = (buf: Uint8Array, start: number, end: number): string => String.fromCharCode(...buf.subarray(start, end));

export const sniffMime = (buf: Uint8Array): SniffedMime | null => {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && ascii(buf, 1, 4) === 'PNG' && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(buf, 4, 8) === 'ftyp') return 'video/mp4';
  // EBML header (Matroska family). WebM is the one whose DocType says "webm"; plain .mkv is refused.
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3 && ascii(buf, 0, Math.min(buf.length, 64)).includes('webm')) return 'video/webm';
  if (ascii(buf, 0, 4) === 'glTF' && isGlb(buf)) return 'model/gltf-binary';
  return null;
};

/** GLB container: magic "glTF", version 2, and the declared total length equals the real length. */
export const isGlb = (buf: Uint8Array): boolean => {
  if (buf.length < 20 || ascii(buf, 0, 4) !== 'glTF') return false;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return view.getUint32(4, true) === 2 && view.getUint32(8, true) === buf.length;
};
