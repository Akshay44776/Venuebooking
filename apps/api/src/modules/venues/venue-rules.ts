import { ApiException } from '../../common/errors';

/**
 * Venue text is stored as plain text. Anything that looks like markup is removed on write, and the
 * web app renders it as escaped text, so no HTML can ever reach another visitor's browser.
 */
const stripDisallowedControl = (value: string): string =>
  [...value]
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c === 0x09 || c === 0x0a || c === 0x0d || (c >= 0x20 && c !== 0x7f);
    })
    .join('');

export const sanitizeText = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const noTags = value
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[a-z!][^>]*>?/gi, '')
    .replace(/[<>]/g, '');
  const cleaned = stripDisallowedControl(noTags).trim();
  return cleaned.length > 0 ? cleaned : null;
};

export const sanitizeLine = (value: string): string => (sanitizeText(value) ?? '').replace(/\s+/g, ' ');

/** Fields only an ADMIN may change: prices, deposit rules, ownership, public slug and visibility. */
export const ADMIN_ONLY_FIELDS = [
  'basePricePaise', 'depositPaise', 'depositBeforeApproval', 'ownerDepartmentId', 'owningInstitutions', 'slug', 'isActive',
] as const;

export const adminOnlyFieldsIn = (body: Record<string, unknown>): string[] =>
  ADMIN_ONLY_FIELDS.filter((field) => body[field] !== undefined);

export interface TimingFields {
  openTime: string;
  closeTime: string;
  minMinutes: number;
  maxMinutes: number;
}

const bad = (path: string, message: string): never => {
  throw new ApiException('VALIDATION_FAILED', 'Invalid venue', [{ path: `body.${path}`, message }]);
};

/** Cross-field rules that single-field Zod schemas cannot express. Run on the merged (existing + changes) values. */
export const assertVenueTiming = (v: TimingFields): void => {
  if (v.openTime >= v.closeTime) bad('closeTime', 'Closing time must be after opening time');
  if (v.minMinutes > v.maxMinutes) bad('maxMinutes', 'Maximum booking length must be at least the minimum');
};

export interface Zone {
  name: string;
  capacity: number;
  path?: string;
}

/** Zone names are trimmed and de-duplicated; a drawing path must look like SVG path data, nothing else. */
export const cleanFloorPlan = (zones: Zone[] | null | undefined): Zone[] | null => {
  if (!zones) return null;
  if (zones.length > 60) bad('floorPlan', 'At most 60 zones');
  const seen = new Set<string>();
  return zones.map((z) => {
    const name = sanitizeLine(z.name).slice(0, 80);
    if (!name) bad('floorPlan', 'Every zone needs a name');
    if (seen.has(name.toLowerCase())) bad('floorPlan', `Duplicate zone name: ${name}`);
    seen.add(name.toLowerCase());
    if (z.path !== undefined && (z.path.length > 4000 || !/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\-+\s]*$/.test(z.path))) {
      bad('floorPlan', 'Zone path must be SVG path data');
    }
    return z.path ? { name, capacity: z.capacity, path: z.path } : { name, capacity: z.capacity };
  });
};

export const cleanAmenities = (items: string[]): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const clean = sanitizeLine(item).slice(0, 80);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
};
