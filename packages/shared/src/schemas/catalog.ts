/** Phase 1: auth, users, venues, media, site assets. */
import { z } from 'zod';
import { MEDIA_KINDS, USER_ROLES, VENUE_TYPES } from '../enums';
import { SLOT_IDS, type SlotId } from '../slots';
import { Email, Id, Instant, PageQuery, Paise, WallClock } from './common';

export const SlotIdSchema = z.enum(SLOT_IDS as [SlotId, ...SlotId[]]);
export const SlotParams = z.strictObject({ slot: SlotIdSchema });

export const SiteAssetEntry = z.object({ url: z.url(), mime: z.string(), width: z.int().nullable(), height: z.int().nullable() });
/** Only filled slots are present. URLs are versioned so a replaced file shows at once. */
export const SiteAssetManifest = z.object({ assets: z.partialRecord(SlotIdSchema, SiteAssetEntry) });
export type SiteAssetManifest = z.infer<typeof SiteAssetManifest>;

export const MediaPresignBody = z.strictObject({
  purpose: z.enum(['venue', 'site-asset']),
  fileName: z.string().min(1).max(200),
  mime: z.string().max(100),
  sizeBytes: z.int().positive().max(15 * 1024 * 1024),
});
export const PresignResponse = z.object({ uploadUrl: z.url(), fields: z.record(z.string(), z.string()), storageKey: z.string(), expiresAt: Instant });
export const MediaFinalizeBody = z.strictObject({ storageKey: z.string().min(1).max(500) });
export const MediaFinalizeResponse = z.object({ storageKey: z.string(), mime: z.string(), sizeBytes: z.int(), width: z.int().nullable(), height: z.int().nullable() });
export const SiteAssetPutBody = z.strictObject({ storageKey: z.string().min(1).max(500) });

export const VenueMediaSchema = z.object({ id: Id, kind: z.enum(MEDIA_KINDS), url: z.url(), alt: z.string(), sortOrder: z.int(), isCover: z.boolean() });
export const VenueMediaCreateBody = z.strictObject({
  storageKey: z.string().min(1).max(500),
  kind: z.enum(MEDIA_KINDS),
  alt: z.string().max(300),
  sortOrder: z.int().min(0).default(0),
  isCover: z.boolean().default(false),
});
export const VenueMediaUpdateBody = z.strictObject({ mediaId: Id, alt: z.string().max(300).optional(), sortOrder: z.int().min(0).optional(), isCover: z.boolean().optional() });
export const VenueMediaDeleteQuery = z.strictObject({ mediaId: Id });

export const FloorZone = z.strictObject({ name: z.string().min(1), capacity: z.int().nonnegative(), path: z.string().optional() });

const venueFields = {
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(80),
  name: z.string().min(1).max(160),
  type: z.enum(VENUE_TYPES),
  capacity: z.int().nonnegative(),
  description: z.string().max(4000).nullable(),
  amenities: z.array(z.string().max(80)).max(50),
  rules: z.string().max(4000).nullable(),
  floorPlan: z.array(FloorZone).nullable(),
  ownerDepartmentId: Id.nullable(),
  owningInstitutions: z.array(z.string().max(160)),
  basePricePaise: Paise,
  depositPaise: Paise,
  depositBeforeApproval: z.boolean(),
  openTime: WallClock,
  closeTime: WallClock,
  bufferMinutes: z.int().min(0).max(720),
  minMinutes: z.int().positive(),
  maxMinutes: z.int().positive(),
  advanceDays: z.int().nonnegative(),
  isActive: z.boolean(),
};
export const VenueSummary = z.object({
  id: Id, slug: z.string(), name: z.string(), type: z.enum(VENUE_TYPES), capacity: z.int(),
  coverUrl: z.url().nullable(), coverAlt: z.string().nullable(), amenities: z.array(z.string()), basePricePaise: Paise,
});
export type VenueSummary = z.infer<typeof VenueSummary>;
export const VenueDetail = z.object({ id: Id, ...venueFields, media: z.array(VenueMediaSchema) });
export type VenueDetail = z.infer<typeof VenueDetail>;
export const VenueListQuery = PageQuery.extend({
  type: z.enum(VENUE_TYPES).optional(),
  minCapacity: z.coerce.number().int().nonnegative().optional(),
  q: z.string().max(100).optional(),
});
export const SlugParams = z.strictObject({ slug: z.string().max(80) });
export const VenueCreateBody = z.strictObject(venueFields);
export const VenueUpdateBody = VenueCreateBody.partial();

export const UserSchema = z.object({
  id: Id, email: Email, name: z.string(), role: z.enum(USER_ROLES), departmentId: Id.nullable(),
  usn: z.string().nullable(), isActive: z.boolean(),
});
export type User = z.infer<typeof UserSchema>;
export const UserListQuery = PageQuery.extend({ role: z.enum(USER_ROLES).optional(), q: z.string().max(100).optional() });
export const UserUpdateBody = z.strictObject({ role: z.enum(USER_ROLES).optional(), departmentId: Id.nullable().optional(), isActive: z.boolean().optional() });

export const OAuthStartQuery = z.strictObject({ returnTo: z.string().startsWith('/').max(300).optional() });
export const OAuthCallbackQuery = z.looseObject({ code: z.string(), state: z.string() });
export const TwoFactorSetupResponse = z.object({ otpauthUrl: z.string() });
export const TwoFactorVerifyBody = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
