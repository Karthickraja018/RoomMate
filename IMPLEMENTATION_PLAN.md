# RoomMate implementation plan

Updated December 9, 2026 · BRD v1.0

## Architecture

Use a Next.js App Router modular monolith deployed to Vercel. Server Components render household data, Server Actions validate user input with Zod, and Supabase Auth supplies the SSR session. Put authorization, cross-row invariants, and atomic writes in versioned PostgreSQL migrations. Use Tailwind CSS, accessible shadcn/ui components, Lucide icons, React Hook Form for complex forms, Recharts for contribution trends, and motion with reduced-motion support where it aids interaction.

Supabase supplies private media storage, row-level security, household-scoped Realtime, and Cron. Run scheduling in the database so task generation, replacements, and reminders share the same clock and transactions. Use IANA household time zones for local dates, UTC timestamps for deadlines, and integer paise for INR. Keep completed chore points and financial balances in independent ledgers.

## Status and dependencies

| ID | Status | Depends on | Work and completion criteria |
| --- | --- | --- | --- |
| P0.1 | Done | — | Review the BRD and map FR-01 through FR-15 and AC-01 through AC-20 into the backlog. |
| P1.1 | Done | P0.1 | Scaffold Next.js, TypeScript, Tailwind, linting, a build script, environment examples, and a responsive shell. Production build passes. |
| P1.2 | Done | P1.1 | Add Supabase SSR authentication, email registration and confirmation, login, logout, and display-name editing. Local email confirmation and sign-in passed. |
| P1.3 | Done | P1.2 | Add profile, household, membership, invitation, and activity tables with RLS. Add transactional create/join RPCs and enforce one active household per user, six active members, and at least one admin. Preserve history. AC-01, AC-02, AC-20 passed at the SQL layer. |
| P1.4 | Done | P1.3 | Build authenticated onboarding, invite sharing and redemption, roster, member role changes, deactivation, and household settings including time zone, verification mode, and replacement window. FR-01. |
| P1.5 | Done | P1.4 | Verified embedded database safeguards, live email and onboarding forms across separate accounts, household isolation, and simultaneous joins for the final household slot. |
| P2.1 | Done | P1.3 | Daily and weekly templates, editable schedules, one-off chores, status/date filters, and audited creation/cancellation. Assignment and later status transitions are tracked below. FR-03. |
| P2.2 | Done | P2.1 | Generate recurring tasks once per template and household-local date. Embedded PostgreSQL checks passed for AC-03 and AC-04, and the local Supabase Cron job generated a chore from the app. |
| P2.3 | Implemented | P2.1, P3.1 | Assign chores by pending points, recent category work, completed work and least-recent assignment. Admin overrides, assignment history, and assignee inbox notifications are in place. Hosted verification is pending. FR-04. |
| P2.4 | To do | P1.1 | Add accessible shadcn/ui patterns for dialogs, errors and richer controls as the next screens need them. Preserve the keyboard-accessible onboarding and chore forms. |
| P3.1 | Implemented | P2.1 | Availability windows and history, private reasons, and eligibility checks are in place. Verify on a migrated hosted stage. FR-02, AC-05. |
| P3.2 | Implemented | P2.3, P3.1 | Open offers for affected unfinished chores, notify eligible roommates, and serialize acceptance so the first valid claimant takes the chore. Hosted verification is pending. FR-05, AC-06, AC-07. |
| P3.3 | Implemented | P3.2 | Cron processes expired offers by lowest pending points or escalates to admins. The chores page shows open and escalated requests. Hosted verification is pending. AC-08, AC-09. |
| P3.4 | To do | P3.2 | Add directed swaps with accept/reject, availability recheck, assignment history, and notifications. FR-06. |
| P4.1 | To do | P3.2 | Submit notes and private optional photo evidence. Implement per-round voting, self-vote prohibition, majority and lightweight modes, rejection reasons and resubmission. FR-07, AC-10 through AC-13. |
| P4.2 | To do | P4.1 | Snapshot effort points and create an immutable, unique award on approval in the voting transaction. Count replacement and swapped work for the completing member. FR-08, AC-14, AC-15, AC-17. |
| P4.3 | To do | P4.2 | Build household and personal dashboards with pending, overdue, replacement, category, and daily/weekly/monthly completion figures and Recharts trends. FR-09. |
| P5.1 | To do | P2.1 | Build shared grocery list CRUD, categories, quantities, urgency, notes, estimates, and purchased/pending views. FR-10. |
| P5.2 | To do | P5.1, P4.2, P6.1 | Assign shopping chores, capture trips and actual line prices/quantities, store private receipts, and atomically create or link expenses. AC-16, AC-17. |
| P6.1 | To do | P1.3 | Implement authorized expense creation and audited revisions, categories, payer, beneficiaries, private receipts, and equal, selected, weighted consumption, percentage and custom splits. Use React Hook Form for beneficiary inputs and distribute rounding remainders deterministically. FR-11, AC-15, AC-18. |
| P6.2 | To do | P6.1 | Derive net balances, suggest simplified repayments, and record full and partial settlements with transactional balance checks and history. FR-12, AC-19. |
| P6.3 | To do | P6.2 | Show household and individual payables, receivables, expense and settlement history, and linked purchase details. |
| P7.1 | In progress | P3.3, P4.1, P5.2, P6.2 | The inbox shows assignment, replacement and escalation events with read status. Approach and overdue reminders, additional BRD events, Realtime, original Tamil copy and imagery, preferences, and reduced-motion-aware animation are pending. |
| P7.2 | To do | P4.2 | Implement weekly, monthly, and all-time rankings, work badges, streaks, and replacement recognition. FR-14. |
| P7.3 | To do | P7.1 | Present a paginated, household-scoped history with actor, event, record, and timestamps for chores, shopping, expenses, and settlements. Derive BRD metrics for completion, replacement coverage, workload spread, recurring-job coverage, purchases, split accuracy, settlements, and participation. FR-15. |
| P8.1 | Implemented | P1.1 | Add continuous lint, type, and build checks alongside repeatable local and hosted environment setup. Hosted CI awaits a connected repository. |
| P8.2 | To do | P7.3, P7.2, P6.3 | Automate AC-01 through AC-20 at the appropriate unit, SQL integration, and browser levels. Verify RLS for reads/writes/media, concurrency, mobile/keyboard access, time zones, Cron recovery, and reconciliation. |
| P8.3 | Blocked on database setup | P8.1 | Existing Vercel site returned 200 on home and login and redirected the signed-out dashboard to login. The Supabase project configured in `.env` returned `PGRST205` for original and new application tables. Verify on a hosted environment after applying all migrations. |
| P8.4 | To do | P8.2, P8.3 | Stage and release the full application after the remaining features and acceptance checks. The foundation has a live Vercel deployment. |

Recommended delivery order begins with P1, then task templates and recurrence, availability and assignment, replacements and swaps, verification and contributions, grocery lists and the expense ledger, shopping trips, settlements, notifications and gamification, then release. The expense ledger is a dependency for recording a shopping trip with a linked expense.

## Release workflow

1. Run locally with the Supabase CLI and Docker. Run migrations from a clean database and use local test accounts to validate isolation and domain workflows.
2. Import the GitHub repository into Vercel as a Next.js project. Set the Node version to match `package.json`. Configure the Supabase project URL and publishable key for each Vercel environment. Use separate Supabase data for preview and production.
3. Configure Supabase Auth Site URL, narrowly scoped redirect URLs, confirmation templates, and production SMTP. Apply preview migrations first and verify the application with test accounts.
4. Apply production migrations in order. Build the tested commit with the production environment variables, stage the production deployment, and promote it. Verify sign-in, invitations, and protected access at the canonical URL. Verify scheduler, storage, and Realtime behavior as those modules land. Monitor Vercel logs and Supabase job runs. Document how to roll back the app independently of forward-only schema migrations.

References [Next.js installation](https://nextjs.org/docs/app/getting-started/installation), [Supabase SSR Auth](https://supabase.com/docs/guides/auth/server-side/creating-a-client?queryGroups=framework&framework=nextjs), [Supabase Cron](https://supabase.com/docs/guides/cron), [Vercel GitHub deployments](https://vercel.com/docs/git/vercel-for-github), [Vercel deployment promotion](https://vercel.com/docs/deployments/promoting-a-deployment).

## Progress log

- December 6, 2026. Reviewed the BRD and scaffolded the empty workspace. Implemented SSR Auth, onboarding, household settings, member management, and an automated check workflow.
- December 6, 2026. The first three database tests passed. Live Supabase verification is pending. Began P2.1.
- December 6, 2026. Implemented task template editing and pausing, schedule generation, and one-off chores. ESLint, TypeScript, five database tests, and the production build passed. Started the local Supabase stack setup to verify email and Cron.
- December 6, 2026. Applied all three migrations to local Supabase. Verified confirmation emails, sign-in, invitations, household creation and isolation, one-off and recurring chore forms, and concurrent final-slot joins. Local development uses the IPv4 loopback URL.
- December 6, 2026. Verified live Cron generation. The next implementation task is P3.1 (availability), which enables P2.3 (fair assignment) and the replacement workflow.
- December 9, 2026. Checked the existing Vercel deployment. Implemented availability, automatic and manual assignment, replacement offers, expiry and escalation, and the first inbox events. The configured hosted Supabase Auth service responded, but its REST API returned `PGRST205` for the base household and new availability tables. Apply the five versioned migrations to a hosted verification environment before checking authenticated flows. Local tests were skipped at the user's request.
