import sharp from 'sharp';
import { IMAGE_MAX_EDGE, IMAGE_MAX_INPUT_PIXELS } from './media.config';

export interface ReencodedImage {
  data: Buffer;
  width: number;
  height: number;
}

/**
 * Every uploaded image is decoded and written again as a resized WebP. Because the output is a new
 * file, anything hidden in the original (EXIF/GPS, comments, trailing data, polyglot payloads) is
 * gone. sharp drops metadata unless asked to keep it; `.rotate()` first applies the EXIF
 * orientation so the picture still looks right without the tag. Decompression-bomb inputs are refused.
 */
export const reencodeImage = async (input: Buffer): Promise<ReencodedImage> => {
  const { data, info } = await sharp(input, { failOn: 'error', limitInputPixels: IMAGE_MAX_INPUT_PIXELS, animated: false })
    .rotate()
    .resize({ width: IMAGE_MAX_EDGE, height: IMAGE_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, effort: 4 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};

export const imageSize = async (input: Buffer): Promise<{ width: number | null; height: number | null }> => {
  const meta = await sharp(input, { limitInputPixels: IMAGE_MAX_INPUT_PIXELS }).metadata();
  return { width: meta.width ?? null, height: meta.height ?? null };
};
