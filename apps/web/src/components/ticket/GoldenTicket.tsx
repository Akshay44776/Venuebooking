'use client';

import type { Booking } from '@sjbit/shared';
import { motion } from 'framer-motion';
import { CalendarPlus, Download, FileText, RotateCw, Sparkles } from 'lucide-react';
import Image from 'next/image';
import { toDataURL } from 'qrcode';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSiteAsset } from '@/components/assets';
import { formatIstRangeLabel } from '@/components/calendar/calendar-slots';
import { Badge, Button } from '@/components/ui';
import { buildEndpointUrl } from '@/lib/api';
import { useEffectsBudget } from '@/lib/effects';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface GoldenTicketProps {
  booking: Booking;
  venueName?: string;
  qrValue?: string;
  onAddToCalendar?: () => void;
  onDownloadInvoice?: () => void;
  onDownloadTicket?: () => void;
  skipEnvelope?: boolean;
  className?: string;
}

function buildGoogleCalendarHref(booking: Booking, venueName: string): string {
  const fmtGcal = (iso: string) =>
    new Date(iso)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${booking.title} (${booking.reference})`,
    dates: `${fmtGcal(booking.time.start)}/${fmtGcal(booking.time.end)}`,
    location: `SJBIT Campus — ${venueName}`,
    details: `Booking Reference: ${booking.reference}`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/**
 * S11 - GoldenTicket (3s skippable navy envelope reveal -> gold wax seal -> CSS 3D flip foil ticket
 * + crisp unobscured QR tile with 4-module quiet zone + 1.8s gold/ivory canvas confetti).
 */
export function GoldenTicket({
  booking,
  venueName = 'SJBIT Campus Venue',
  qrValue,
  onAddToCalendar,
  onDownloadInvoice,
  onDownloadTicket,
  skipEnvelope = false,
  className,
}: GoldenTicketProps) {
  const budget = useEffectsBudget();
  const sealGold = useSiteAsset('E4-gold');
  const slotG1 = useSiteAsset('G1');
  const isStatic = budget === 'static';

  const [envelopeDone, setEnvelopeDone] = useState(() => skipEnvelope || isStatic);
  const [flipped, setFlipped] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [glint, setGlint] = useState({ x: 50, y: 40 });
  const [iosMotionAvailable, setIosMotionAvailable] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ticketRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isStatic || skipEnvelope) {
      setEnvelopeDone(true);
      return;
    }
    const id = setTimeout(() => setEnvelopeDone(true), 3000);
    return () => clearTimeout(id);
  }, [isStatic, skipEnvelope]);

  // Render QR code with 4-module quiet zone; never allow any overlay above this tile
  useEffect(() => {
    let alive = true;
    const payload = qrValue || `SJBIT:${booking.reference}:${booking.id}`;
    void toDataURL(payload, { margin: 4, width: 220, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (alive) setQrUrl(url);
      })
      .catch(() => {
        if (alive) setQrUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [qrValue, booking.reference, booking.id]);

  // 1.8s gold & ivory confetti on ticket reveal (disabled on static / reduced motion)
  useEffect(() => {
    if (!envelopeDone || isStatic) return;
    const prefersReduced =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return;

    const width = canvas.offsetWidth || 480;
    const height = canvas.offsetHeight || 260;
    canvas.width = width;
    canvas.height = height;
    const colors = ['#D4A64A', '#F2D58A', '#F4F1E8'];
    const parts = Array.from({ length: 42 }, (_, i) => ({
      x: width / 2 + ((i % 7) - 3) * 14,
      y: height * 0.45,
      vx: (Math.random() - 0.5) * 6,
      vy: -Math.random() * 6 - 2,
      size: 4 + (i % 4),
      color: colors[i % colors.length]!,
    }));

    const startMs = performance.now();
    let raf = 0;

    const draw = (now: number) => {
      const elapsed = now - startMs;
      ctx.clearRect(0, 0, width, height);
      if (elapsed >= 1800) return;

      const alpha = Math.max(0, 1 - elapsed / 1800);
      ctx.globalAlpha = alpha;
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size * 0.65);
      }
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [envelopeDone, isStatic]);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission ===
        'function'
    ) {
      setIosMotionAvailable(true);
    }
  }, []);

  const handleEnableShine = useCallback(async () => {
    try {
      const dev = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<'granted' | 'denied'> };
      const perm = await dev.requestPermission?.();
      if (perm === 'granted') {
        const onOrient = (e: DeviceOrientationEvent) => {
          const x = Math.min(100, Math.max(0, 50 + (e.gamma ?? 0)));
          const y = Math.min(100, Math.max(0, 50 + (e.beta ?? 0) * 0.5));
          setGlint({ x, y });
        };
        window.addEventListener('deviceorientation', onOrient, { passive: true });
      }
      setIosMotionAvailable(false);
    } catch {
      setIosMotionAvailable(false);
    }
  }, []);

  const istLabel = useMemo(() => formatIstRangeLabel(booking.time.start, booking.time.end), [booking.time]);

  const gcalHref = useMemo(() => buildGoogleCalendarHref(booking, venueName), [booking, venueName]);
  const icsHref = useMemo(() => buildEndpointUrl('tickets.ics', { params: { id: booking.id } }), [booking.id]);
  const ticketPdfHref = useMemo(() => buildEndpointUrl('tickets.pdf', { params: { id: booking.id } }), [booking.id]);
  const invoicePdfHref = useMemo(() => buildEndpointUrl('tickets.invoice', { params: { id: booking.id } }), [booking.id]);

  return (
    <div className={cn('relative space-y-5', className)}>
      {/* Optional confetti overlay (pointer-events-none, strictly outside QR tile) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-20 h-64 w-full">
        <canvas ref={canvasRef} className="h-full w-full" />
      </div>

      {!envelopeDone ? (
        <div className="relative flex min-h-[260px] flex-col items-center justify-center gap-4 overflow-hidden rounded-[var(--radius-card)] border border-[var(--gold)] bg-[#070B1F] p-6 text-center shadow-2xl">
          {budget === 'full' && slotG1.entry?.url && (
            <video
              src={slotG1.entry.url}
              autoPlay
              muted
              playsInline
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35"
            />
          )}
          <div className="relative z-10 flex h-20 w-20 items-center justify-center rounded-full border-2 border-[var(--gold)] bg-[radial-gradient(circle,var(--gold-2),var(--gold))] text-[var(--on-gold)] shadow-lg">
            {sealGold.entry?.url ? (
              <Image src={sealGold.entry.url} alt="" width={68} height={68} className="rounded-full object-cover" />
            ) : (
              <Sparkles className="h-8 w-8" strokeWidth={1.75} aria-hidden="true" />
            )}
          </div>
          <div className="relative z-10 space-y-1">
            <p className="font-display text-lg font-semibold text-[#F4F1E8]">Unsealing your Stage Pass...</p>
            <p className="font-mono text-xs text-[var(--gold-2)]">{booking.reference}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setEnvelopeDone(true)} className="relative z-10">
            Skip reveal
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div
            ref={ticketRef}
            onPointerMove={(e) => {
              if (isStatic || !ticketRef.current) return;
              const rect = ticketRef.current.getBoundingClientRect();
              const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
              const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
              setGlint({ x, y });
            }}
            style={{ perspective: '1200px' }}
          >
            <motion.div
              animate={{ rotateY: flipped ? 180 : 0 }}
              transition={isStatic ? { duration: 0 } : springs.snappy}
              style={{ transformStyle: 'preserve-3d' }}
              className="relative"
            >
              {/* FRONT FACE */}
              <div
                style={{
                  backfaceVisibility: 'hidden',
                  WebkitMaskImage:
                    'radial-gradient(circle at 0 50%, transparent 10px, black 11px), radial-gradient(circle at 100% 50%, transparent 10px, black 11px)',
                  maskImage:
                    'radial-gradient(circle at 0 50%, transparent 10px, black 11px), radial-gradient(circle at 100% 50%, transparent 10px, black 11px)',
                }}
                className={cn(
                  'relative overflow-hidden rounded-[var(--radius-card)] border-2 border-[var(--gold)] bg-[var(--surface)] p-6 shadow-xl',
                  flipped && 'pointer-events-none absolute inset-0 opacity-0',
                )}
              >
                {/* Pointer-driven glint ONLY on front face (never over QR code) */}
                {!isStatic && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 opacity-30"
                    style={{
                      background: `radial-gradient(circle at ${glint.x}% ${glint.y}%, rgba(242,213,138,0.45), transparent 55%)`,
                    }}
                  />
                )}

                <div className="relative z-10 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge variant="gold" className="font-mono">
                      {booking.reference}
                    </Badge>
                    <Badge variant="emerald">Confirmed Pass</Badge>
                  </div>

                  <div>
                    <p className="text-xs uppercase tracking-widest text-[var(--gold-ink)]">{venueName}</p>
                    <h2 className="font-display text-2xl font-semibold text-[var(--ink)]">{booking.title}</h2>
                  </div>

                  <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3.5 text-xs sm:grid-cols-2">
                    <div>
                      <span className="text-[var(--muted)]">Date &amp; Time (IST)</span>
                      <p className="font-semibold text-[var(--ink)] tabular-nums">{istLabel}</p>
                    </div>
                    <div>
                      <span className="text-[var(--muted)]">Booking Status</span>
                      <p className="font-semibold text-[var(--ink)]">{booking.status}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* BACK FACE — Unobscured QR tile with 4-module white quiet zone */}
              <div
                style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
                className={cn(
                  'flex flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] border-2 border-[var(--gold)] bg-[var(--surface)] p-6 text-center shadow-xl',
                  !flipped && 'pointer-events-none absolute inset-0 opacity-0',
                )}
              >
                <p className="text-xs font-medium uppercase tracking-wider text-[var(--gold-ink)]">
                  Gate Check-in QR · {booking.reference}
                </p>

                {/* Plain white rounded tile: zero shimmer, zero glow, zero gradients overlapping QR */}
                <div
                  data-testid="qr-plain-tile"
                  className="inline-flex items-center justify-center rounded-2xl bg-white p-3"
                >
                  {qrUrl ? (
                    <Image unoptimized src={qrUrl} alt={`QR admission code for ${booking.reference}`} width={196} height={196} />
                  ) : (
                    <div className="flex h-48 w-48 items-center justify-center text-xs text-slate-700">
                      Generating QR...
                    </div>
                  )}
                </div>

                <p className="text-xs text-[var(--muted)]">Show this clean QR code to the venue manager at check-in.</p>
              </div>
            </motion.div>
          </div>

          {/* Flip & Glint Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                aria-pressed={flipped}
                onClick={() => setFlipped((v) => !v)}
              >
                <RotateCw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                {flipped ? 'Show Ticket Details' : 'Flip for Gate QR'}
              </Button>

              {iosMotionAvailable && (
                <Button type="button" variant="outline" size="sm" onClick={() => void handleEnableShine()}>
                  Enable shine
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onAddToCalendar ? (
                <Button type="button" variant="outline" size="sm" onClick={onAddToCalendar}>
                  <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Add to Calendar
                </Button>
              ) : (
                <>
                  <a
                    href={gcalHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--line)] px-3.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--gold)]"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    Google Calendar
                  </a>
                  <a
                    href={icsHref}
                    download
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--line)] px-3.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--gold)]"
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    .ics
                  </a>
                </>
              )}

              {onDownloadTicket ? (
                <Button type="button" variant="outline" size="sm" onClick={onDownloadTicket}>
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Ticket PDF
                </Button>
              ) : (
                <a
                  href={ticketPdfHref}
                  download
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--line)] px-3.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--gold)]"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Ticket PDF
                </a>
              )}

              {onDownloadInvoice ? (
                <Button type="button" variant="outline" size="sm" onClick={onDownloadInvoice}>
                  <FileText className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Invoice PDF
                </Button>
              ) : (
                <a
                  href={invoicePdfHref}
                  download
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--line)] px-3.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--gold)]"
                >
                  <FileText className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  Invoice PDF
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
