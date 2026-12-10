import { SiteAsset } from '@/components/assets';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui';

export default function LoginPage() {
  return (
    <section className="stage-container py-16">
      <div className="mx-auto grid max-w-4xl items-center gap-8 md:grid-cols-2">
        <SiteAsset slot="I1" alt="Aurora login loop" />
        <Card>
          <CardHeader>
            <Badge variant="gold" className="w-fit">Phase 1 · Google OIDC</Badge>
            <CardTitle className="mt-2">Sign in to SJBIT Stage</CardTitle>
            <CardDescription>
              Use your institutional Google account (@sjbit.edu.in [CONFIRM]) to book venues or review requests.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button className="w-full" disabled>
              Continue with Google (Phase 1)
            </Button>
            <p className="text-xs text-[var(--muted)]">
              In local development with AUTH_DEV_STUB=true, API requests accept x-dev-user headers.
            </p>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
