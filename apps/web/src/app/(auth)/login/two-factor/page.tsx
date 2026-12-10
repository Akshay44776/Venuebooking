import { safeReturnTo } from '../return-to';
import { TwoFactorClient } from './TwoFactorClient';

export const dynamic = 'force-dynamic';

export default async function TwoFactorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  return <TwoFactorClient returnTo={returnTo} />;
}
