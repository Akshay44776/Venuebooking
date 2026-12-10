import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { reencodeImage, imageSize } from '../../src/modules/media/image.pipeline';
import { checkUploadRequest } from '../../src/modules/media/media.config';
import { isGlb, sniffMime } from '../../src/modules/media/sniff';
import { assertUserChangeAllowed } from '../../src/modules/users/user-rules';
import {
  adminOnlyFieldsIn,
  assertVenueTiming,
  cleanAmenities,
  cleanFloorPlan,
  sanitizeLine,
  sanitizeText,
} from '../../src/modules/venues/venue-rules';
import { TurnstileService } from '../../src/modules/auth/turnstile.service';
import type { AuthConfig } from '../../src/modules/auth/auth.config';

describe('Phase 1 user role escalation & self-modification rules', () => {
  it('blocks changing own role or deactivating own account', () => {
    const actor = { id: 'u-1', role: 'SUPER_ADMIN' as const };
    const selfTarget = { id: 'u-1', role: 'SUPER_ADMIN' as const, isActive: true };
    expect(() => assertUserChangeAllowed(actor, selfTarget, { role: 'ADMIN' }, 1)).toThrow();
    expect(() => assertUserChangeAllowed(actor, selfTarget, { isActive: false }, 1)).toThrow();
  });

  it('blocks non-super-admins from granting SUPER_ADMIN or editing SUPER_ADMIN accounts', () => {
    const admin = { id: 'u-admin', role: 'ADMIN' as const };
    const student = { id: 'u-stu', role: 'STUDENT' as const, isActive: true };
    const superAdmin = { id: 'u-sa', role: 'SUPER_ADMIN' as const, isActive: true };

    expect(() => assertUserChangeAllowed(admin, student, { role: 'SUPER_ADMIN' }, 1)).toThrow();
    expect(() => assertUserChangeAllowed(admin, superAdmin, { isActive: false }, 1)).toThrow();
  });

  it('prevents demoting or deactivating the last active SUPER_ADMIN', () => {
    const sa = { id: 'u-sa-1', role: 'SUPER_ADMIN' as const };
    const otherSa = { id: 'u-sa-2', role: 'SUPER_ADMIN' as const, isActive: true };

    expect(() => assertUserChangeAllowed(sa, otherSa, { role: 'ADMIN' }, 0)).toThrow();
    expect(() => assertUserChangeAllowed(sa, otherSa, { isActive: false }, 0)).toThrow();
    expect(() => assertUserChangeAllowed(sa, otherSa, { role: 'ADMIN' }, 1)).not.toThrow();
  });
});

describe('Phase 1 venue sanitization & field ownership rules', () => {
  it('strips HTML tags, script/style blocks, nested fragments, comments, and disallowed control characters', () => {
    expect(sanitizeText('<script>alert(1)</script>Main <b>Auditorium</b>\x00\x07')).toBe('Main Auditorium');
    const nested = sanitizeText('<!-- comment --><style>body{}</style>Main <scr<script>ipt>Stage');
    expect(nested).toBe('Main iptStage');
    expect(nested).not.toContain('<');
    expect(nested).not.toContain('>');
    expect(sanitizeLine('  Sound\t\nSystem  ')).toBe('Sound System');
    expect(sanitizeText('<div></div>')).toBeNull();
  });

  it('identifies admin-only fields and rejects invalid timing or malformed SVG paths', () => {
    expect(adminOnlyFieldsIn({ title: 'Ok', basePricePaise: 1000, slug: 'x' })).toEqual(['basePricePaise', 'slug']);
    expect(() => assertVenueTiming({ openTime: '18:00', closeTime: '08:00', minMinutes: 30, maxMinutes: 120 })).toThrow();
    expect(() => assertVenueTiming({ openTime: '08:00', closeTime: '20:00', minMinutes: 180, maxMinutes: 60 })).toThrow();

    expect(cleanAmenities(['  Audio  ', 'audio', '<b>Stage</b>'])).toEqual(['Audio', 'Stage']);
    expect(() => cleanFloorPlan([{ name: 'A', capacity: 10, path: 'M 0 0 L 10 10' }, { name: 'a', capacity: 5 }])).toThrow();
    expect(() => cleanFloorPlan([{ name: 'A', capacity: 10, path: '<script>' }])).toThrow();
  });
});

describe('Phase 1 media magic-byte sniffing, upload policy, and WebP re-encoding', () => {
  it('detects JPEG, PNG, WebP, MP4, WebM, and strict GLB v2, while rejecting SVG, HTML, and MKV', () => {
    expect(sniffMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/jpeg');
    expect(sniffMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe('image/png');
    expect(sniffMime(Buffer.from('RIFF\x24\x00\x00\x00WEBP'))).toBe('image/webp');
    expect(sniffMime(Buffer.from('\x00\x00\x00\x18ftypisom'))).toBe('video/mp4');
    expect(sniffMime(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('012345webm6789')]))).toBe('video/webm');
    // Plain MKV without webm DocType must be rejected
    expect(sniffMime(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('matroska123456')]))).toBeNull();
    // SVG / HTML rejected
    expect(sniffMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffMime(Buffer.from('<!DOCTYPE html><html></html>'))).toBeNull();

    const validGlb = Buffer.alloc(24);
    validGlb.write('glTF', 0, 'ascii');
    validGlb.writeUInt32LE(2, 4);
    validGlb.writeUInt32LE(24, 8);
    expect(isGlb(validGlb)).toBe(true);
    expect(sniffMime(validGlb)).toBe('model/gltf-binary');

    const badLenGlb = Buffer.from(validGlb);
    badLenGlb.writeUInt32LE(999, 8);
    expect(sniffMime(badLenGlb)).toBeNull();
  });

  it('enforces upload extension, purpose class, and size limits', () => {
    expect(checkUploadRequest({ purpose: 'venue', mime: 'image/png', fileName: 'hall.png', sizeBytes: 1024 }).ext).toBe('png');
    expect(() => checkUploadRequest({ purpose: 'venue', mime: 'image/svg+xml', fileName: 'x.svg', sizeBytes: 100 })).toThrow();
    expect(() => checkUploadRequest({ purpose: 'venue', mime: 'video/mp4', fileName: 'clip.mp4', sizeBytes: 100 })).toThrow();
    expect(() => checkUploadRequest({ purpose: 'venue', mime: 'image/jpeg', fileName: 'hall.png', sizeBytes: 100 })).toThrow();
    expect(() => checkUploadRequest({ purpose: 'site-asset', mime: 'image/png', fileName: 'hero.png', sizeBytes: 20 * 1024 * 1024 })).toThrow();
  });

  it('re-encodes uploaded images into stripped WebP via sharp', async () => {
    const pngWithExif = await sharp({
      create: { width: 120, height: 80, channels: 3, background: { r: 15, g: 22, b: 51 } },
    })
      .withMetadata({ exif: { IFD0: { ImageDescription: '<script>evil</script>' } } })
      .png()
      .toBuffer();

    const out = await reencodeImage(pngWithExif);
    expect(sniffMime(out.data)).toBe('image/webp');
    expect(out.width).toBe(120);
    expect(out.height).toBe(80);
    expect(out.data.toString('utf8')).not.toContain('evil');
    expect(await imageSize(out.data)).toEqual({ width: 120, height: 80 });
  });
});

describe('Phase 1 Turnstile verification behavior', () => {
  it('passes when no secret is configured in non-production and fails closed in production', async () => {
    const devSvc = new TurnstileService({ turnstileSecret: '', nodeEnv: 'test' } as unknown as AuthConfig);
    expect(await devSvc.verify(undefined)).toBe(true);

    const prodSvc = new TurnstileService({ turnstileSecret: '', nodeEnv: 'production' } as unknown as AuthConfig);
    expect(await prodSvc.verify('tok')).toBe(false);
  });

  it('calls Cloudflare siteverify when configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    const svc = new TurnstileService({ turnstileSecret: 'sec-123', nodeEnv: 'production' } as unknown as AuthConfig);
    await expect(svc.assert('valid-token', '127.0.0.1')).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });
});
