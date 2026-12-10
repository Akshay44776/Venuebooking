import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class MediaStubController {
  @Endpoint('siteAssets.manifest')
  manifest() { return notImplemented(); }

  @Endpoint('media.presign')
  presign() { return notImplemented(); }

  @Endpoint('media.finalize')
  finalize() { return notImplemented(); }

  @Endpoint('siteAssets.put')
  putSiteAsset() { return notImplemented(); }

  @Endpoint('siteAssets.delete')
  deleteSiteAsset() { return notImplemented(); }

  @Endpoint('venueMedia.create')
  createVenueMedia() { return notImplemented(); }

  @Endpoint('venueMedia.update')
  updateVenueMedia() { return notImplemented(); }

  @Endpoint('venueMedia.delete')
  deleteVenueMedia() { return notImplemented(); }
}

@Module({ controllers: [MediaStubController] })
export class MediaModule {}
