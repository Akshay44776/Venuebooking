import { Controller, Req, Res } from '@nestjs/common';
import type { SlotId } from '@sjbit/shared';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import type { UploadPurpose } from './media.config';
import { MediaService } from './media.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Public: which site-art slots are filled. Short cache; URLs inside are versioned. */
  @Endpoint('siteAssets.manifest')
  manifest(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return this.media.manifest();
  }

  @Endpoint('media.presign')
  presign(@Input() input: { body: { purpose: UploadPurpose; fileName: string; mime: string; sizeBytes: number } }, @CurrentUser() actor: Principal) {
    return this.media.presign(actor, input.body);
  }

  @Endpoint('media.finalize')
  finalize(@Input() input: { body: { storageKey: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    return this.media.finalize(actor, input.body, ctxOf(req));
  }

  @Endpoint('siteAssets.put')
  putSiteAsset(@Input() input: { params: { slot: SlotId }; body: { storageKey: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    return this.media.putSiteAsset(actor, input.params.slot, input.body.storageKey, ctxOf(req));
  }

  @Endpoint('siteAssets.delete')
  async deleteSiteAsset(@Input() input: { params: { slot: SlotId } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    await this.media.deleteSiteAsset(actor, input.params.slot, ctxOf(req));
    return { ok: true as const };
  }

  @Endpoint('venueMedia.create')
  createVenueMedia(
    @Input() input: { params: { id: string }; body: { storageKey: string; kind: 'PHOTO' | 'PANORAMA' | 'MODEL'; alt: string; sortOrder: number; isCover: boolean } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.media.createVenueMedia(actor, input.params.id, input.body, ctxOf(req));
  }

  @Endpoint('venueMedia.update')
  updateVenueMedia(
    @Input() input: { params: { id: string }; body: { mediaId: string; alt?: string; sortOrder?: number; isCover?: boolean } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.media.updateVenueMedia(actor, input.params.id, input.body, ctxOf(req));
  }

  @Endpoint('venueMedia.delete')
  async deleteVenueMedia(@Input() input: { params: { id: string }; query: { mediaId: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    await this.media.deleteVenueMedia(actor, input.params.id, input.query.mediaId, ctxOf(req));
    return { ok: true as const };
  }
}
