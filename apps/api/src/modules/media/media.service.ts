import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SLOTS, type SiteAssetManifest, type SlotId, isSlotId } from '@sjbit/shared';
import { AuditService } from '../../common/audit.service';
import { ApiException } from '../../common/errors';
import { Db, RedisService } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';
import { VenueAccessService } from '../venues/venue-access.service';
import { imageSize, reencodeImage } from './image.pipeline';
import {
  checkUploadRequest, MAX_PHOTOS_PER_VENUE, MAX_UPLOAD_BYTES, PRESIGNS_PER_HOUR, PURPOSE_CLASSES, publicKeyFor,
  QUARANTINE_PATTERN, quarantineKey, ruleForExt, SITE_ASSET_PUBLIC_PATTERN, type UploadPurpose, VENUE_PUBLIC_PATTERN,
} from './media.config';
import { MEDIA_STORAGE, type S3StorageService } from './s3.storage';
import { sniffMime } from './sniff';

type MediaKind = 'PHOTO' | 'PANORAMA' | 'MODEL';

interface MediaRow {
  id: string;
  kind: MediaKind;
  storage_key: string;
  alt: string;
  sort_order: number;
  is_cover: boolean;
}

const cleanAlt = (value: string): string =>
  [...value]
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return ch !== '<' && ch !== '>' && c > 0x1f && c !== 0x7f;
    })
    .join('')
    .trim();

const MB = 1024 * 1024;
const isAdmin = (u: Principal) => u.role === 'ADMIN' || u.role === 'SUPER_ADMIN';
const invalid = (message: string, path = 'body') => new ApiException('VALIDATION_FAILED', message, [{ path, message }]);

@Injectable()
export class MediaService {
  private readonly log = new Logger(MediaService.name);

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly access: VenueAccessService,
    @Inject(MEDIA_STORAGE) private readonly storage: S3StorageService,
  ) {}

  // ---------------------------------------------------------------- upload flow: presign -> quarantine -> finalize

  async presign(actor: Principal, body: { purpose: UploadPurpose; fileName: string; mime: string; sizeBytes: number }) {
    this.assertMayUpload(actor, body.purpose);
    const rule = checkUploadRequest(body);
    await this.throttle(`presign:${actor.id}`);
    const storageKey = quarantineKey(body.purpose, actor.id, randomUUID(), rule.ext);
    const signed = await this.storage.presignUpload({ bucket: 'private', key: storageKey, mime: rule.mime, maxBytes: MAX_UPLOAD_BYTES[rule.cls] });
    return { uploadUrl: signed.uploadUrl, fields: signed.fields, storageKey, expiresAt: signed.expiresAt };
  }

  /**
   * Validates what was really uploaded and only then copies it to the public bucket:
   * ownership of the key, size, magic bytes (not the declared type), image decode + re-encode to a
   * resized WebP with metadata stripped, GLB container check. The public key is new and random.
   */
  async finalize(actor: Principal, body: { storageKey: string }, ctx: RequestContext = {}) {
    const match = QUARANTINE_PATTERN.exec(body.storageKey);
    if (!match) throw invalid('That is not an upload key.', 'body.storageKey');
    const [, purposeRaw, ownerId, , ext] = match as unknown as [string, UploadPurpose, string, string, string];
    if (ownerId !== actor.id) throw new ApiException('FORBIDDEN', 'You can only finalize your own uploads.');
    this.assertMayUpload(actor, purposeRaw);
    const rule = ruleForExt(ext);
    if (!rule || !PURPOSE_CLASSES[purposeRaw].includes(rule.cls)) throw invalid('That file type is not allowed here.', 'body.storageKey');
    await this.throttle(`finalize:${actor.id}`);

    const head = await this.storage.head('private', body.storageKey);
    if (!head) throw new ApiException('NOT_FOUND', 'Upload not found. Upload the file first, then finalize.');
    if (head.size === 0 || head.size > MAX_UPLOAD_BYTES[rule.cls]) {
      await this.discard(body.storageKey);
      throw invalid(`That file is too large (limit ${MAX_UPLOAD_BYTES[rule.cls] / MB} MB).`, 'body.storageKey');
    }

    const bytes = await this.storage.read('private', body.storageKey, MAX_UPLOAD_BYTES[rule.cls]);
    if (sniffMime(bytes) !== rule.mime) {
      await this.discard(body.storageKey);
      throw invalid('The file contents do not match an allowed type.', 'body.storageKey');
    }

    let data = bytes;
    let mime: string = rule.mime;
    let finalExt = rule.ext;
    let width: number | null = null;
    let height: number | null = null;
    if (rule.cls === 'image') {
      try {
        const out = await reencodeImage(bytes);
        data = out.data;
        width = out.width;
        height = out.height;
        mime = 'image/webp';
        finalExt = 'webp';
      } catch {
        await this.discard(body.storageKey);
        throw invalid('That image could not be read. It may be damaged or too large.', 'body.storageKey');
      }
    }

    const storageKey = publicKeyFor(purposeRaw, randomUUID(), finalExt);
    await this.storage.write('public', storageKey, data, mime);
    await this.discard(body.storageKey);
    await this.audit.record({ actorId: actor.id, action: 'media.finalized', entityType: 'media', entityId: storageKey, after: { mime, sizeBytes: data.length }, ip: ctx.ip, userAgent: ctx.userAgent });
    return { storageKey, mime, sizeBytes: data.length, width, height };
  }

  // ---------------------------------------------------------------- site art slots

  /** Public. Only filled slots appear; URLs carry a version so a replaced file shows at once. */
  async manifest(): Promise<SiteAssetManifest> {
    const { rows } = await this.db.query<{ slot: string; storage_key: string; mime: string; width: number | null; height: number | null; v: string }>(
      'SELECT slot, storage_key, mime, width, height, extract(epoch FROM updated_at)::bigint::text AS v FROM site_assets',
    );
    const assets: SiteAssetManifest['assets'] = {};
    for (const r of rows) {
      if (isSlotId(r.slot)) assets[r.slot] = { url: this.storage.publicUrl(r.storage_key, r.v), mime: r.mime, width: r.width, height: r.height };
    }
    return { assets };
  }

  async putSiteAsset(actor: Principal, slot: SlotId, storageKey: string, ctx: RequestContext = {}) {
    if (!isAdmin(actor)) throw new ApiException('FORBIDDEN', 'Only an administrator can change site art');
    const def = SLOTS[slot];
    if (!SITE_ASSET_PUBLIC_PATTERN.test(storageKey)) throw invalid('That file is not finalized site art.', 'body.storageKey');
    const head = await this.storage.head('public', storageKey);
    if (!head) throw new ApiException('NOT_FOUND', 'File not found. Finalize the upload first.');
    const mime = head.contentType;
    if (!mime.startsWith(`${def.type}/`)) throw invalid(`${def.label} needs ${def.type === 'image' ? 'an image' : 'a video'}.`, 'body.storageKey');
    if (head.size > def.maxBytes) throw invalid(`Too large for ${def.label}. The limit is ${(def.maxBytes / MB).toFixed(def.maxBytes % MB === 0 ? 0 : 1)} MB.`, 'body.storageKey');

    const dims = def.type === 'image' ? await imageSize(await this.storage.read('public', storageKey, def.maxBytes)) : { width: null, height: null };
    const previous = await this.db.tx(async (tx) => {
      const old = await tx.query<{ storage_key: string }>('SELECT storage_key FROM site_assets WHERE slot = $1 FOR UPDATE', [slot]);
      await tx.query(
        `INSERT INTO site_assets (slot, storage_key, mime, size_bytes, width, height, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT (slot) DO UPDATE SET storage_key = EXCLUDED.storage_key, mime = EXCLUDED.mime, size_bytes = EXCLUDED.size_bytes,
           width = EXCLUDED.width, height = EXCLUDED.height, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [slot, storageKey, mime, head.size, dims.width, dims.height, actor.id],
      );
      await this.audit.record({ actorId: actor.id, action: 'site_asset.set', entityType: 'site_asset', entityId: slot, before: old.rows[0] ? { storageKey: old.rows[0].storage_key } : null, after: { storageKey, mime }, ip: ctx.ip, userAgent: ctx.userAgent }, tx);
      return old.rows[0]?.storage_key;
    });
    if (previous && previous !== storageKey) await this.removeIfUnreferenced(previous);
    return { url: this.storage.publicUrl(storageKey, Date.now()), mime, width: dims.width, height: dims.height };
  }

  async deleteSiteAsset(actor: Principal, slot: SlotId, ctx: RequestContext = {}): Promise<void> {
    if (!isAdmin(actor)) throw new ApiException('FORBIDDEN', 'Only an administrator can change site art');
    const removed = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ storage_key: string }>('DELETE FROM site_assets WHERE slot = $1 RETURNING storage_key', [slot]);
      if (!rows[0]) throw new ApiException('NOT_FOUND', 'That slot is already empty');
      await this.audit.record({ actorId: actor.id, action: 'site_asset.removed', entityType: 'site_asset', entityId: slot, before: { storageKey: rows[0].storage_key }, ip: ctx.ip, userAgent: ctx.userAgent }, tx);
      return rows[0].storage_key;
    });
    await this.removeIfUnreferenced(removed);
  }

  // ---------------------------------------------------------------- venue media

  async createVenueMedia(
    actor: Principal,
    venueId: string,
    body: { storageKey: string; kind: MediaKind; alt: string; sortOrder: number; isCover: boolean },
    ctx: RequestContext = {},
  ) {
    await this.access.assertCanEdit(actor, venueId);
    if (!VENUE_PUBLIC_PATTERN.test(body.storageKey)) throw invalid('That file is not finalized venue media.', 'body.storageKey');
    const head = await this.storage.head('public', body.storageKey);
    if (!head) throw new ApiException('NOT_FOUND', 'File not found. Finalize the upload first.');
    const wantsMime = body.kind === 'MODEL' ? 'model/gltf-binary' : 'image/webp';
    if (head.contentType !== wantsMime) throw invalid(body.kind === 'MODEL' ? 'A 3D model must be a GLB file.' : 'Photos and panoramas must be images.', 'body.kind');
    if (body.isCover && body.kind !== 'PHOTO') throw invalid('Only a photo can be the cover.', 'body.isCover');
    const alt = cleanAlt(body.alt);

    const row = await this.db.tx(async (tx) => {
      await tx.query('SELECT 1 FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
      const used = await tx.query('SELECT 1 FROM venue_media WHERE storage_key = $1', [body.storageKey]);
      if (used.rows.length > 0) throw invalid('That file is already attached to a venue.', 'body.storageKey');
      const counts = await tx.query<{ kind: MediaKind; n: number }>('SELECT kind, count(*)::int AS n FROM venue_media WHERE venue_id = $1 GROUP BY kind', [venueId]);
      const n = (k: MediaKind) => counts.rows.find((c) => c.kind === k)?.n ?? 0;
      if (body.kind === 'PHOTO' && n('PHOTO') >= MAX_PHOTOS_PER_VENUE) throw invalid(`A venue can have at most ${MAX_PHOTOS_PER_VENUE} photos.`);
      if ((body.kind === 'PANORAMA' && n('PANORAMA') > 0) || (body.kind === 'MODEL' && n('MODEL') > 0)) {
        throw invalid(`This venue already has a ${body.kind === 'PANORAMA' ? '360 panorama' : '3D model'}. Delete it first.`, 'body.kind');
      }
      // The first photo becomes the cover automatically.
      const makeCover = body.kind === 'PHOTO' && (body.isCover || n('PHOTO') === 0);
      if (makeCover) await tx.query('UPDATE venue_media SET is_cover = false WHERE venue_id = $1 AND is_cover', [venueId]);
      const { rows } = await tx.query<MediaRow>(
        `INSERT INTO venue_media (venue_id, kind, storage_key, alt, sort_order, is_cover, created_by)
         VALUES ($1, $2::media_kind, $3, $4, $5, $6, $7) RETURNING id, kind, storage_key, alt, sort_order, is_cover`,
        [venueId, body.kind, body.storageKey, alt, body.sortOrder, makeCover, actor.id],
      );
      const created = rows[0] as MediaRow;
      await this.audit.record({ actorId: actor.id, action: 'venue_media.added', entityType: 'venue', entityId: venueId, after: { mediaId: created.id, kind: created.kind, isCover: created.is_cover }, ip: ctx.ip, userAgent: ctx.userAgent }, tx);
      return created;
    });
    return this.toMedia(row);
  }

  async updateVenueMedia(
    actor: Principal,
    venueId: string,
    body: { mediaId: string; alt?: string; sortOrder?: number; isCover?: boolean },
    ctx: RequestContext = {},
  ) {
    await this.access.assertCanEdit(actor, venueId);
    if (body.alt === undefined && body.sortOrder === undefined && body.isCover === undefined) throw invalid('Nothing to change');
    const row = await this.db.tx(async (tx) => {
      // venue_id in the WHERE clause is the ownership check: media of another venue is "not found".
      const found = await tx.query<MediaRow>('SELECT id, kind FROM venue_media WHERE id = $1 AND venue_id = $2 FOR UPDATE', [body.mediaId, venueId]);
      const current = found.rows[0];
      if (!current) throw new ApiException('NOT_FOUND', 'Media not found');
      if (body.isCover === true && current.kind !== 'PHOTO') throw invalid('Only a photo can be the cover.', 'body.isCover');
      if (body.isCover === true) await tx.query('UPDATE venue_media SET is_cover = false WHERE venue_id = $1 AND is_cover AND id <> $2', [venueId, body.mediaId]);
      const sets: string[] = [];
      const params: unknown[] = [body.mediaId, venueId];
      if (body.alt !== undefined) {
        params.push(cleanAlt(body.alt));
        sets.push(`alt = $${params.length}`);
      }
      if (body.sortOrder !== undefined) {
        params.push(body.sortOrder);
        sets.push(`sort_order = $${params.length}`);
      }
      if (body.isCover !== undefined) {
        params.push(body.isCover);
        sets.push(`is_cover = $${params.length}`);
      }
      const { rows } = await tx.query<MediaRow>(
        `UPDATE venue_media SET ${sets.join(', ')} WHERE id = $1 AND venue_id = $2 RETURNING id, kind, storage_key, alt, sort_order, is_cover`,
        params,
      );
      await this.audit.record({ actorId: actor.id, action: 'venue_media.updated', entityType: 'venue', entityId: venueId, after: { mediaId: body.mediaId, alt: body.alt !== undefined, sortOrder: body.sortOrder, isCover: body.isCover }, ip: ctx.ip, userAgent: ctx.userAgent }, tx);
      return rows[0] as MediaRow;
    });
    return this.toMedia(row);
  }

  async deleteVenueMedia(actor: Principal, venueId: string, mediaId: string, ctx: RequestContext = {}): Promise<void> {
    await this.access.assertCanEdit(actor, venueId);
    const key = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ storage_key: string; kind: MediaKind; is_cover: boolean }>(
        'DELETE FROM venue_media WHERE id = $1 AND venue_id = $2 RETURNING storage_key, kind, is_cover',
        [mediaId, venueId],
      );
      const gone = rows[0];
      if (!gone) throw new ApiException('NOT_FOUND', 'Media not found');
      if (gone.is_cover) {
        await tx.query(
          `UPDATE venue_media SET is_cover = true
            WHERE id = (SELECT id FROM venue_media WHERE venue_id = $1 AND kind = 'PHOTO' ORDER BY sort_order, created_at LIMIT 1)`,
          [venueId],
        );
      }
      await this.audit.record({ actorId: actor.id, action: 'venue_media.removed', entityType: 'venue', entityId: venueId, before: { mediaId, kind: gone.kind }, ip: ctx.ip, userAgent: ctx.userAgent }, tx);
      return gone.storage_key;
    });
    await this.removeIfUnreferenced(key);
  }

  // ---------------------------------------------------------------- helpers

  /** Site art: admins. Venue photos: admins and venue managers (the venue itself is checked when media is attached). */
  private assertMayUpload(actor: Principal, purpose: UploadPurpose): void {
    const allowed = purpose === 'site-asset' ? isAdmin(actor) : isAdmin(actor) || actor.role === 'VENUE_MANAGER';
    if (!allowed) throw new ApiException('FORBIDDEN', 'You cannot upload this kind of file');
  }

  /** Per-user hourly limit on top of the global per-IP limiter. Fails closed if Redis is down. */
  private async throttle(scope: string): Promise<void> {
    const key = `media:${scope}`;
    const res = await this.redis.client.multi().incr(key).expire(key, 3600, 'NX').exec();
    if (Number(res?.[0]?.[1] ?? 0) > PRESIGNS_PER_HOUR) throw new ApiException('RATE_LIMITED', 'Too many uploads. Try again later.');
  }

  private async discard(key: string): Promise<void> {
    try {
      await this.storage.remove('private', key);
    } catch (err) {
      this.log.warn(`Could not remove quarantine object: ${(err as Error).message}`);
    }
  }

  /** Deletes a public file only when nothing in the database points at it any more. Failure is logged, never thrown. */
  private async removeIfUnreferenced(key: string): Promise<void> {
    try {
      const used = await this.db.query('SELECT 1 FROM site_assets WHERE storage_key = $1 UNION ALL SELECT 1 FROM venue_media WHERE storage_key = $1', [key]);
      if (used.rows.length === 0) await this.storage.remove('public', key);
    } catch (err) {
      this.log.warn(`Could not remove public object: ${(err as Error).message}`);
    }
  }

  private toMedia(r: MediaRow) {
    return { id: r.id, kind: r.kind, url: this.storage.publicUrl(r.storage_key), alt: r.alt, sortOrder: r.sort_order, isCover: r.is_cover };
  }
}
