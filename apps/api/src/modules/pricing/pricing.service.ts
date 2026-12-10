import { Injectable } from '@nestjs/common';
import type { PriceEstimate, PricingService } from '@sjbit/shared';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import {
  computePricingEstimate,
  type AddonInput,
  type PricingAppliesTo,
  type PricingDayType,
  type PricingRuleRecord,
  type PricingUnit,
} from './pricing-rules';

interface VenueRow {
  id: string;
  base_price_paise: string;
  deposit_paise: string;
  deposit_before_approval: boolean;
  is_active: boolean;
}

interface RuleRow {
  applies_to: PricingAppliesTo;
  day_type: PricingDayType;
  unit: PricingUnit;
  amount_paise: string;
  addon_code: string | null;
  valid_from: string;
  valid_to: string | null;
}

@Injectable()
export class PricingEngineService implements PricingService {
  constructor(private readonly db: Db) {}

  async estimate(input: {
    venueId: string;
    start: string;
    end: string;
    addons?: AddonInput[];
    audience?: PricingAppliesTo;
  }): Promise<PriceEstimate> {
    const { rows: venueRows } = await this.db.query<VenueRow>(
      `SELECT id, base_price_paise::text AS base_price_paise, deposit_paise::text AS deposit_paise,
              deposit_before_approval, is_active
         FROM venues
        WHERE id = $1 AND deleted_at IS NULL`,
      [input.venueId],
    );
    const venue = venueRows[0];
    if (!venue?.is_active) {
      throw new ApiException('NOT_FOUND', 'Venue not found');
    }

    const { rows: ruleRows } = await this.db.query<RuleRow>(
      `SELECT applies_to, day_type, unit, amount_paise::text AS amount_paise, addon_code,
              to_char(valid_from, 'YYYY-MM-DD') AS valid_from,
              CASE WHEN valid_to IS NULL THEN NULL ELSE to_char(valid_to, 'YYYY-MM-DD') END AS valid_to
         FROM pricing_rules
        WHERE venue_id = $1`,
      [input.venueId],
    );

    const rules: PricingRuleRecord[] = ruleRows.map((r) => ({
      appliesTo: r.applies_to,
      dayType: r.day_type,
      unit: r.unit,
      amountPaise: Number(r.amount_paise),
      addonCode: r.addon_code,
      validFrom: r.valid_from,
      validTo: r.valid_to,
    }));

    const { rows: settingRows } = await this.db.query<{ value: unknown }>(
      `SELECT value FROM system_settings WHERE key = 'pricing.gst_percent' LIMIT 1`,
    );
    const rawGst = settingRows[0]?.value;
    const gstPercent = typeof rawGst === 'number' && Number.isFinite(rawGst) && rawGst >= 0 ? rawGst : 0;

    return computePricingEstimate({
      venue: {
        id: venue.id,
        basePricePaise: Number(venue.base_price_paise),
        depositPaise: Number(venue.deposit_paise),
        depositBeforeApproval: venue.deposit_before_approval,
      },
      rules,
      start: input.start,
      end: input.end,
      addons: input.addons,
      audience: input.audience,
      gstPercent,
    });
  }
}
