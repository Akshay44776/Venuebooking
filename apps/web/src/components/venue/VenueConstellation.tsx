'use client';

import { Table2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui';
import { useEffectsBudget } from '@/lib/effects';
import { cn } from '@/lib/utils';
import { layoutZones, totalCapacity, VIEWBOX, type ZoneInput } from './constellation-layout';

export interface VenueConstellationProps {
  zones: readonly ZoneInput[];
  className?: string;
}

/**
 * S14 - VenueConstellation capacity map.
 * Draws each floor-plan zone as a deterministic SVG star cluster (<= 120 stars/zone). Hover, tap,
 * or keyboard focus connects stars into a gold constellation and shows the zone's exact capacity.
 * Includes a "View as table" toggle for screen readers and keyboard users.
 */
export function VenueConstellation({ zones, className }: VenueConstellationProps) {
  const budget = useEffectsBudget();
  const layouts = layoutZones(zones);
  const [activeId, setActiveId] = useState<string | null>(layouts[0]?.id ?? null);
  const [showTable, setShowTable] = useState(false);

  if (layouts.length === 0) return null;

  const activeZone = layouts.find((z) => z.id === activeId) ?? null;
  const total = totalCapacity(zones);

  return (
    <Card className={cn('space-y-4', className)}>
      <CardHeader className="pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
            <CardTitle>Floor Plan Zones</CardTitle>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="muted" className="tabular-nums">
              Total zones capacity: {total.toLocaleString('en-IN')}
            </Badge>
            <button
              type="button"
              aria-pressed={showTable}
              onClick={() => setShowTable((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--ink)] hover:border-[var(--gold)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]"
            >
              <Table2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>{showTable ? 'View constellation' : 'View as table'}</span>
            </button>
          </div>
        </div>
        <CardDescription>
          Hover, tap, or focus a zone to highlight its seating cluster. Capacity is informational only.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        {!showTable ? (
          <>
            <div className="relative overflow-hidden rounded-xl border border-[var(--line)] bg-[#070B1F] p-2">
              <svg
                viewBox={`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`}
                className="h-auto w-full"
                role="img"
                aria-label={`Floor plan star map with ${layouts.length} zones`}
              >
                {layouts.map((zone) => {
                  const active = zone.id === activeId;
                  return (
                    <a
                      key={zone.id}
                      href={`#${zone.id}`}
                      aria-label={`${zone.name}, capacity ${zone.capacity}`}
                      aria-current={active ? 'true' : undefined}
                      onMouseEnter={() => setActiveId(zone.id)}
                      onFocus={() => setActiveId(zone.id)}
                      onClick={(e) => {
                        e.preventDefault();
                        setActiveId(zone.id);
                      }}
                      className="cursor-pointer focus:outline-none"
                    >
                      {zone.outline && (
                        <path
                          d={zone.outline}
                          fill={active ? 'rgba(212, 166, 74, 0.12)' : 'rgba(244, 241, 232, 0.03)'}
                          stroke={active ? '#F2D58A' : 'rgba(244, 241, 232, 0.18)'}
                          strokeWidth={active ? 1.5 : 1}
                        />
                      )}

                      {active &&
                        zone.links
                          .map(([a, b], edgeOrder) => ({ key: `${zone.id}-l-${edgeOrder}`, a, b }))
                          .map(({ key, a, b }) => {
                            const p1 = zone.stars[a];
                            const p2 = zone.stars[b];
                            if (!p1 || !p2) return null;
                            return (
                              <line
                                key={key}
                                x1={p1.x}
                                y1={p1.y}
                                x2={p2.x}
                                y2={p2.y}
                                stroke="#D4A64A"
                                strokeOpacity={0.65}
                                strokeWidth={0.9}
                                className={budget === 'static' ? undefined : 'transition-opacity duration-200'}
                              />
                            );
                          })}

                      {zone.stars
                        .map((star, order) => ({ key: `${zone.id}-s-${order}`, star }))
                        .map(({ key, star }) => (
                          <circle
                            key={key}
                            cx={star.x}
                            cy={star.y}
                            r={active ? star.r * 1.25 : star.r}
                            fill={active ? '#F2D58A' : '#9AA1BD'}
                            fillOpacity={active ? 0.95 : 0.65}
                            className={budget === 'static' ? undefined : 'transition-all duration-200'}
                          />
                        ))}

                      <text
                        x={zone.labelAt.x}
                        y={zone.labelAt.y}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight={active ? 600 : 500}
                        fill={active ? '#F2D58A' : '#F4F1E8'}
                      >
                        {zone.name}
                      </text>
                    </a>
                  );
                })}
              </svg>

              {activeZone && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-2 flex items-center justify-between rounded-lg border border-[rgba(212,166,74,0.3)] bg-[rgba(15,22,51,0.85)] px-3 py-2 text-xs text-[#F4F1E8]"
                >
                  <span className="font-semibold text-[#F2D58A]">{activeZone.name}</span>
                  <span className="tabular-nums">
                    Capacity: {activeZone.capacity.toLocaleString('en-IN')} · {activeZone.stars.length} stars
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {layouts.map((zone) => {
                const active = zone.id === activeId;
                return (
                  <button
                    key={zone.id}
                    type="button"
                    onClick={() => setActiveId(zone.id)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_18%,transparent)] text-[var(--gold-ink)]'
                        : 'border-[var(--line)] text-[var(--muted)] hover:text-[var(--ink)]',
                    )}
                  >
                    {zone.name} ({zone.capacity})
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--line)]">
            <table aria-label="Floor plan zones" className="w-full text-left text-sm">
              <thead className="border-b border-[var(--line)] bg-[var(--surface)] text-xs text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Zone</th>
                  <th className="px-4 py-2.5 text-right font-medium">Capacity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {layouts.map((zone) => (
                  <tr key={zone.id}>
                    <td className="px-4 py-2.5 font-medium">{zone.name}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{zone.capacity.toLocaleString('en-IN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
