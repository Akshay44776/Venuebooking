'use client';

import { SLOTS, type SiteAssetManifest, type SlotDef, type SlotId } from '@sjbit/shared';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiClient } from '@/lib/api';

const EMPTY_MANIFEST: SiteAssetManifest = { assets: {} };

const SiteAssetContext = createContext<SiteAssetManifest>(EMPTY_MANIFEST);

export function SiteAssetProvider({
  initialManifest = EMPTY_MANIFEST,
  children,
}: {
  initialManifest?: SiteAssetManifest;
  children: ReactNode;
}) {
  const [manifest, setManifest] = useState<SiteAssetManifest>(initialManifest);

  useEffect(() => {
    let active = true;
    apiClient
      .call('siteAssets.manifest')
      .then((res) => {
        if (active && res?.assets) setManifest(res);
      })
      .catch(() => {
        // Phase 0 stub returns 501 or offline; empty manifest keeps intentional fallbacks active.
      });
    return () => {
      active = false;
    };
  }, []);

  return <SiteAssetContext.Provider value={manifest}>{children}</SiteAssetContext.Provider>;
}

export function useSiteAsset(slot: SlotId): {
  slot: SlotId;
  def: SlotDef;
  entry: NonNullable<SiteAssetManifest['assets'][SlotId]> | null;
  isEmpty: boolean;
} {
  const manifest = useContext(SiteAssetContext);
  const entry = manifest.assets[slot] ?? null;
  return {
    slot,
    def: SLOTS[slot],
    entry,
    isEmpty: entry === null,
  };
}
