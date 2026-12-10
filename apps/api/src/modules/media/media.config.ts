import { ApiException } from '../../common/errors';

const MB = 1024 * 1024;

export type UploadPurpose = 'venue' | 'site-asset';
export type MediaClass = 'image' | 'video' | 'model';

export interface UploadRule {
  mime: string;
  /** Extension of the temporary (quarantine) object. */
  ext: string;
  /** Extensions a browser may legitimately send for this mime. */
  fileExts: readonly string[];
  cls: MediaClass;
}

/**
 * The allow-list from the brief: JPG, PNG, WebP, MP4, WebM, GLB. Nothing else. SVG and HTML are
 * absent on purpose (they can carry script) and AVIF is not on the brief's list.
 */
export const UPLOAD_RULES: readonly UploadRule[] = [
  { mime: 'image/jpeg', ext: 'jpg', fileExts: ['jpg', 'jpeg'], cls: 'image' },
  { mime: 'image/png', ext: 'png', fileExts: ['png'], cls: 'image' },
  { mime: 'image/webp', ext: 'webp', fileExts: ['webp'], cls: 'image' },
  { mime: 'video/mp4', ext: 'mp4', fileExts: ['mp4'], cls: 'video' },
  { mime: 'video/webm', ext: 'webm', fileExts: ['webm'], cls: 'video' },
  { mime: 'model/gltf-binary', ext: 'glb', fileExts: ['glb'], cls: 'model' },
];

export const PURPOSE_CLASSES: Record<UploadPurpose, readonly MediaClass[]> = {
  venue: ['image', 'model'],
  'site-asset': ['image', 'video'],
};

/** Hard ceiling per class. A site-art slot's own (usually smaller) limit is applied when it is assigned. */
export const MAX_UPLOAD_BYTES: Record<MediaClass, number> = { image: 15 * MB, video: 15 * MB, model: 15 * MB };

/** Pixel and edge limits for the re-encoded WebP. */
export const IMAGE_MAX_EDGE = 4096;
export const IMAGE_MAX_INPUT_PIXELS = 80_000_000;

export const MAX_PHOTOS_PER_VENUE = 40;
export const PRESIGNS_PER_HOUR = 60;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const EXTS = 'jpg|png|webp|mp4|webm|glb';

export const quarantineKey = (purpose: UploadPurpose, userId: string, id: string, ext: string) => `quarantine/${purpose}/${userId}/${id}.${ext}`;
export const QUARANTINE_PATTERN = new RegExp(`^quarantine/(venue|site-asset)/(${UUID})/(${UUID})\\.(${EXTS})$`);
export const VENUE_PUBLIC_PATTERN = new RegExp(`^venues/(${UUID})\\.(webp|glb)$`);
export const SITE_ASSET_PUBLIC_PATTERN = new RegExp(`^site-assets/(${UUID})\\.(webp|mp4|webm)$`);

export const publicKeyFor = (purpose: UploadPurpose, id: string, ext: string) => `${purpose === 'venue' ? 'venues' : 'site-assets'}/${id}.${ext}`;

export const ruleForMime = (mime: string): UploadRule | undefined => UPLOAD_RULES.find((r) => r.mime === mime.trim().toLowerCase());
export const ruleForExt = (ext: string): UploadRule | undefined => UPLOAD_RULES.find((r) => r.ext === ext);

const reject = (message: string, path = 'body.mime'): never => {
  throw new ApiException('VALIDATION_FAILED', message, [{ path, message }]);
};

/** Checks a presign request: allowed type for the purpose, matching file extension, size within the class limit. */
export const checkUploadRequest = (input: { purpose: UploadPurpose; mime: string; fileName: string; sizeBytes: number }): UploadRule => {
  const rule = ruleForMime(input.mime);
  if (!rule) return reject('That file type is not allowed. Use JPG, PNG, WebP, MP4, WebM or GLB.');
  if (!PURPOSE_CLASSES[input.purpose].includes(rule.cls)) return reject(`A ${rule.cls} file cannot be used here.`);
  const ext = input.fileName.includes('.') ? input.fileName.slice(input.fileName.lastIndexOf('.') + 1).toLowerCase() : '';
  if (!rule.fileExts.includes(ext)) return reject('The file name does not match its type.', 'body.fileName');
  if (input.sizeBytes > MAX_UPLOAD_BYTES[rule.cls]) return reject(`That file is too large (limit ${MAX_UPLOAD_BYTES[rule.cls] / MB} MB).`, 'body.sizeBytes');
  return rule;
};
