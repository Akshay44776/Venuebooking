'use client';

import type { Booking, PriceEstimate, VenueDetail, VenueSummary } from '@sjbit/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, CheckCircle2, FileUp, Lock, Repeat, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { formatIstRangeLabel, istWindowForDay, todayDateIst } from '@/components/calendar/calendar-slots';
import { StatusChip } from '@/components/status';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@/components/ui';
import { formatPaise } from '@/components/venue/format';
import { ApiClientError, apiClient, buildEndpointUrl } from '@/lib/api';
import { BookingStepper } from './BookingStepper';
import { HoldTimer } from './HoldTimer';

export interface BookingWizardProps {
  initialVenueQuery?: string | null;
  initialStart?: string | null;
  initialEnd?: string | null;
}

interface DraftFields {
  title: string;
  description: string;
  eventType: string;
  organiser: string;
  expectedAttendance: string;
  sponsorId: string;
  addonsRaw: string;
  recurring: boolean;
  weeklyCount: string;
}

const EMPTY_DRAFT: DraftFields = {
  title: '',
  description: '',
  eventType: '',
  organiser: '',
  expectedAttendance: '',
  sponsorId: '',
  addonsRaw: '',
  recurring: false,
  weeklyCount: '2',
};

async function computeSha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function BookingWizard({ initialVenueQuery, initialStart, initialEnd }: BookingWizardProps) {
  const queryClient = useQueryClient();

  const [step, setStep] = useState(1);
  const [selectedDate, setSelectedDate] = useState<string>(() => todayDateIst());
  const [selectedSlug, setSelectedSlug] = useState<string>(initialVenueQuery ?? '');
  const [selectedRange, setSelectedRange] = useState<{ start: string; end: string } | null>(
    initialStart && initialEnd ? { start: initialStart, end: initialEnd } : null,
  );
  const [hold, setHold] = useState<{ bookingId: string; holdExpiresAt: string; serverTimeMs?: number } | null>(null);
  const [conflictSignal, setConflictSignal] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftFields>(EMPTY_DRAFT);
  const [docUpload, setDocUpload] = useState<{ fileName: string; storageKey: string } | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createdBooking, setCreatedBooking] = useState<Booking | null>(null);
  const [depositBeforeApprovalFlag, setDepositBeforeApprovalFlag] = useState(false);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await apiClient.call('me.get');
      } catch (err) {
        if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) return null;
        return null;
      }
    },
    retry: false,
  });

  const venuesQuery = useQuery({
    queryKey: ['venues', 'wizard'],
    queryFn: () => apiClient.call('venues.list', { query: { limit: 50 } }),
  });

  const venues: VenueSummary[] = venuesQuery.data?.items ?? [];

  useEffect(() => {
    if (!selectedSlug && venues[0]) {
      setSelectedSlug(venues[0].slug);
    } else if (selectedSlug && venues.length > 0) {
      const byId = venues.find((v) => v.id === selectedSlug);
      if (byId) setSelectedSlug(byId.slug);
    }
  }, [selectedSlug, venues]);

  const venueDetailQuery = useQuery({
    queryKey: ['venue', selectedSlug],
    enabled: Boolean(selectedSlug),
    queryFn: () => apiClient.call('venues.get', { params: { slug: selectedSlug } }),
  });
  const venue: VenueDetail | undefined = venueDetailQuery.data;

  const dayWin = useMemo(() => istWindowForDay(selectedDate), [selectedDate]);
  const availabilityQuery = useQuery({
    queryKey: ['availability', venue?.id, dayWin.from, dayWin.to],
    enabled: Boolean(venue?.id && meQuery.data),
    queryFn: () =>
      apiClient.call('availability.get', {
        params: { id: venue!.id },
        query: { from: dayWin.from, to: dayWin.to },
      }),
    retry: false,
  });

  const parsedAddons = useMemo(() => {
    if (!draft.addonsRaw.trim()) return undefined;
    return draft.addonsRaw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((pair) => {
        const [code, q] = pair.split(':');
        return { code: (code ?? '').trim().toUpperCase(), quantity: Math.max(1, Number(q ?? 1) || 1) };
      })
      .filter((a) => a.code.length > 0);
  }, [draft.addonsRaw]);

  const pricingQuery = useQuery({
    queryKey: ['pricing', venue?.id, selectedRange?.start, selectedRange?.end, draft.addonsRaw],
    enabled: Boolean(venue?.id && selectedRange && meQuery.data),
    queryFn: () =>
      apiClient.call('pricing.estimate', {
        query: {
          venueId: venue!.id,
          start: selectedRange!.start,
          end: selectedRange!.end,
          ...(draft.addonsRaw.trim() ? { addons: draft.addonsRaw.trim() } : {}),
        },
      }),
    retry: false,
  });
  const priceEstimate: PriceEstimate | undefined = pricingQuery.data;

  // Autosave details draft per active hold cleanly in sessionStorage
  useEffect(() => {
    if (!hold?.bookingId || typeof sessionStorage === 'undefined') return;
    const saved = sessionStorage.getItem(`sjbit-draft:${hold.bookingId}`);
    if (saved) {
      try {
        setDraft((prev) => ({ ...prev, ...(JSON.parse(saved) as Partial<DraftFields>) }));
      } catch {
        // Ignore corrupt draft cache.
      }
    }
  }, [hold?.bookingId]);

  useEffect(() => {
    if (!hold?.bookingId || typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(`sjbit-draft:${hold.bookingId}`, JSON.stringify(draft));
  }, [draft, hold?.bookingId]);

  const handleLiveRefresh = useCallback(() => {
    if (venue?.id) {
      void queryClient.invalidateQueries({ queryKey: ['availability', venue.id] });
    }
  }, [queryClient, venue?.id]);

  const handleHoldSlot = async () => {
    if (!venue || !selectedRange) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const url = buildEndpointUrl('bookings.hold');
      const csrf = typeof document !== 'undefined'
        ? document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith('sjbit_csrf='))?.split('=')[1]
        : undefined;
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          ...(csrf ? { 'x-csrf-token': decodeURIComponent(csrf) } : {}),
        },
        body: JSON.stringify({ venueId: venue.id, time: selectedRange }),
      });
      const dateHdr = res.headers.get('date');
      const serverTimeMs = dateHdr ? Date.parse(dateHdr) : undefined;
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        if (res.status === 409) setConflictSignal((c) => c + 1);
        setErrorMsg(errBody?.error?.message ?? 'Could not hold that slot.');
        void availabilityQuery.refetch();
        return;
      }
      const data = (await res.json()) as { bookingId: string; holdExpiresAt: string };
      setHold({ bookingId: data.bookingId, holdExpiresAt: data.holdExpiresAt, serverTimeMs });
      setStep(2);
      void availabilityQuery.refetch();
    } catch {
      setErrorMsg('Network error while locking slot.');
    }
  };

  const handleReleaseHold = async () => {
    if (!hold) return;
    try {
      await apiClient.call('bookings.releaseHold', { params: { id: hold.bookingId } });
    } catch {
      // Ignore already expired
    }
    setHold(null);
    setDocUpload(null);
    setStep(1);
    void availabilityQuery.refetch();
  };

  const handleJoinWaitlist = async (slot: { start: string; end: string }) => {
    if (!venue) return;
    setErrorMsg(null);
    try {
      await apiClient.call('waitlist.join', { body: { venueId: venue.id, time: slot } });
      setNoticeMsg(`Joined waitlist for ${formatIstRangeLabel(slot.start, slot.end)}.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Could not join waitlist.');
    }
  };

  const handleUploadLetter = async (file: File | null) => {
    if (!file || !hold) return;
    setErrorMsg(null);
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Permission letter exceeds 5 MB maximum.');
      return;
    }
    const mime = file.type as 'application/pdf' | 'image/png' | 'image/jpeg';
    if (!['application/pdf', 'image/png', 'image/jpeg'].includes(mime)) {
      setErrorMsg('Permission letter must be a PDF, PNG, or JPG file.');
      return;
    }

    setUploadingDoc(true);
    try {
      const sha256 = await computeSha256Hex(file);
      const signed = await apiClient.call('documents.presign', {
        params: { id: hold.bookingId },
        body: { fileName: file.name, mime, sizeBytes: file.size, sha256 },
      });

      const formData = new FormData();
      for (const [k, v] of Object.entries(signed.fields)) formData.append(k, v);
      formData.append('file', file);
      const uploadRes = await fetch(signed.uploadUrl, { method: 'POST', body: formData });
      if (!uploadRes.ok) {
        setErrorMsg('Document upload to storage failed. Please retry.');
        return;
      }

      setDocUpload({ fileName: file.name, storageKey: signed.storageKey });
      setNoticeMsg(`Uploaded "${file.name}". Antivirus scanning runs automatically before approval.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Failed to prepare document upload.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const validateDetailsStep = (): boolean => {
    setErrorMsg(null);
    if (draft.title.trim().length < 3) {
      setErrorMsg('Event title must be at least 3 characters.');
      return false;
    }
    if (venue && draft.expectedAttendance) {
      const n = Number(draft.expectedAttendance);
      if (!Number.isInteger(n) || n < 0 || n > venue.capacity) {
        setErrorMsg(`Expected attendance must be between 0 and ${venue.capacity}.`);
        return false;
      }
    }
    if (meQuery.data?.role === 'STUDENT' && !draft.sponsorId.trim()) {
      setErrorMsg('Students must enter an active faculty sponsor user ID before continuing.');
      return false;
    }
    return true;
  };

  const handleSubmitBooking = async () => {
    if (!hold) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const booking = await apiClient.call('bookings.create', {
        body: {
          holdId: hold.bookingId,
          title: draft.title.trim(),
          ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
          ...(draft.organiser.trim() ? { organiser: draft.organiser.trim() } : {}),
          ...(draft.eventType.trim() ? { eventType: draft.eventType.trim() } : {}),
          ...(draft.expectedAttendance ? { expectedAttendance: Number(draft.expectedAttendance) } : {}),
          ...(draft.sponsorId.trim() ? { sponsorId: draft.sponsorId.trim() } : {}),
          ...(parsedAddons && parsedAddons.length > 0 ? { addons: parsedAddons } : {}),
          ...(draft.recurring ? { recurrenceRule: `FREQ=WEEKLY;COUNT=${Number(draft.weeklyCount) || 2}` } : {}),
        },
      });
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(`sjbit-draft:${hold.bookingId}`);
      setDepositBeforeApprovalFlag(Boolean(priceEstimate?.depositBeforeApproval));
      setCreatedBooking(booking);
      setHold(null);
      setStep(4);
      void availabilityQuery.refetch();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 409) setConflictSignal((c) => c + 1);
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Failed to submit booking.');
    } finally {
      setSubmitting(false);
    }
  };

  if (meQuery.isLoading) {
    return (
      <section className="stage-container py-12">
        <Card className="p-6 text-sm text-[var(--muted)]">Checking your SJBIT session...</Card>
      </section>
    );
  }

  if (!meQuery.data) {
    return (
      <section className="stage-container py-12">
        <Card className="mx-auto max-w-lg space-y-4">
          <CardHeader className="pb-0">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
              <CardTitle>Sign in to reserve a venue</CardTitle>
            </div>
            <CardDescription>
              Live availability, 10-minute slot holds, and permission letter uploads require your verified SJBIT account.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild size="lg" className="w-full">
              <Link href="/login?returnTo=/book">Continue with SJBIT Google account</Link>
            </Button>
          </CardContent>
        </Card>
      </section>
    );
  }

  return (
    <section className="stage-container space-y-6 py-10">
      <div className="space-y-2">
        <Badge variant="gold">Phase 2 · Slot Hold &amp; Booking Wizard</Badge>
        <h1 className="font-display text-3xl font-semibold sm:text-4xl">Reserve a Campus Venue</h1>
      </div>

      <BookingStepper currentStep={step} />

      {hold && step < 4 && (
        <HoldTimer
          expiresAt={hold.holdExpiresAt}
          serverTimeMs={hold.serverTimeMs}
          onExpire={() => {
            setErrorMsg('Hold expired - slot released. Please choose an available slot again.');
            setHold(null);
            setStep(1);
            void availabilityQuery.refetch();
          }}
        />
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color-mix(in_srgb,var(--crimson)_55%,transparent)] bg-[color-mix(in_srgb,var(--crimson)_14%,var(--surface))] px-4 py-3 text-sm text-[var(--ink)]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#ff8f87]" strokeWidth={1.5} aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
          {selectedRange && step === 1 && (
            <Button type="button" size="sm" variant="outline" onClick={() => handleJoinWaitlist(selectedRange)}>
              <Bell className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Notify me if freed
            </Button>
          )}
        </div>
      )}

      {noticeMsg && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/45 bg-[color-mix(in_srgb,#2FBF8F_12%,var(--surface))] px-4 py-3 text-sm text-[var(--ink)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" strokeWidth={1.5} aria-hidden="true" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {step === 1 && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <Card className="space-y-3">
              <Label htmlFor="wizard-venue">Select Campus Venue</Label>
              <select
                id="wizard-venue"
                value={selectedSlug}
                onChange={(e) => {
                  setSelectedSlug(e.target.value);
                  setSelectedRange(null);
                }}
                className="flex h-10 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]"
              >
                {venues.map((v) => (
                  <option key={v.id} value={v.slug}>
                    {v.name} (Capacity {v.capacity})
                  </option>
                ))}
              </select>
            </Card>

            <AvailabilityCalendar
              venueId={venue?.id}
              availability={availabilityQuery.data}
              selectedDate={selectedDate}
              onDateChange={setSelectedDate}
              selectedRange={selectedRange}
              onSelectSlot={(slot) => {
                setSelectedRange(slot);
                setErrorMsg(null);
              }}
              onJoinWaitlist={handleJoinWaitlist}
              onLiveUpdate={handleLiveRefresh}
              openTime={venue?.openTime ?? '08:00'}
              closeTime={venue?.closeTime ?? '20:00'}
              minMinutes={venue?.minMinutes ?? 30}
              maxMinutes={venue?.maxMinutes ?? 480}
              conflictSignal={conflictSignal}
            />
          </div>

          <aside className="space-y-4 lg:col-span-4">
            <Card className="space-y-4">
              <CardHeader className="pb-0">
                <CardTitle>Step 1 Summary</CardTitle>
                <CardDescription>Hold locks your slot exclusively for 10 minutes.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="space-y-1">
                  <span className="text-xs text-[var(--muted)]">Venue</span>
                  <p className="font-medium">{venue?.name ?? 'Loading...'}</p>
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-[var(--muted)]">Selected time (IST)</span>
                  <p className="font-medium tabular-nums">
                    {selectedRange ? formatIstRangeLabel(selectedRange.start, selectedRange.end) : 'No slot selected yet'}
                  </p>
                </div>
                {priceEstimate && (
                  <div className="space-y-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[var(--muted)]">Estimated total</span>
                      <span className="font-semibold text-[var(--gold-ink)] tabular-nums">
                        {formatPaise(priceEstimate.totalPaise)}
                      </span>
                    </div>
                  </div>
                )}
                <Button type="button" size="lg" className="w-full" disabled={!selectedRange || !venue} onClick={handleHoldSlot}>
                  Lock 10-minute hold &amp; continue
                </Button>
              </CardContent>
            </Card>
          </aside>
        </div>
      )}

      {step === 2 && (
        <Card className="space-y-5">
          <CardHeader className="pb-0">
            <CardTitle>Event Details &amp; Permission Letter</CardTitle>
            <CardDescription>
              Provide official event details, optional weekly recurrence, and attach any PDF/PNG/JPG permission letter (max 5 MB).
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="bk-title">Event Title *</Label>
              <Input
                id="bk-title"
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                placeholder="e.g. Annual Tech Symposium 2026"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bk-type">Event Type</Label>
              <Input
                id="bk-type"
                value={draft.eventType}
                onChange={(e) => setDraft((d) => ({ ...d, eventType: e.target.value }))}
                placeholder="Seminar, Cultural, Workshop..."
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bk-attendance">
                Expected Attendance {venue ? `(max ${venue.capacity})` : ''}
              </Label>
              <Input
                id="bk-attendance"
                type="number"
                min={0}
                max={venue?.capacity ?? 100000}
                value={draft.expectedAttendance}
                onChange={(e) => setDraft((d) => ({ ...d, expectedAttendance: e.target.value }))}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bk-organiser">Organiser / Department / Club</Label>
              <Input
                id="bk-organiser"
                value={draft.organiser}
                onChange={(e) => setDraft((d) => ({ ...d, organiser: e.target.value }))}
                placeholder="e.g. IEEE Student Chapter"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bk-sponsor">
                Faculty Sponsor ID {meQuery.data.role === 'STUDENT' ? '*' : '(optional)'}
              </Label>
              <Input
                id="bk-sponsor"
                value={draft.sponsorId}
                onChange={(e) => setDraft((d) => ({ ...d, sponsorId: e.target.value }))}
                placeholder="Active FACULTY or HOD user UUID"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="bk-desc">Description</Label>
              <textarea
                id="bk-desc"
                rows={3}
                value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]"
                placeholder="Agenda, technical requirements, chief guest details..."
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bk-addons">Add-ons (optional, e.g. MIC:2,PROJECTOR:1)</Label>
              <Input
                id="bk-addons"
                value={draft.addonsRaw}
                onChange={(e) => setDraft((d) => ({ ...d, addonsRaw: e.target.value }))}
                placeholder="MIC:2,PROJECTOR:1"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 text-xs">
              <label className="flex items-center gap-2 font-medium text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={draft.recurring}
                  onChange={(e) => setDraft((d) => ({ ...d, recurring: e.target.checked }))}
                />
                <Repeat className="h-3.5 w-3.5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                <span>Repeat weekly at the same IST time</span>
              </label>
              {draft.recurring && (
                <div className="flex items-center gap-2 pt-1">
                  <Label htmlFor="bk-weeks" className="text-xs">Total weeks (2–12):</Label>
                  <Input
                    id="bk-weeks"
                    type="number"
                    min={2}
                    max={12}
                    value={draft.weeklyCount}
                    onChange={(e) => setDraft((d) => ({ ...d, weeklyCount: e.target.value }))}
                    className="h-8 w-20"
                  />
                </div>
              )}
            </div>

            <div className="space-y-2 rounded-xl border border-dashed border-[var(--line)] bg-[var(--surface)] p-4 md:col-span-2">
              <Label htmlFor="bk-letter" className="flex items-center gap-2">
                <FileUp className="h-4 w-4 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                Permission Letter (PDF / PNG / JPG, max 5 MB)
              </Label>
              <input
                id="bk-letter"
                type="file"
                accept="application/pdf,image/png,image/jpeg"
                disabled={uploadingDoc}
                onChange={(e) => void handleUploadLetter(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-[var(--muted)] file:mr-3 file:rounded-full file:border file:border-[var(--line)] file:bg-[var(--surface-glass)] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--ink)]"
              />
              {docUpload && (
                <p className="text-xs text-emerald-400">
                  Attached: {docUpload.fileName} (queued for ClamAV security scan)
                </p>
              )}
            </div>

            <div className="flex flex-wrap justify-between gap-3 pt-2 md:col-span-2">
              <Button type="button" variant="outline" onClick={handleReleaseHold}>
                Release hold &amp; change slot
              </Button>
              <Button
                type="button"
                onClick={() => {
                  if (validateDetailsStep()) setStep(3);
                }}
              >
                Review booking &amp; tariff
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 3 && hold && (
        <Card className="space-y-5">
          <CardHeader className="pb-0">
            <CardTitle>Review Your Booking</CardTitle>
            <CardDescription>Server-computed tariff and final confirmation before submitting for approval.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:grid-cols-2">
              <div>
                <p className="text-xs text-[var(--muted)]">Venue</p>
                <p className="font-medium">{venue?.name}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--muted)]">Time window (IST)</p>
                <p className="font-medium tabular-nums">
                  {selectedRange ? formatIstRangeLabel(selectedRange.start, selectedRange.end) : ''}
                </p>
              </div>
              <div>
                <p className="text-xs text-[var(--muted)]">Event title</p>
                <p className="font-medium">{draft.title}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--muted)]">Recurrence</p>
                <p className="font-medium">{draft.recurring ? `Weekly × ${draft.weeklyCount} weeks` : 'Single occurrence'}</p>
              </div>
            </div>

            {priceEstimate && (
              <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
                <p className="font-display text-sm font-semibold">Authoritative Server Price Breakdown</p>
                {priceEstimate.lines.map((line) => (
                  <div key={line.label} className="flex justify-between text-xs">
                    <span className="text-[var(--muted)]">{line.label}</span>
                    <span className="font-medium tabular-nums">{formatPaise(line.amountPaise)}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-[var(--line)] pt-2 text-sm font-semibold">
                  <span>Total tariff</span>
                  <span className="text-[var(--gold-ink)] tabular-nums">{formatPaise(priceEstimate.totalPaise)}</span>
                </div>
                {priceEstimate.depositPaise > 0 && (
                  <div className="flex justify-between text-xs text-[var(--muted)]">
                    <span>Security deposit</span>
                    <span className="tabular-nums">{formatPaise(priceEstimate.depositPaise)}</span>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-between gap-3">
              <Button type="button" variant="outline" onClick={() => setStep(2)}>
                Back to details
              </Button>
              <Button type="button" size="lg" disabled={submitting} onClick={handleSubmitBooking}>
                {submitting ? 'Submitting booking...' : 'Submit Booking'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 4 && createdBooking && (
        <Card className="space-y-4">
          <CardHeader className="pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Booking Submitted: {createdBooking.reference}</CardTitle>
              <StatusChip status={createdBooking.status} />
            </div>
            <CardDescription>{createdBooking.title}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-xs leading-relaxed text-[var(--muted)]">
              <p className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <ShieldAlert className="h-4 w-4 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                Payment &amp; Approval Next Steps
              </p>
              {depositBeforeApprovalFlag && createdBooking.depositPaise > 0 ? (
                <p>
                  This venue requires the security deposit ({formatPaise(createdBooking.depositPaise)}) before approval review begins. Complete your deposit payment to start the approval chain.
                </p>
              ) : (
                <p>
                  Payment normally happens <strong>after</strong> your faculty sponsor and venue approvers sign off. You will be notified as soon as your booking advances to payment or final confirmation.
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              {depositBeforeApprovalFlag && createdBooking.depositPaise > 0 && (
                <Button asChild size="lg">
                  <Link href={`/pay?bookingId=${encodeURIComponent(createdBooking.id)}`}>Pay deposit now</Link>
                </Button>
              )}
              <Button asChild variant={depositBeforeApprovalFlag ? 'outline' : 'primary'}>
                <Link href="/my-bookings">View my bookings</Link>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCreatedBooking(null);
                  setDraft(EMPTY_DRAFT);
                  setSelectedRange(null);
                  setStep(1);
                }}
              >
                Book another slot
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
