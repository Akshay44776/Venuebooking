'use client';

import type { EndpointResponse } from '@sjbit/shared';
import { Camera, CheckCircle2, Clock, QrCode, ShieldAlert } from 'lucide-react';
import QrScanner from 'qr-scanner';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@/components/ui';
import { apiClient } from '@/lib/api';
import { cn } from '@/lib/utils';

export function CheckinScannerClient() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerRef = useRef<QrScanner | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [scanResult, setScanResult] = useState<EndpointResponse<'checkin.scan'> | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const verifyToken = useCallback(async (rawToken: string) => {
    const clean = rawToken.trim();
    if (clean.length < 10) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.call('checkin.scan', { body: { token: clean } });
      setScanResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Scan check failed.');
    } finally {
      setSubmitting(false);
    }
  }, []);

  useEffect(() => {
    if (!cameraActive || !videoRef.current) return;
    const scanner = new QrScanner(
      videoRef.current,
      (result) => {
        void verifyToken(result.data);
        setCameraActive(false);
      },
      { highlightScanRegion: true },
    );
    scannerRef.current = scanner;
    void scanner.start().catch(() => {
      setErrorMsg('Camera permission denied or no camera available; use manual QR token verification below.');
      setCameraActive(false);
    });
    return () => {
      scanner.stop();
      scanner.destroy();
      scannerRef.current = null;
    };
  }, [cameraActive, verifyToken]);

  const resultTone =
    scanResult?.result === 'ADMITTED'
      ? 'border-emerald-500 bg-[color-mix(in_srgb,#2FBF8F_14%,var(--surface))]'
      : scanResult?.result === 'ALREADY_CHECKED_IN' || scanResult?.result === 'WRONG_TIME'
        ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,var(--surface))]'
        : 'border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_14%,var(--surface))]';

  return (
    <section className="stage-container space-y-6 py-10">
      <div className="space-y-1">
        <Badge variant="gold">Venue Manager · Gate Check-in</Badge>
        <h1 className="font-display text-3xl font-semibold">QR Gate Scanner</h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="space-y-4 lg:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
              Verify Visitor Ticket
            </CardTitle>
            <CardDescription>
              Camera scanner enforces signed QR verification, venue assignment, booking status, and check-in window.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={() => setCameraActive((v) => !v)}>
                <Camera className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                {cameraActive ? 'Stop Camera Scanner' : 'Start Camera Scanner'}
              </Button>
            </div>

            {cameraActive && (
              <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-black">
                <video ref={videoRef} className="aspect-video w-full object-cover" muted>
                  <track kind="captions" />
                </video>
              </div>
            )}

            <div className="space-y-2 border-t border-[var(--line)] pt-4">
              <Label htmlFor="qr-manual-token">Paste QR Token String</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="qr-manual-token"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="SJB1...."
                  className="flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  disabled={submitting || tokenInput.trim().length < 10}
                  onClick={() => void verifyToken(tokenInput)}
                >
                  {submitting ? 'Verifying...' : 'Verify Check-in'}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Verification Result</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3" aria-live="polite">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_12%,var(--surface))] p-3 text-sm"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--crimson)]" strokeWidth={1.5} aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            {scanResult ? (
              <div className={cn('space-y-2 rounded-xl border p-4', resultTone)}>
                <div className="flex items-center gap-2 font-display text-lg font-semibold">
                  {scanResult.result === 'ADMITTED' ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-400" strokeWidth={2} aria-hidden="true" />
                  ) : scanResult.result === 'WRONG_TIME' ? (
                    <Clock className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-5 w-5 text-[var(--crimson)]" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{scanResult.result.replaceAll('_', ' ')}</span>
                </div>
                <p className="text-xs text-[var(--muted)]">
                  Booking Reference:{' '}
                  <strong className="font-mono text-[var(--ink)]">{scanResult.bookingReference ?? 'Unknown'}</strong>
                </p>
              </div>
            ) : (
              <p className="text-xs text-[var(--muted)]">Scan or paste a ticket QR token to check admission status.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
