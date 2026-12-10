'use client';

import { AlertCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui';
import { AuroraBackground } from '@/components/venue/AuroraBackground';
import type { LoginErrorInfo } from './login-errors';

export interface LoginClientProps {
  googleStartUrl: string;
  error: LoginErrorInfo | null;
  allowedDomain: string;
}

export function LoginClient({ googleStartUrl, error, allowedDomain }: LoginClientProps) {
  return (
    <section className="relative flex min-h-[calc(100dvh-8rem)] items-center justify-center overflow-hidden px-4 py-16">
      <AuroraBackground />

      <div className="relative z-10 w-full max-w-md">
        <Card className="border-[color-mix(in_srgb,var(--gold)_28%,var(--line))] bg-[color-mix(in_srgb,#0F1633_82%,transparent)] text-[#F4F1E8] shadow-2xl">
          <CardHeader className="space-y-3 text-center">
            <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-[rgba(212,166,74,0.35)] bg-[rgba(212,166,74,0.12)] px-3 py-1 text-xs font-medium text-[#F2D58A]">
              <Sparkles className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>SJBIT Institutional Sign-In</span>
            </div>
            <CardTitle className="text-2xl sm:text-3xl text-[#F4F1E8]">Step onto the stage</CardTitle>
            <CardDescription className="text-[#9AA1BD]">
              Sign in with your <span className="font-medium text-[#F4F1E8]">@{allowedDomain}</span> Google account (or an invited BGS approver address) to check live availability and book campus venues.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-[color-mix(in_srgb,var(--crimson)_55%,transparent)] bg-[color-mix(in_srgb,var(--crimson)_16%,transparent)] p-3.5 text-left text-sm text-[#F4F1E8]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#ff8f87]" strokeWidth={1.5} aria-hidden="true" />
                <div className="space-y-0.5">
                  <p className="font-semibold">{error.title}</p>
                  <p className="text-xs text-[#F4F1E8]/85">{error.message}</p>
                </div>
              </div>
            )}

            <Button asChild size="lg" className="w-full">
              <a href={googleStartUrl}>Continue with SJBIT Google account</a>
            </Button>

            <div className="rounded-xl border border-[rgba(244,241,232,0.14)] bg-[rgba(7,11,31,0.55)] p-3.5 text-xs leading-relaxed text-[#9AA1BD]">
              <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#F2D58A]">
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Privacy &amp; consent notice [CONFIRM legal]</span>
              </div>
              <p>
                By continuing, you consent to SJBIT Venue Booking storing your institutional name, email, role, and session audit logs solely for booking approvals, gate check-in, and receipts. You may request account anonymisation while booking and financial audit records are retained as required.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9AA1BD]">
              <Badge variant="muted" className="border-[rgba(244,241,232,0.16)] text-[#9AA1BD]">
                HttpOnly Session Cookies
              </Badge>
              <span>Staff roles require 2FA</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
