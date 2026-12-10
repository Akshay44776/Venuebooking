import type { PriceEstimate } from '@sjbit/shared';
import { ApiException } from '../../common/errors';

export type PriceLineItem = PriceEstimate['lines'][number];

export type PricingAppliesTo = 'INTERNAL' | 'EXTERNAL';
export type PricingDayType = 'ANY' | 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY';
export type PricingUnit = 'HOUR' | 'SESSION';

export interface VenuePricingBase {
  id: string;
  basePricePaise: number;
  depositPaise: number;
  depositBeforeApproval: boolean;
}

export interface PricingRuleRecord {
  appliesTo: PricingAppliesTo;
  dayType: PricingDayType;
  unit: PricingUnit;
  amountPaise: number;
  addonCode: string | null;
  validFrom: string; // YYYY-MM-DD
  validTo: string | null;
}

export interface AddonInput {
  code: string;
  quantity: number;
}

const IST_OFFSET_MS = 330 * 60_000;

/** Converts a UTC instant to YYYY-MM-DD and day-of-week (0=Sun..6=Sat) in Asia/Kolkata. */
export function toIstDateParts(isoUtc: string): { date: string; dayOfWeek: number } {
  const istMs = Date.parse(isoUtc) + IST_OFFSET_MS;
  const d = new Date(istMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return { date: `${year}-${month}-${day}`, dayOfWeek: d.getUTCDay() };
}

export function isWeekendIst(isoUtc: string): boolean {
  const { dayOfWeek } = toIstDateParts(isoUtc);
  return dayOfWeek === 0 || dayOfWeek === 6;
}

function isRuleActiveOnDate(rule: PricingRuleRecord, dateYmd: string): boolean {
  if (rule.validFrom > dateYmd) return false;
  if (rule.validTo !== null && rule.validTo < dateYmd) return false;
  return true;
}

function pickBestRule(
  rules: readonly PricingRuleRecord[],
  audience: PricingAppliesTo,
  targetDayType: 'WEEKDAY' | 'WEEKEND',
  addonCode: string | null,
  dateYmd: string,
): PricingRuleRecord | null {
  const matching = rules.filter((r) => {
    const codeMatch = addonCode === null ? r.addonCode === null : r.addonCode?.toUpperCase() === addonCode.toUpperCase();
    return codeMatch && isRuleActiveOnDate(r, dateYmd);
  });

  // Priority: exact audience + exact dayType -> exact audience + ANY -> ANY fallback
  const rank = (r: PricingRuleRecord): number => {
    let score = 0;
    if (r.appliesTo === audience) score += 10;
    else if (r.appliesTo !== 'INTERNAL') return -1;
    if (r.dayType === targetDayType) score += 4;
    else if (r.dayType === 'ANY') score += 2;
    else return -1;
    return score;
  };

  let best: PricingRuleRecord | null = null;
  let bestScore = -1;
  for (const r of matching) {
    const s = rank(r);
    if (s > bestScore) {
      bestScore = s;
      best = r;
    }
  }
  return best;
}

/**
 * Pure server-side pricing engine. All money calculations stay in integer paise.
 */
export function computePricingEstimate(input: {
  venue: VenuePricingBase;
  rules: readonly PricingRuleRecord[];
  start: string;
  end: string;
  addons?: readonly AddonInput[];
  audience?: PricingAppliesTo;
  gstPercent?: number;
}): PriceEstimate {
  const startMs = Date.parse(input.start);
  const endMs = Date.parse(input.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new ApiException('VALIDATION_FAILED', 'End time must be after start time', [
      { path: 'query.end', message: 'Invalid range' },
    ]);
  }

  const durationMinutes = Math.ceil((endMs - startMs) / 60_000);
  const billableHours = Math.max(1, Math.ceil(durationMinutes / 60));
  const { date } = toIstDateParts(input.start);
  const dayType = isWeekendIst(input.start) ? 'WEEKEND' : 'WEEKDAY';
  const audience = input.audience ?? 'INTERNAL';

  const lines: PriceLineItem[] = [];

  const hireRule = pickBestRule(input.rules, audience, dayType, null, date);
  if (hireRule) {
    const amountPaise = hireRule.unit === 'HOUR' ? hireRule.amountPaise * billableHours : hireRule.amountPaise;
    const unitLabel = hireRule.unit === 'HOUR' ? `${billableHours} hr${billableHours === 1 ? '' : 's'}` : 'session';
    lines.push({ label: `Venue tariff (${unitLabel})`, amountPaise });
  } else {
    lines.push({
      label: input.venue.basePricePaise === 0 ? 'Base venue tariff [CONFIRM]' : 'Base venue tariff',
      amountPaise: input.venue.basePricePaise,
    });
  }

  // Optional automatic cleaning fee rule when configured on the venue
  const cleaningRule = pickBestRule(input.rules, audience, dayType, 'CLEANING', date);
  if (cleaningRule && cleaningRule.amountPaise > 0) {
    lines.push({ label: 'Cleaning fee', amountPaise: cleaningRule.amountPaise });
  }

  for (const addon of input.addons ?? []) {
    const code = addon.code.trim().toUpperCase();
    if (!code || code === 'CLEANING') continue;
    const addonRule = pickBestRule(input.rules, audience, dayType, code, date);
    if (!addonRule) {
      throw new ApiException('VALIDATION_FAILED', `Unknown add-on code: ${addon.code}`, [
        { path: 'addons', message: `Unsupported add-on ${addon.code}` },
      ]);
    }
    const qty = Math.max(1, Math.trunc(addon.quantity));
    const amountPaise =
      addonRule.unit === 'HOUR' ? addonRule.amountPaise * qty * billableHours : addonRule.amountPaise * qty;
    lines.push({
      label: `Add-on: ${code} × ${qty}`,
      amountPaise,
    });
  }

  const subtotalPaise = lines.reduce((sum, l) => sum + l.amountPaise, 0);
  const gstPercent = input.gstPercent ?? 0;
  if (gstPercent > 0 && subtotalPaise > 0) {
    const gstPaise = Math.round((subtotalPaise * gstPercent) / 100);
    if (gstPaise > 0) {
      lines.push({ label: `GST (${gstPercent}%) [CONFIRM]`, amountPaise: gstPaise });
    }
  }

  const totalPaise = lines.reduce((sum, l) => sum + l.amountPaise, 0);
  return {
    lines,
    totalPaise,
    depositPaise: input.venue.depositPaise,
    depositBeforeApproval: input.venue.depositBeforeApproval,
  };
}

/** Parses optional `addons` query param (JSON array or comma-separated `CODE:QTY` pairs). */
export function parseAddonsParam(raw: string | undefined): AddonInput[] {
  if (!raw || raw.trim().length === 0) return [];
  const trimmed = raw.trim();
  const isValidCode = (code: string): boolean => /^[A-Za-z0-9_-]{1,32}$/.test(code);
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!Array.isArray(parsed)) throw new Error('expected array');
      return parsed.map((item) => {
        if (!item || typeof item !== 'object') throw new Error('invalid addon');
        const code = String((item as { code?: unknown }).code ?? '').trim();
        const quantity = Number((item as { quantity?: unknown }).quantity ?? 1);
        if (!isValidCode(code) || !Number.isInteger(quantity) || quantity <= 0 || quantity > 1000) {
          throw new Error('invalid item');
        }
        return { code, quantity };
      });
    } catch {
      throw new ApiException('VALIDATION_FAILED', 'Invalid addons filter', [{ path: 'query.addons', message: 'Invalid JSON array' }]);
    }
  }
  if (trimmed.startsWith('{')) {
    throw new ApiException('VALIDATION_FAILED', 'Invalid addons filter', [{ path: 'query.addons', message: 'Invalid JSON array' }]);
  }
  return trimmed.split(',').filter(Boolean).map((part) => {
    const segments = part.split(':');
    if (segments.length > 2) {
      throw new ApiException('VALIDATION_FAILED', 'Invalid addons filter', [{ path: 'query.addons', message: 'Expected CODE:QTY' }]);
    }
    const [codeRaw, qtyRaw] = segments;
    const code = (codeRaw ?? '').trim();
    const quantity = qtyRaw !== undefined ? Number(qtyRaw) : 1;
    if (!isValidCode(code) || !Number.isInteger(quantity) || quantity <= 0 || quantity > 1000) {
      throw new ApiException('VALIDATION_FAILED', 'Invalid addons filter', [{ path: 'query.addons', message: 'Expected CODE:QTY' }]);
    }
    return { code, quantity };
  });
}
