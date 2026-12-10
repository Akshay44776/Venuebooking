'use client';

import { TwoFactorVerifyBody } from '@sjbit/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, ShieldCheck } from 'lucide-react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@/components/ui';
import { AuroraBackground } from '@/components/venue/AuroraBackground';
import { ApiClientError, apiClient } from '@/lib/api';

type VerifyValues = z.infer<typeof TwoFactorVerifyBody>;

interface MePayload {
  name?: string;
  role?: string;
  twoFactor?: { required: boolean; enrolled: boolean; verified: boolean };
}

interface SetupPayload {
  otpauthUrl: string;
  recoveryCodes?: string[];
}

export function TwoFactorClient({ returnTo }: { returnTo: string }) {
  const router = useRouter();
  const [me, setMe] = useState<MePayload | null>(null);
  const [loadingMe, setLoadingMe] = useState(true);
  const [setupData, setSetupData] = useState<SetupPayload | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [settingUp, setSettingUp] = useState(false);

  const form = useForm<VerifyValues>({
    resolver: zodResolver(TwoFactorVerifyBody),
    defaultValues: { code: '' },
  });

  useEffect(() => {
    let active = true;
    apiClient
      .call('me.get')
      .then((res) => {
        if (!active) return;
        const data = res as unknown as MePayload;
        setMe(data);
        if (data.twoFactor && (!data.twoFactor.required || data.twoFactor.verified)) {
          router.replace(returnTo);
        }
      })
      .catch(() => {
        if (active) setStatusError('Sign in first to complete two-factor verification.');
      })
      .finally(() => {
        if (active) setLoadingMe(false);
      });
    return () => {
      active = false;
    };
  }, [returnTo, router]);

  const handleBeginSetup = async () => {
    setStatusError(null);
    setSettingUp(true);
    try {
      const res = (await apiClient.call('auth.twoFactorSetup')) as unknown as SetupPayload;
      setSetupData(res);
      const url = await QRCode.toDataURL(res.otpauthUrl, { width: 220, margin: 1 });
      setQrDataUrl(url);
    } catch (err) {
      setStatusError(err instanceof ApiClientError ? err.message : 'Could not start authenticator setup.');
    } finally {
      setSettingUp(false);
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setStatusError(null);
    try {
      await apiClient.call('auth.twoFactorVerify', { body: values });
      router.replace(returnTo);
    } catch (err) {
      setStatusError(err instanceof ApiClientError ? err.message : 'Invalid verification code.');
    }
  });

  return (
    <section className="relative flex min-h-[calc(100dvh-8rem)] items-center justify-center overflow-hidden px-4 py-16">
      <AuroraBackground />
      <div className="relative z-10 w-full max-w-md">
        <Card className="border-[color-mix(in_srgb,var(--gold)_28%,var(--line))] bg-[color-mix(in_srgb,#0F1633_85%,transparent)] text-[#F4F1E8] shadow-2xl">
          <CardHeader className="space-y-2">
            <Badge variant="gold" className="w-fit text-[#F2D58A]">
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Staff Two-Factor Check
            </Badge>
            <CardTitle className="text-2xl text-[#F4F1E8]">Verify your authenticator</CardTitle>
            <CardDescription className="text-[#9AA1BD]">
              {loadingMe
                ? 'Checking session status...'
                : me?.role
                  ? `Role ${me.role} requires TOTP verification before continuing.`
                  : 'Enter the 6-digit code from your authenticator app.'}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            {statusError && (
              <div
                role="alert"
                className="rounded-xl border border-[color-mix(in_srgb,var(--crimson)_55%,transparent)] bg-[color-mix(in_srgb,var(--crimson)_16%,transparent)] p-3 text-xs text-[#F4F1E8]"
              >
                {statusError}
              </div>
            )}

            {me?.twoFactor && !me.twoFactor.enrolled && !setupData && (
              <Button type="button" onClick={handleBeginSetup} disabled={settingUp} className="w-full">
                <KeyRound className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                {settingUp ? 'Preparing authenticator...' : 'Set up authenticator app'}
              </Button>
            )}

            {setupData && (
              <div className="space-y-3 rounded-xl border border-[rgba(244,241,232,0.16)] bg-[rgba(7,11,31,0.75)] p-4 text-xs">
                <p className="font-medium text-[#F2D58A]">Scan this QR code in your authenticator app:</p>
                {qrDataUrl && (
                  <div className="mx-auto w-fit rounded-xl bg-white p-2">
                    <Image
                      src={qrDataUrl}
                      alt="Authenticator TOTP QR code"
                      width={176}
                      height={176}
                      unoptimized
                      className="h-44 w-44"
                    />
                  </div>
                )}
                {setupData.recoveryCodes && setupData.recoveryCodes.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-[#F4F1E8]">Save these one-time recovery codes:</p>
                    <ul className="grid grid-cols-2 gap-1 font-mono text-[11px] text-[#9AA1BD]">
                      {setupData.recoveryCodes.map((code) => (
                        <li key={code} className="rounded bg-black/30 px-2 py-1">{code}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="totp-code" className="text-[#F4F1E8]">
                  6-digit authenticator code
                </Label>
                <Input
                  id="totp-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  className="bg-[#070B1F] text-[#F4F1E8] tabular-nums tracking-[0.3em]"
                  {...form.register('code')}
                />
                {form.formState.errors.code && (
                  <p className="text-xs text-[#ff8f87]">{form.formState.errors.code.message}</p>
                )}
              </div>

              <Button type="submit" disabled={form.formState.isSubmitting} className="w-full">
                {form.formState.isSubmitting ? 'Verifying...' : 'Verify & continue'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
