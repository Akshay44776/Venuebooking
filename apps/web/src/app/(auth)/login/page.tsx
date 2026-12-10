import { API_PREFIX } from '@sjbit/shared';
import { LoginClient } from './LoginClient';
import { describeLoginError } from './login-errors';
import { safeReturnTo } from './return-to';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  const error = describeLoginError(params.error);
  const apiBase = (process.env.NEXT_PUBLIC_API_URL || process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '');
  const googleStartUrl = `${apiBase}${API_PREFIX}/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;
  const allowedDomain = process.env.ALLOWED_EMAIL_DOMAIN || 'sjbit.edu.in';

  return (
    <LoginClient
      googleStartUrl={googleStartUrl}
      error={error}
      allowedDomain={allowedDomain}
    />
  );
}
