import { createHash } from 'node:crypto';

export type AllowedDocumentMime = 'application/pdf' | 'image/png' | 'image/jpeg';

const ascii = (buf: Uint8Array, start: number, end: number): string => String.fromCharCode(...buf.subarray(start, end));

/** Pure magic-byte check for booking permission letters: PDF, PNG, JPEG only. */
export function sniffDocumentMime(buf: Uint8Array): AllowedDocumentMime | null {
  if (buf.length < 8) return null;
  if (ascii(buf, 0, 5) === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && ascii(buf, 1, 4) === 'PNG' && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return 'image/png';
  }
  return null;
}

export function sha256HexBuffer(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}
