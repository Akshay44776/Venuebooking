'use client';

import type { VenueDetail, VenueType } from '@sjbit/shared';
import { ChevronLeft, ChevronRight, Expand } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { VenueImage } from '@/components/assets';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { Effect, useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';

export interface VenueGalleryProps {
  venueName: string;
  venueType: VenueType;
  media: VenueDetail['media'];
}

function PanoramaViewer({ url, alt }: { url: string; alt: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let disposed = false;
    let instance: { destroy: () => void } | undefined;

    void (async () => {
      try {
        const [{ Viewer }] = await Promise.all([
          import('@photo-sphere-viewer/core'),
          import('@photo-sphere-viewer/core/index.css'),
        ]);
        if (disposed || !containerRef.current) return;
        instance = new Viewer({
          container: containerRef.current,
          panorama: url,
          caption: alt,
          navbar: ['zoom', 'fullscreen'],
        });
      } catch {
        // Ignore viewer load errors in unsupported headless environments.
      }
    })();

    return () => {
      disposed = true;
      instance?.destroy();
    };
  }, [url, alt]);

  return (
    <section
      ref={containerRef}
      aria-label={`360 panorama of ${alt}`}
      className="aspect-video w-full overflow-hidden rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]"
    />
  );
}

function SceneModel({ url, useGltf }: { url: string; useGltf: (modelUrl: string) => { scene: object } }) {
  const gltf = useGltf(url);
  return <primitive object={gltf.scene} />;
}

function GlbModelViewer({ url, venueName }: { url: string; venueName: string }) {
  const [CanvasComp, setCanvasComp] = useState<React.ComponentType<{ children: React.ReactNode; camera?: { position: [number, number, number] } }> | null>(null);
  const [useGltfFn, setUseGltfFn] = useState<{ fn: (modelUrl: string) => { scene: object } } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([import('@react-three/fiber'), import('@react-three/drei')]).then(([r3f, drei]) => {
      if (!active) return;
      setCanvasComp(() => r3f.Canvas);
      setUseGltfFn({ fn: drei.useGLTF as unknown as (modelUrl: string) => { scene: object } });
    });
    return () => {
      active = false;
    };
  }, []);

  if (!CanvasComp || !useGltfFn) {
    return (
      <div className="flex aspect-video items-center justify-center rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] text-sm text-[var(--muted)]">
        Loading 3D stage model for {venueName}...
      </div>
    );
  }

  return (
    <div className="aspect-video w-full overflow-hidden rounded-[var(--radius-card)] border border-[var(--line)] bg-[#070B1F]">
      <CanvasComp camera={{ position: [0, 2, 6] }}>
        <ambientLight intensity={0.8} />
        <directionalLight position={[4, 6, 4]} intensity={1.2} />
        <SceneModel url={url} useGltf={useGltfFn.fn} />
      </CanvasComp>
    </div>
  );
}

export function VenueGallery({ venueName, venueType, media }: VenueGalleryProps) {
  const budget = useEffectsBudget();
  const photos = media.filter((m) => m.kind === 'PHOTO');
  const panorama = media.find((m) => m.kind === 'PANORAMA');
  const model = media.find((m) => m.kind === 'MODEL');

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const activePhoto = photos[selectedIndex] ?? photos[0] ?? null;

  const photoView = (
    <div className="space-y-3">
      <div className="relative">
        <VenueImage
          src={activePhoto?.url ?? null}
          type={venueType}
          alt={activePhoto?.alt || venueName}
          aspect="16/9"
          priority
        />
        {photos.length > 0 && (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label="Open photo gallery lightbox"
            className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_82%,transparent)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] backdrop-blur-md hover:border-[var(--gold)]"
          >
            <Expand className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Expand ({selectedIndex + 1}/{photos.length})</span>
          </button>
        )}
      </div>

      {photos.length > 1 && (
        <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Venue photos">
          {photos.map((photo, index) => (
            <li key={photo.id} className="shrink-0">
              <button
                type="button"
                onClick={() => setSelectedIndex(index)}
                aria-label={`View photo ${index + 1}: ${photo.alt || venueName}`}
                aria-current={index === selectedIndex ? 'true' : undefined}
                className={cn(
                  'relative h-16 w-24 shrink-0 overflow-hidden rounded-xl border transition-all',
                  index === selectedIndex
                    ? 'border-[var(--gold)] ring-2 ring-[var(--gold-ink)]'
                    : 'border-[var(--line)] opacity-75 hover:opacity-100',
                )}
              >
                <Image src={photo.url} alt={photo.alt || venueName} fill sizes="96px" className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {activePhoto && (
        <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
          <DialogContent className="max-w-4xl">
            <DialogHeader>
              <DialogTitle>{activePhoto.alt || venueName}</DialogTitle>
            </DialogHeader>
            <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
              <Image
                src={activePhoto.url}
                alt={activePhoto.alt || venueName}
                fill
                sizes="(max-width: 1024px) 100vw, 900px"
                className="object-contain"
              />
            </div>
            {photos.length > 1 && (
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedIndex((i) => (i - 1 + photos.length) % photos.length)}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-3 py-1.5 text-xs font-medium hover:border-[var(--gold)]"
                >
                  <ChevronLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /> Previous
                </button>
                <span className="text-xs text-[var(--muted)] tabular-nums">
                  {selectedIndex + 1} / {photos.length}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIndex((i) => (i + 1) % photos.length)}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-3 py-1.5 text-xs font-medium hover:border-[var(--gold)]"
                >
                  Next <ChevronRight className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );

  if (!panorama && !model) return photoView;

  return (
    <Tabs defaultValue="photos">
      <TabsList>
        <TabsTrigger value="photos">Photos</TabsTrigger>
        {panorama && <TabsTrigger value="panorama">360° Panorama</TabsTrigger>}
        {model && <TabsTrigger value="model">3D Model</TabsTrigger>}
      </TabsList>

      <TabsContent value="photos">{photoView}</TabsContent>

      {panorama && (
        <TabsContent value="panorama">
          {budget === 'static' ? (
            <VenueImage src={panorama.url} type={venueType} alt={panorama.alt || `${venueName} 360 view`} aspect="2/1" />
          ) : (
            <PanoramaViewer url={panorama.url} alt={panorama.alt || venueName} />
          )}
        </TabsContent>
      )}

      {model && (
        <TabsContent value="model">
          <Effect
            tier="full"
            fallback={
              <div className="flex aspect-video items-center justify-center rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--muted)]">
                3D model preview requires full graphics mode.
              </div>
            }
          >
            <GlbModelViewer url={model.url} venueName={venueName} />
          </Effect>
        </TabsContent>
      )}
    </Tabs>
  );
}
