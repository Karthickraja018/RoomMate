# RoomMate implementation plan

Updated December 9, 2026 · BRD v1.0

## Architecture

Use a Next.js App Router modular monolith deployed to Vercel. Server Components render household data, Server Actions validate user input with Zod, and Supabase Auth supplies the SSR session. Put authorization, cross-row invariants, and atomic writes in versioned PostgreSQL migrations. The current UI uses Tailwind CSS, native controls, shared form components, Lucide icons, and CSS charts with visible values.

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
| P1.6 | Production migration applied | P1.4 | Admins can email a single-use invitation tied to the recipient’s verified address. A hosted check verified recipient enforcement and existing link redemption. Production Supabase is current. Live delivery requires a verified sender and the email invitation build on Vercel. |
| P2.1 | Done | P1.3 | Daily and weekly templates, editable schedules, one-off chores, status/date filters, and audited creation/cancellation. Assignment and later status transitions are tracked below. FR-03. |
| P2.2 | Done | P2.1 | Generate recurring tasks once per template and household-local date. Embedded PostgreSQL checks passed for AC-03 and AC-04, and the local Supabase Cron job generated a chore from the app. |
| P2.3 | Implemented | P2.1, P3.1 | Assign chores by pending points, recent category work, completed work and least-recent assignment. Admin overrides, assignment history, and assignee inbox notifications are in place. Hosted verification is pending. FR-04. |
| P2.4 | Implemented | P1.1 | The new screens reuse labelled native controls, accessible feedback, and keyboard-operable disclosures alongside the existing Tailwind components. Browser verification is pending. |
| P3.1 | Implemented | P2.1 | Availability windows and history, private reasons, and eligibility checks are in place. Verify on a migrated hosted stage. FR-02, AC-05. |
| P3.2 | Implemented | P2.3, P3.1 | Open offers for affected unfinished chores, notify eligible roommates, and serialize acceptance so the first valid claimant takes the chore. Hosted verification is pending. FR-05, AC-06, AC-07. |
| P3.3 | Implemented | P3.2 | Cron processes expired offers by lowest pending points or escalates to admins. The chores page shows open and escalated requests. Hosted verification is pending. AC-08, AC-09. |
| P3.4 | Implemented | P3.2 | Directed swaps support accepting, declining, and withdrawing. Acceptance rechecks availability and records the transfer and notifications. FR-06. |
| P4.1 | Implemented | P3.2 | Submit notes and private photo evidence. Review rounds retain votes, rejection reasons, and reviewer identity. The household can choose strict majority or one-reviewer approval. FR-07, AC-10 through AC-13. |
| P4.2 | Implemented | P4.1 | Approval and the unique point award share a transaction. Swapped, replacement, and shopping chores credit verified work. Expenses and payments use separate records. FR-08, AC-14, AC-15, AC-17. |
| P4.3 | Implemented | P4.2 | Household overview and personal contribution reports show pending, overdue, and replacement work, category totals, period comparisons, and labelled weekly and monthly charts. FR-09. |
| P5.1 | Implemented | P2.1 | Shared grocery list supports item edits, removal, quantities, categories, urgency, notes, estimates, and purchased history. FR-10. |
| P5.2 | Implemented | P5.1, P4.2, P6.1 | Record actual items, quantities, prices, and private receipts. A trip creates its linked expense and submits the assigned grocery chore for verification in the same transaction. AC-16, AC-17. |
| P6.1 | Implemented | P1.3 | Authorized expense creation and audited revisions, category suggestions, payer and beneficiaries, private receipts, and all five split methods. Exact shares use integer paise with deterministic rounding. FR-11, AC-15, AC-18. |
| P6.2 | Implemented | P6.1 | Net balances, suggested payments, payment requests, partial or full settlements, and transactional balance checks. FR-12, AC-19. |
| P6.3 | Implemented | P6.2 | Household and personal balances, expense revisions, repayment history, and linked purchase details. |
| P7.1 | Implemented | P3.3, P4.1, P5.2, P6.2 | In-app events, deduplicated deadline reminders, Realtime refresh, original Tamil copy, icon styling, and optional sound with quiet hours and cooldown. Hosted delivery verification is pending. |
| P7.2 | Implemented | P4.2 | Weekly, monthly, and all-time rankings, verified-work badges, participation streaks, and replacement recognition. FR-14. |
| P7.3 | Implemented | P7.1 | Paginated household and personal activity plus completion, replacement, workload, recurring coverage, purchase, reconciliation, repayment, and participation summaries. FR-15. |
| P8.1 | Implemented | P1.1 | Add continuous lint, type, and build checks alongside repeatable local and hosted environment setup. Hosted CI awaits a connected repository. |
| P8.2 | Locally verified | P7.3, P7.2, P6.3 | All ten database tests and the full build check passed. A clean local Supabase stack applied all ten migrations. Browser checks covered signed-in workflows, household isolation, concurrent replacement claims, private attachments, shopping, partial payments, mobile routes, and notification preferences. Hosted acceptance checks require a migrated stage. |
| P8.3 | Dashboard verified in production | P8.1 | Applied all ten migrations to production Supabase. Verified that the Vercel confirmation callback opens the signed-in dashboard, household setup loads after a reload, and signed-out requests redirect to login. |
| P8.4 | Pending full hosted verification | P8.2, P8.3 | The Vercel site and production database are online. Verify the latest application build and run the full hosted acceptance checks before closing the rollout. |
| P8.5 | Implemented | P8.1 | Add a web app manifest, RoomMate icons, and a standalone dashboard launch for browser installation. |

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
- December 9, 2026. Implemented swaps, review rounds and point awards, groceries and trips, expenses and settlements, contribution reports, activity, and notification preferences. Five additional migrations cover these flows. Lint, TypeScript, and the production build passed. The local test suite was skipped by request. The existing Vercel deployment does not include the new routes, and the configured Supabase API still reports missing application tables.
- December 9, 2026. Fixed the expense migration's percentage validation error and made successful purchases open the recorded trip. Ran lint, TypeScript, all ten database tests, and the production build. Checked the application in Chrome against a separate local Supabase stack, including a two-roommate replacement claim race and private photo and receipt access.
- December 9, 2026. Applied all ten migrations to production Supabase and confirmed existing Auth users have profiles. Verified the confirmation callback and dashboard reload on Vercel with a temporary account, then removed it. Full hosted acceptance checks remain pending.
- December 9, 2026. Applied `202612090008_email_invitations.sql` to production Supabase. Verified the migration history, recipient column, function permissions, and absence of pending migrations.
