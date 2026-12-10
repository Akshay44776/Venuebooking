'use client';

import { motion } from 'framer-motion';
import { Bell, Clock } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui';
import { useEffectsBudget } from '@/lib/effects';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { formatIstRangeLabel, isContiguousRangeFree, type DaySlotRow } from './calendar-slots';

export interface SlotGridProps {
  slots: readonly DaySlotRow[];
  selectedRange?: { start: string; end: string } | null;
  onSelectRange?: (range: { start: string; end: string }) => void;
  minMinutes?: number;
  maxMinutes?: number;
  conflictSignal?: number;
  onJoinWaitlist?: (slot: { start: string; end: string }) => void;
  className?: string;
}

/**
 * S8 - SlotGrid (30-min day rows with pointer drag-select, ARIA grid + keyboard navigation,
 * animated layout summary card, and 300ms crimson flash on 409 slot-taken).
 */
export function SlotGrid({
  slots,
  selectedRange,
  onSelectRange,
  minMinutes = 30,
  maxMinutes = 480,
  conflictSignal = 0,
  onJoinWaitlist,
  className,
}: SlotGridProps) {
  const budget = useEffectsBudget();
  const [dragAnchor, setDragAnchor] = useState<number | null>(null);
  const [dragCurrent, setDragCurrent] = useState<number | null>(null);
  const [keyboardStart, setKeyboardStart] = useState<number | null>(null);
  const [focusedIdx, setFocusedIdx] = useState<number>(0);
  const [flashing, setFlashing] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (conflictSignal <= 0) return;
    setFlashing(true);
    setAnnouncement('Slot just taken');
    const id = setTimeout(() => setFlashing(false), 300);
    return () => clearTimeout(id);
  }, [conflictSignal]);

  const activeIndices = useMemo(() => {
    if (dragAnchor !== null && dragCurrent !== null) {
      return { lo: Math.min(dragAnchor, dragCurrent), hi: Math.max(dragAnchor, dragCurrent) };
    }
    if (!selectedRange) return null;
    const lo = slots.findIndex((s) => s.start === selectedRange.start);
    const hi = slots.findIndex((s) => s.end === selectedRange.end);
    if (lo === -1 || hi === -1 || hi < lo) return null;
    return { lo, hi };
  }, [dragAnchor, dragCurrent, selectedRange, slots]);

  const commitIndices = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (!isContiguousRangeFree(slots, lo, hi)) {
      setAnnouncement('Selection includes unavailable slots.');
      return;
    }
    const startRow = slots[lo];
    const endRow = slots[hi];
    if (!startRow || !endRow) return;
    const durationMin = (hi - lo + 1) * 30;
    if (durationMin < minMinutes) {
      setAnnouncement(`Minimum booking duration is ${minMinutes} minutes.`);
      return;
    }
    if (durationMin > maxMinutes) {
      setAnnouncement(`Maximum booking duration is ${maxMinutes} minutes.`);
      return;
    }
    const next = { start: startRow.start, end: endRow.end };
    onSelectRange?.(next);
    setAnnouncement(`Selected ${formatIstRangeLabel(next.start, next.end)} (${durationMin} minutes)`);
  };

  useEffect(() => {
    if (dragAnchor === null) return;
    const finishDrag = () => {
      if (dragAnchor !== null && dragCurrent !== null) {
        if (dragAnchor === dragCurrent) {
          // Single click expands to at least minMinutes when contiguous free
          const neededRows = Math.max(1, Math.ceil(minMinutes / 30));
          const candidateEnd = Math.min(slots.length - 1, dragAnchor + neededRows - 1);
          if (isContiguousRangeFree(slots, dragAnchor, candidateEnd)) {
            commitIndices(dragAnchor, candidateEnd);
          } else {
            commitIndices(dragAnchor, dragAnchor);
          }
        } else {
          commitIndices(dragAnchor, dragCurrent);
        }
      }
      setDragAnchor(null);
      setDragCurrent(null);
    };
    window.addEventListener('pointerup', finishDrag);
    return () => window.removeEventListener('pointerup', finishDrag);
  });

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = Math.min(slots.length - 1, idx + 1);
      setFocusedIdx(next);
      rowRefs.current[next]?.focus();
      if (keyboardStart !== null && isContiguousRangeFree(slots, keyboardStart, next)) {
        setDragAnchor(keyboardStart);
        setDragCurrent(next);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = Math.max(0, idx - 1);
      setFocusedIdx(prev);
      rowRefs.current[prev]?.focus();
      if (keyboardStart !== null && isContiguousRangeFree(slots, keyboardStart, prev)) {
        setDragAnchor(keyboardStart);
        setDragCurrent(prev);
      }
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      const slot = slots[idx];
      if (slot?.state !== 'free') return;
      if (keyboardStart === null) {
        setKeyboardStart(idx);
        setDragAnchor(idx);
        setDragCurrent(idx);
        setAnnouncement(`Selection started at ${slot.shortStart}. Press arrows then Space or Enter to confirm end.`);
      } else {
        commitIndices(keyboardStart, idx);
        setKeyboardStart(null);
        setDragAnchor(null);
        setDragCurrent(null);
      }
    } else if (e.key === 'Escape') {
      setKeyboardStart(null);
      setDragAnchor(null);
      setDragCurrent(null);
    }
  };

  return (
    <div className={cn('space-y-3', className)}>
      <div
        data-conflict={flashing ? 'true' : undefined}
        className={cn(
          'max-h-96 overflow-y-auto rounded-xl border p-2.5 transition-colors duration-200',
          flashing
            ? 'border-[var(--crimson)] bg-[color-mix(in_srgb,var(--crimson)_20%,var(--surface))]'
            : 'border-[var(--line)] bg-[var(--surface)]',
        )}
      >
        <table aria-label="Time slots in Asia/Kolkata" className="w-full border-collapse">
          <tbody className="block space-y-1.5">
            {slots.map((slot) => {
              const isSelected = Boolean(activeIndices && slot.index >= activeIndices.lo && slot.index <= activeIndices.hi);
              const isFree = slot.state === 'free';
              const stateStyle =
                slot.state === 'free'
                  ? isSelected
                    ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_24%,transparent)] text-[var(--ink)] shadow-[0_0_0_1px_var(--gold)]'
                    : 'border-emerald-500/45 bg-[color-mix(in_srgb,#2FBF8F_8%,transparent)] text-[var(--ink)] hover:border-[var(--gold)] hover:shadow-[0_0_14px_-4px_rgba(212,166,74,0.45)]'
                  : slot.state === 'held'
                    ? 'border-[color-mix(in_srgb,var(--gold)_50%,transparent)] bg-[repeating-linear-gradient(135deg,rgba(212,166,74,0.14),rgba(212,166,74,0.14)_6px,transparent_6px,transparent_12px)] text-[var(--gold-ink)]'
                    : slot.state === 'booked'
                      ? 'border-[color-mix(in_srgb,var(--crimson)_40%,transparent)] bg-[color-mix(in_srgb,var(--crimson)_12%,transparent)] text-[var(--muted)]'
                      : 'border-[var(--line)] bg-[repeating-linear-gradient(45deg,rgba(154,161,189,0.14),rgba(154,161,189,0.14)_5px,transparent_5px,transparent_10px)] text-[var(--muted)]';

              return (
                <tr key={slot.start} className="block">
                  <td className="flex items-center gap-2 p-0">
                    <button
                      ref={(el) => {
                        rowRefs.current[slot.index] = el;
                      }}
                      type="button"
                      tabIndex={slot.index === focusedIdx ? 0 : -1}
                      aria-pressed={isSelected}
                      aria-disabled={!isFree}
                      title={
                        slot.state === 'booked'
                          ? 'Booked slot — join waitlist to be notified if released'
                          : slot.state === 'blackout'
                            ? 'Maintenance / institutional blackout'
                            : undefined
                      }
                      onPointerDown={() => {
                        if (!isFree) return;
                        setFocusedIdx(slot.index);
                        setKeyboardStart(null);
                        setDragAnchor(slot.index);
                        setDragCurrent(slot.index);
                      }}
                      onPointerEnter={() => {
                        if (dragAnchor !== null && isContiguousRangeFree(slots, dragAnchor, slot.index)) {
                          setDragCurrent(slot.index);
                        }
                      }}
                      onKeyDown={(e) => handleKeyDown(slot.index, e)}
                      className={cn(
                        'flex flex-1 items-center justify-between rounded-lg border px-3 py-2 text-xs transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--gold-ink)]',
                        isFree ? 'cursor-pointer select-none' : 'cursor-not-allowed opacity-85',
                        stateStyle,
                      )}
                    >
                      <span className="font-medium tabular-nums">{slot.label}</span>
                      <span className="text-[11px] uppercase tracking-wider">
                        {isSelected ? 'Selected' : slot.state === 'free' ? 'Available' : slot.state}
                      </span>
                    </button>

                    {slot.state === 'booked' && onJoinWaitlist && (
                      <button
                        type="button"
                        onClick={() => onJoinWaitlist({ start: slot.start, end: slot.end })}
                        aria-label={`Join waitlist for ${slot.label}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-glass)] px-2.5 py-2 text-[11px] font-medium text-[var(--gold-ink)] hover:border-[var(--gold)] focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]"
                      >
                        <Bell className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                        <span>Waitlist</span>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selectedRange && (
        <motion.div
          layoutId={budget === 'static' ? undefined : 'slot-selection-summary'}
          transition={springs.snappy}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[color-mix(in_srgb,var(--gold)_50%,var(--line))] bg-[color-mix(in_srgb,var(--gold)_10%,var(--surface))] px-3.5 py-2.5 text-xs"
        >
          <div className="flex items-center gap-2 font-medium text-[var(--ink)]">
            <Clock className="h-3.5 w-3.5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
            <span className="tabular-nums">{formatIstRangeLabel(selectedRange.start, selectedRange.end)}</span>
          </div>
          <Badge variant="gold" className="tabular-nums">
            {Math.round((Date.parse(selectedRange.end) - Date.parse(selectedRange.start)) / 60_000)} min
          </Badge>
        </motion.div>
      )}

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
