'use client';

import { ChevronDown, ScrollText } from 'lucide-react';
import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui';
import { cn } from '@/lib/utils';

export function RulesAccordion({ rules }: { rules: string | null }) {
  const entries = (rules ?? '')
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text, pos) => ({ id: `rule-${pos + 1}-${text.slice(0, 24)}`, number: pos + 1, text }));

  const [openIndex, setOpenIndex] = useState<number | null>(0);

  if (entries.length === 0) return null;

  return (
    <Card className="space-y-3">
      <CardHeader className="pb-0">
        <div className="flex items-center gap-2">
          <ScrollText className="h-4 w-4 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
          <CardTitle>Venue Rules &amp; Guidelines</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="divide-y divide-[var(--line)]">
        {entries.map((entry) => {
          const open = openIndex === entry.number - 1;
          return (
            <div key={entry.id} className="py-2.5 first:pt-0 last:pb-0">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenIndex(open ? null : entry.number - 1)}
                className="flex w-full items-center justify-between gap-3 py-1 text-left text-sm font-medium text-[var(--ink)] hover:text-[var(--gold-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-ink)]"
              >
                <span>Rule {entry.number}</span>
                <ChevronDown
                  className={cn('h-4 w-4 shrink-0 text-[var(--muted)] transition-transform', open && 'rotate-180')}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
              {open && <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">{entry.text}</p>}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
