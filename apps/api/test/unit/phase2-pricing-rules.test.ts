import { describe, expect, it } from 'vitest';
import { ApiException } from '../../src/common/errors';
import {
  computePricingEstimate,
  isWeekendIst,
  parseAddonsParam,
  toIstDateParts,
  type PricingRuleRecord,
  type VenuePricingBase,
} from '../../src/modules/pricing/pricing-rules';

const VENUE: VenuePricingBase = {
  id: 'venue-1',
  basePricePaise: 500_000,
  depositPaise: 150_000,
  depositBeforeApproval: true,
};

const RULES: PricingRuleRecord[] = [
  {
    appliesTo: 'INTERNAL',
    dayType: 'WEEKDAY',
    unit: 'HOUR',
    amountPaise: 100_000,
    addonCode: null,
    validFrom: '2026-01-01',
    validTo: null,
  },
  {
    appliesTo: 'INTERNAL',
    dayType: 'WEEKEND',
    unit: 'SESSION',
    amountPaise: 450_000,
    addonCode: null,
    validFrom: '2026-01-01',
    validTo: null,
  },
  {
    appliesTo: 'EXTERNAL',
    dayType: 'ANY',
    unit: 'HOUR',
    amountPaise: 250_000,
    addonCode: null,
    validFrom: '2026-01-01',
    validTo: null,
  },
  {
    appliesTo: 'INTERNAL',
    dayType: 'ANY',
    unit: 'SESSION',
    amountPaise: 50_000,
    addonCode: 'CLEANING',
    validFrom: '2026-01-01',
    validTo: null,
  },
  {
    appliesTo: 'INTERNAL',
    dayType: 'ANY',
    unit: 'HOUR',
    amountPaise: 25_000,
    addonCode: 'PROJECTOR',
    validFrom: '2026-01-01',
    validTo: null,
  },
  {
    appliesTo: 'INTERNAL',
    dayType: 'ANY',
    unit: 'SESSION',
    amountPaise: 40_000,
    addonCode: 'SOUND',
    validFrom: '2026-01-01',
    validTo: null,
  },
];

describe('Phase 2 pricing rules (integer paise)', () => {
  it('converts UTC near midnight into Asia/Kolkata date & weekend boundary', () => {
    // 2026-10-16T19:00:00.000Z is Friday UTC, but Saturday 2026-10-17 00:30 IST
    const satEarlyIst = '2026-10-16T19:00:00.000Z';
    expect(toIstDateParts(satEarlyIst)).toEqual({ date: '2026-10-17', dayOfWeek: 6 });
    expect(isWeekendIst(satEarlyIst)).toBe(true);

    // 2026-10-18T19:00:00.000Z is Sunday UTC, but Monday 2026-10-19 00:30 IST
    const monEarlyIst = '2026-10-18T19:00:00.000Z';
    expect(toIstDateParts(monEarlyIst)).toEqual({ date: '2026-10-19', dayOfWeek: 1 });
    expect(isWeekendIst(monEarlyIst)).toBe(false);
  });

  it('computes hourly weekday tariff + cleaning + hourly/session add-ons + optional GST cleanly in paise', () => {
    // Monday 2026-10-19 09:00..11:30 IST -> 150 mins -> ceiling 3 billable hours
    const res = computePricingEstimate({
      venue: VENUE,
      rules: RULES,
      start: '2026-10-19T03:30:00.000Z',
      end: '2026-10-19T06:00:00.000Z',
      addons: [
        { code: 'PROJECTOR', quantity: 2 },
        { code: 'SOUND', quantity: 1 },
      ],
      audience: 'INTERNAL',
      gstPercent: 18,
    });

    // Hire: 100_000 * 3 = 300_000
    // Cleaning: 50_000
    // PROJECTOR (HOUR): 25_000 * 2 * 3 = 150_000
    // SOUND (SESSION): 40_000 * 1 = 40_000
    // Subtotal: 540_000; 18% GST = 97_200 -> Total: 637_200
    expect(res.totalPaise).toBe(637_200);
    expect(res.depositPaise).toBe(150_000);
    expect(res.depositBeforeApproval).toBe(true);
    expect(res.lines.map((l) => l.amountPaise)).toEqual([300_000, 50_000, 150_000, 40_000, 97_200]);
  });

  it('selects EXTERNAL audience override and falls back cleanly when rule matches no date window', () => {
    const res = computePricingEstimate({
      venue: VENUE,
      rules: RULES,
      start: '2026-10-17T04:00:00.000Z', // Saturday 09:30 IST
      end: '2026-10-17T06:00:00.000Z', // 2 hours
      audience: 'EXTERNAL',
    });
    // EXTERNAL ANY HOUR (250_000 * 2) + fallback INTERNAL ANY CLEANING (50_000)
    expect(res.totalPaise).toBe(550_000);

    const fallback = computePricingEstimate({
      venue: VENUE,
      rules: [],
      start: '2026-10-17T04:00:00.000Z',
      end: '2026-10-17T05:00:00.000Z',
    });
    expect(fallback.totalPaise).toBe(VENUE.basePricePaise);
  });

  it('rejects unknown add-ons and invalid time ranges with VALIDATION_FAILED', () => {
    expect(() =>
      computePricingEstimate({
        venue: VENUE,
        rules: RULES,
        start: '2026-10-19T06:00:00.000Z',
        end: '2026-10-19T05:00:00.000Z',
      }),
    ).toThrow(ApiException);

    expect(() =>
      computePricingEstimate({
        venue: VENUE,
        rules: RULES,
        start: '2026-10-19T03:30:00.000Z',
        end: '2026-10-19T05:30:00.000Z',
        addons: [{ code: 'LASER_SHOW', quantity: 1 }],
      }),
    ).toThrow(ApiException);
  });

  it('parses comma-separated and JSON addons query params strictly', () => {
    expect(parseAddonsParam(undefined)).toEqual([]);
    expect(parseAddonsParam('PROJECTOR:2,SOUND')).toEqual([
      { code: 'PROJECTOR', quantity: 2 },
      { code: 'SOUND', quantity: 1 },
    ]);
    expect(parseAddonsParam('[{"code":"PROJECTOR","quantity":3}]')).toEqual([{ code: 'PROJECTOR', quantity: 3 }]);
    expect(() => parseAddonsParam('PROJECTOR:0')).toThrow(ApiException);
    expect(() => parseAddonsParam('{bad-json')).toThrow(ApiException);
  });
});
