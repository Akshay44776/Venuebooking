# Folder Ownership & Parallel Work Rules

Frozen after Phase 0:
- `apps/api/prisma/*`, `packages/shared/*`, `apps/api/src/app.module.ts`, `apps/web/src/app/layout.tsx`, `apps/web/src/components/ui/AppShell.tsx`, all `package.json` manifests, and `pnpm-lock.yaml`.
- If a later phase needs a contract change, do NOT edit frozen files directly; write `docs/contract-requests/phase-N.md` with the exact diff and rationale and adapt locally until coordinated.

## Ownership Table
| Phase | Owns (create and edit only here) |
| --- | --- |
| **0** | Root config, `packages/*`, `apps/api/prisma`, `apps/api/src/common`, `apps/api/src/modules/audit`, `apps/api/src/modules/booking-state`, `apps/web/src/components/ui`, `apps/web/src/components/assets`, `apps/web/src/components/status`, `apps/web/src/styles`, `apps/web/src/lib/api`, `apps/web/src/lib/effects.ts`, `apps/web/src/lib/motion`, `infra`, `.github`, `docs/contracts` |
| **1** | API: `modules/auth`, `modules/users`, `modules/venues`, `modules/media`. Web: `app/(auth)`, `app/(public)/venues`, `components/venue` |
| **2** | API: `modules/availability`, `modules/bookings`, `modules/documents`, `modules/waitlist`, `modules/pricing`, `jobs/expiry`, `jobs/antivirus`. Web: `app/(app)/book`, `components/calendar`, `components/booking` |
| **3** | API: `modules/approvals`, `modules/notifications`, `jobs/notifications`, `jobs/reminders`. Web: `app/(approver)`, `components/approval`, `components/notifications` |
| **4** | API: `modules/payments`, `modules/webhooks`, `modules/tickets`, `modules/checkin`, `jobs/reconciliation`, `jobs/pdf`, `jobs/attendance`. Web: `app/(app)/my-bookings`, `app/(app)/pay`, `app/(app)/checkin`, `components/ticket` |
| **5** | Web: `app/(public)/page.tsx`, `app/not-found.tsx`, `app/template.tsx`, `components/three`, `components/effects`, `lib/theatre-mood`, `public/`, PWA files |
| **6** | API: `modules/admin`, `modules/reports`, `modules/feedback`. Web: `app/(admin)`, `app/(app)/feedback`, `components/admin` |

> Note: Phase 0 created minimal initial placeholders for `VenueCard`, `AvailabilityCalendar`, `NotificationBell`, and phase route pages so the shell compiles and renders cleanly; the owning phases take over those files going forward.
