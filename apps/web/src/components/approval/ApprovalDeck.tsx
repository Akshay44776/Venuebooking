'use client';

import type { Booking } from '@sjbit/shared';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  RotateCcw,
  ShieldCheck,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSiteAsset } from '@/components/assets';
import { formatIstRangeLabel } from '@/components/calendar/calendar-slots';
import { StatusChip } from '@/components/status';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Label } from '@/components/ui';
import { formatPaise } from '@/components/venue/format';
import { useEffectsBudget } from '@/lib/effects';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';

export type ApprovalDecisionChoice = 'APPROVED' | 'REJECTED' | 'CHANGES';

export interface ApprovalTimelineEntry {
  id: string;
  stepOrder: number;
  decision: string;
  comment: string | null;
  approverName: string | null;
  decidedAt: string | null;
}

export interface ApprovalDocEntry {
  id: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  scanStatus: string;
  signedUrl?: string | null;
}

export interface ApprovalRequestItem {
  id: string;
  stepOrder: number;
  totalSteps: number;
  booking: Booking;
  venueName: string;
  requesterName: string;
  requestedAt: string;
  timeline?: ApprovalTimelineEntry[];
  documents?: ApprovalDocEntry[];
}

export interface ApprovalDecisionSubmission {
  decision: ApprovalDecisionChoice;
  comment?: string;
  applyToSeries?: boolean;
}

export interface ApprovalDeckProps {
  requests: readonly ApprovalRequestItem[];
  onDecision: (approvalId: string, payload: ApprovalDecisionSubmission) => Promise<void> | void;
  className?: string;
}

interface PendingAction {
  requestId: string;
  reference: string;
  payload: ApprovalDecisionSubmission;
  expiresAtMs: number;
}

const UNDO_WINDOW_MS = 5000;

function vibrateSoft(pattern: number | number[]) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}

/**
 * S12 - ApprovalDeck (wax seal card stack with swipe gestures, keyboard shortcuts A/R/C/Arrows/Z,
 * H1 flip face for request changes, 500ms wax-seal feedback, 5-second delayed-send undo, and detail panel).
 */
export function ApprovalDeck({ requests, onDecision, className }: ApprovalDeckProps) {
  const budget = useEffectsBudget();
  const slotH1 = useSiteAsset('H1');
  const slotGoldSeal = useSiteAsset('E4-gold');
  const slotCrimsonSeal = useSiteAsset('E4-crimson');

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [changesComment, setChangesComment] = useState('');
  const [applyToSeries, setApplyToSeries] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sealFlash, setSealFlash] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(5);
  const [submitting, setSubmitting] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const rejectTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const changesTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDecisionRef = useRef(onDecision);
  onDecisionRef.current = onDecision;

  useEffect(() => {
    if (index >= requests.length && requests.length > 0) {
      setIndex(requests.length - 1);
    } else if (requests.length === 0) {
      setIndex(0);
    }
  }, [requests.length, index]);

  const current = requests[index] ?? null;

  const clearPendingTimer = useCallback(() => {
    if (commitTimerRef.current) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
  }, []);

  // Brief rule: if page closes / unmounts while pending, nothing is sent to server.
  useEffect(() => () => clearPendingTimer(), [clearPendingTimer]);

  const commitPendingNow = useCallback(
    async (action: PendingAction) => {
      clearPendingTimer();
      setPending(null);
      setSubmitting(true);
      try {
        await onDecisionRef.current(action.requestId, action.payload);
        setAnnouncement(`Recorded ${action.payload.decision} for ${action.reference}`);
        setFlipped(false);
        setRejectOpen(false);
        setRejectReason('');
        setChangesComment('');
        setApplyToSeries(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to record approval decision';
        setFormError(msg);
        setAnnouncement(msg);
      } finally {
        setSubmitting(false);
      }
    },
    [clearPendingTimer],
  );

  // Tick remaining undo seconds while pending
  useEffect(() => {
    if (!pending) return;
    const updateSec = () => {
      const rem = Math.max(1, Math.ceil((pending.expiresAtMs - Date.now()) / 1000));
      setUndoSecondsLeft(rem);
    };
    updateSec();
    const id = setInterval(updateSec, 250);
    return () => clearInterval(id);
  }, [pending]);

  const queueDecision = useCallback(
    (payload: ApprovalDecisionSubmission) => {
      if (!current || pending || submitting) return;
      setFormError(null);

      if ((payload.decision === 'REJECTED' || payload.decision === 'CHANGES') && !payload.comment?.trim()) {
        const msg =
          payload.decision === 'REJECTED'
            ? 'Please enter a rejection reason before continuing.'
            : 'Please enter the required changes comment before submitting.';
        setFormError(msg);
        setAnnouncement(msg);
        return;
      }

      if (payload.decision === 'APPROVED') {
        vibrateSoft(18);
        setSealFlash('APPROVED');
        setTimeout(() => setSealFlash(null), 500);
      } else if (payload.decision === 'REJECTED') {
        vibrateSoft([20, 30, 20]);
        setSealFlash('REJECTED');
        setTimeout(() => setSealFlash(null), 500);
      } else {
        vibrateSoft(12);
      }

      const action: PendingAction = {
        requestId: current.id,
        reference: current.booking.reference,
        payload,
        expiresAtMs: Date.now() + UNDO_WINDOW_MS,
      };
      setPending(action);
      setUndoSecondsLeft(5);
      setAnnouncement(`${payload.decision} queued for ${current.booking.reference}. Press Z within 5 seconds to undo.`);

      clearPendingTimer();
      commitTimerRef.current = setTimeout(() => {
        void commitPendingNow(action);
      }, UNDO_WINDOW_MS);
    },
    [current, pending, submitting, clearPendingTimer, commitPendingNow],
  );

  const handleUndo = useCallback(() => {
    if (!pending) return;
    clearPendingTimer();
    const ref = pending.reference;
    setPending(null);
    setSealFlash(null);
    setAnnouncement(`Decision undone for ${ref}`);
  }, [pending, clearPendingTimer]);

  const openRejectPrompt = useCallback(() => {
    if (!current || pending) return;
    setFlipped(false);
    setRejectOpen(true);
    setFormError(null);
    setAnnouncement('Enter a rejection reason and confirm.');
    requestAnimationFrame(() => rejectTextareaRef.current?.focus());
  }, [current, pending]);

  const openChangesFlip = useCallback(() => {
    if (!current || pending) return;
    setRejectOpen(false);
    setFlipped((v) => {
      const next = !v;
      if (next) {
        requestAnimationFrame(() => changesTextareaRef.current?.focus());
      }
      return next;
    });
    setFormError(null);
  }, [current, pending]);

  const goPrev = useCallback(() => {
    if (pending || index <= 0) return;
    setIndex((i) => Math.max(0, i - 1));
    setFlipped(false);
    setRejectOpen(false);
    setFormError(null);
  }, [pending, index]);

  const goNext = useCallback(() => {
    if (pending || index >= requests.length - 1) return;
    setIndex((i) => Math.min(requests.length - 1, i + 1));
    setFlipped(false);
    setRejectOpen(false);
    setFormError(null);
  }, [pending, index, requests.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable);

      if (e.key.toLowerCase() === 'z' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (pending) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (inEditable || !current) return;

      const key = e.key.toLowerCase();
      if (key === 'a') {
        e.preventDefault();
        queueDecision({
          decision: 'APPROVED',
          ...(current.booking.seriesId && applyToSeries ? { applyToSeries: true } : {}),
        });
      } else if (key === 'r') {
        e.preventDefault();
        openRejectPrompt();
      } else if (key === 'c') {
        e.preventDefault();
        openChangesFlip();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, current, applyToSeries, handleUndo, queueDecision, openRejectPrompt, openChangesFlip, goPrev, goNext]);

  const timeRangeLabel = useMemo(
    () => (current ? formatIstRangeLabel(current.booking.time.start, current.booking.time.end) : ''),
    [current],
  );

  if (!current) {
    return null;
  }

  const isStatic = budget === 'static';
  const durationMinutes = Math.max(
    1,
    Math.round((Date.parse(current.booking.time.end) - Date.parse(current.booking.time.start)) / 60_000),
  );

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
        <div className="flex items-center gap-2">
          <Badge variant="gold">
            Card {index + 1} of {requests.length}
          </Badge>
          <span>Shortcuts: A Approve · R Reject · C Changes · ←/→ Navigate · Z Undo</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={goPrev}
            disabled={index === 0 || Boolean(pending)}
            aria-label="Previous approval card"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={goNext}
            disabled={index >= requests.length - 1 || Boolean(pending)}
            aria-label="Next approval card"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {pending && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,var(--surface))] px-4 py-3 text-sm"
        >
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
            <span>
              <strong>{pending.payload.decision}</strong> pending for{' '}
              <span className="font-mono text-xs">{pending.reference}</span> — sending in{' '}
              <span className="tabular-nums font-semibold">{undoSecondsLeft}s</span>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleUndo}>
              <Undo2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Undo (Z)
            </Button>
            <Button type="button" size="sm" onClick={() => void commitPendingNow(pending)}>
              Send now
            </Button>
          </div>
        </div>
      )}

      {formError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_14%,var(--surface))] px-4 py-2.5 text-sm text-[var(--ink)]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Card Stack + Gestures / Flip / Wax Seal */}
        <div className="relative lg:col-span-7">
          {requests.length > index + 1 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-4 top-3 -bottom-2 rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] opacity-45"
            />
          )}

          <motion.div
            key={`${current.id}:${flipped ? 'back' : 'front'}`}
            drag={isStatic || flipped || rejectOpen || pending ? false : 'x'}
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.3}
            onDragEnd={(_, info) => {
              if (info.offset.x > 90) {
                queueDecision({
                  decision: 'APPROVED',
                  ...(current.booking.seriesId && applyToSeries ? { applyToSeries: true } : {}),
                });
              } else if (info.offset.x < -90) {
                openRejectPrompt();
              }
            }}
            transition={springs.snappy}
            className="relative"
          >
            <Card className="relative overflow-hidden border-[color-mix(in_srgb,var(--gold)_32%,var(--line))]">
              {/* Back-face decorative H1 layer when flipped */}
              {flipped && slotH1.entry?.url && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-15">
                  <Image src={slotH1.entry.url} alt="" fill sizes="(max-width: 768px) 100vw, 520px" className="object-cover" />
                </div>
              )}

              {/* One-shot 500ms Gold or Crimson wax seal stamp */}
              {sealFlash && (
                <div
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute inset-0 z-20 flex items-center justify-center backdrop-blur-[2px]',
                    sealFlash === 'APPROVED'
                      ? 'bg-[color-mix(in_srgb,var(--gold)_18%,transparent)]'
                      : 'bg-[color-mix(in_srgb,var(--crimson)_22%,transparent)]',
                  )}
                >
                  <div
                    className={cn(
                      'flex h-28 w-28 flex-col items-center justify-center rounded-full border-4 shadow-2xl',
                      sealFlash === 'APPROVED'
                        ? 'border-[var(--gold)] bg-[#2c210b] text-[var(--gold-2)]'
                        : 'border-[var(--crimson)] bg-[#2b0c0a] text-[#ff9f98]',
                    )}
                  >
                    {sealFlash === 'APPROVED' && slotGoldSeal.entry?.url ? (
                      <Image src={slotGoldSeal.entry.url} alt="" width={72} height={72} className="rounded-full object-cover" />
                    ) : sealFlash === 'REJECTED' && slotCrimsonSeal.entry?.url ? (
                      <Image src={slotCrimsonSeal.entry.url} alt="" width={72} height={72} className="rounded-full object-cover" />
                    ) : (
                      <>
                        {sealFlash === 'APPROVED' ? (
                          <ShieldCheck className="h-9 w-9" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <X className="h-9 w-9" strokeWidth={2} aria-hidden="true" />
                        )}
                        <span className="mt-1 text-[10px] font-bold tracking-widest uppercase">
                          {sealFlash === 'APPROVED' ? 'Approved' : 'Rejected'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}

              {!flipped ? (
                <>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="gold" className="font-mono">
                        {current.booking.reference}
                      </Badge>
                      <div className="flex items-center gap-2">
                        <Badge variant="muted">
                          Step {current.stepOrder} of {current.totalSteps}
                        </Badge>
                        <StatusChip status={current.booking.status} />
                      </div>
                    </div>
                    <CardTitle className="pt-2 text-2xl">{current.booking.title}</CardTitle>
                    <CardDescription>
                      Requested by <strong className="text-[var(--ink)]">{current.requesterName}</strong> · {current.venueName}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-5">
                    <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-sm sm:grid-cols-2">
                      <div className="flex items-start gap-2.5">
                        <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                        <div>
                          <p className="text-xs text-[var(--muted)]">Schedule (IST)</p>
                          <p className="font-medium tabular-nums">{timeRangeLabel}</p>
                          <p className="text-xs text-[var(--muted)] tabular-nums">{durationMinutes} minutes</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <Users className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                        <div>
                          <p className="text-xs text-[var(--muted)]">Organiser & Attendance</p>
                          <p className="font-medium">{current.booking.organiser || 'Campus organiser'}</p>
                          <p className="text-xs text-[var(--muted)] tabular-nums">
                            {current.booking.expectedAttendance !== null
                              ? `${current.booking.expectedAttendance} expected`
                              : 'Attendance unspecified'}
                          </p>
                        </div>
                      </div>
                    </div>

                    {current.booking.seriesId && (
                      <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 text-xs">
                        <input
                          type="checkbox"
                          checked={applyToSeries}
                          onChange={(e) => setApplyToSeries(e.target.checked)}
                          className="h-4 w-4 accent-[var(--gold)]"
                        />
                        <span>Apply decision to all pending occurrences in this recurring series</span>
                      </label>
                    )}

                    {rejectOpen && (
                      <div className="space-y-2.5 rounded-xl border border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_8%,var(--surface))] p-4">
                        <Label htmlFor="reject-reason-input">Rejection Reason (required)</Label>
                        <textarea
                          ref={rejectTextareaRef}
                          id="reject-reason-input"
                          rows={3}
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Explain why this booking request is being rejected..."
                          className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--crimson)]"
                        />
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button type="button" variant="outline" size="sm" onClick={() => setRejectOpen(false)}>
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="border-[var(--crimson)] bg-[var(--crimson)] text-white hover:opacity-90"
                            onClick={() =>
                              queueDecision({
                                decision: 'REJECTED',
                                comment: rejectReason.trim(),
                                ...(current.booking.seriesId && applyToSeries ? { applyToSeries: true } : {}),
                              })
                            }
                          >
                            Confirm Rejection
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Visible action controls matching swipe & keyboard gestures */}
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <Button
                        type="button"
                        size="lg"
                        disabled={Boolean(pending) || submitting}
                        onClick={() =>
                          queueDecision({
                            decision: 'APPROVED',
                            ...(current.booking.seriesId && applyToSeries ? { applyToSeries: true } : {}),
                          })
                        }
                        className="flex-1 min-w-[140px]"
                      >
                        <Check className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                        Approve (A)
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        disabled={Boolean(pending) || submitting}
                        onClick={openChangesFlip}
                      >
                        <RotateCcw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                        Request Changes (C)
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        disabled={Boolean(pending) || submitting}
                        onClick={openRejectPrompt}
                        className="border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_14%,transparent)] text-[var(--ink)] hover:bg-[color-mix(in_srgb,var(--crimson)_24%,transparent)]"
                      >
                        <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                        Reject (R)
                      </Button>
                    </div>
                  </CardContent>
                </>
              ) : (
                <>
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="gold">Back of Card · Request Changes</Badge>
                      <Button type="button" variant="outline" size="sm" onClick={() => setFlipped(false)}>
                        Flip to front
                      </Button>
                    </div>
                    <CardTitle className="pt-2 text-xl">{current.booking.title}</CardTitle>
                    <CardDescription>
                      Requester keeps the slot for 72 hours to revise and resubmit, which restarts the approval chain.
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="relative z-10 space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="changes-comment-input">Required Changes Comment *</Label>
                      <textarea
                        ref={changesTextareaRef}
                        id="changes-comment-input"
                        rows={4}
                        value={changesComment}
                        onChange={(e) => setChangesComment(e.target.value)}
                        placeholder="Specify what updates, timing changes, or permission documents the requester must provide..."
                        className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]"
                      />
                    </div>

                    <div className="flex flex-wrap justify-between gap-2">
                      <Button type="button" variant="outline" onClick={() => setFlipped(false)}>
                        Back
                      </Button>
                      <Button
                        type="button"
                        disabled={Boolean(pending) || submitting}
                        onClick={() =>
                          queueDecision({
                            decision: 'CHANGES',
                            comment: changesComment.trim(),
                            ...(current.booking.seriesId && applyToSeries ? { applyToSeries: true } : {}),
                          })
                        }
                      >
                        Send Change Request
                      </Button>
                    </div>
                  </CardContent>
                </>
              )}
            </Card>
          </motion.div>
        </div>

        {/* Side Panel: Request Details, Permission Letter Preview & Timeline */}
        <aside aria-label="Request details and history" className="space-y-4 lg:col-span-5">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-lg">Request Side Panel</CardTitle>
              <CardDescription>Full event summary, tariff &amp; permission document verification.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="space-y-1">
                <p className="text-xs text-[var(--muted)]">Event Description</p>
                <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 text-xs leading-relaxed">
                  {current.booking.description || 'No additional description submitted.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 text-xs">
                <div>
                  <p className="text-[var(--muted)]">Venue Fee</p>
                  <p className="font-semibold text-[var(--gold-ink)] tabular-nums">
                    {current.booking.pricePaise > 0 ? formatPaise(current.booking.pricePaise) : 'Free / Zero Tariff'}
                  </p>
                </div>
                <div>
                  <p className="text-[var(--muted)]">Security Deposit</p>
                  <p className="font-semibold tabular-nums">
                    {current.booking.depositPaise > 0 ? formatPaise(current.booking.depositPaise) : 'None'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
                  <FileText className="h-3.5 w-3.5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
                  Permission Letter Preview
                </p>
                {current.documents && current.documents.length > 0 ? (
                  <ul className="space-y-2">
                    {current.documents.map((doc) => (
                      <li
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs"
                      >
                        <span className="truncate font-medium">{doc.originalName}</span>
                        {doc.signedUrl && doc.scanStatus === 'CLEAN' ? (
                          <a
                            href={doc.signedUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="shrink-0 font-semibold text-[var(--gold-ink)] underline"
                          >
                            Open ({doc.scanStatus})
                          </a>
                        ) : (
                          <Badge variant={doc.scanStatus === 'CLEAN' ? 'emerald' : 'muted'}>{doc.scanStatus}</Badge>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-xl border border-dashed border-[var(--line)] p-3 text-xs text-[var(--muted)]">
                    Signed permission-letter downloads require the Phase 2 download contract endpoint once merged.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[var(--muted)]">Approval Chain Timeline</p>
                {current.timeline && current.timeline.length > 0 ? (
                  <ol className="space-y-2 text-xs">
                    {current.timeline.map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2"
                      >
                        <span>
                          Step {t.stepOrder} · {t.approverName || 'Assigned approver'}
                        </span>
                        <Badge variant={t.decision === 'APPROVED' ? 'emerald' : 'muted'}>{t.decision}</Badge>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--muted)]">
                    Current step: <strong>{current.stepOrder}</strong> of <strong>{current.totalSteps}</strong> · Queued{' '}
                    <span className="tabular-nums">{new Date(current.requestedAt).toLocaleString('en-IN')}</span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>

      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
