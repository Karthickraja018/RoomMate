# RoomMate

RoomMate is a household management app built with Next.js and Supabase for deployment on Vercel. The [implementation tracker](IMPLEMENTATION_PLAN.md) maps the BRD to the development backlog and records verification and deployment status.

## Local development

1. Install Node.js 24, Docker, and Supabase CLI v3. Install the application dependencies with `npm ci`.
2. Start Docker, then run `supabase start` from this directory. The local stack applies migrations on a fresh database. Use `supabase migration up` to apply new migrations to an existing local stack.
3. Copy `.env.example` to `.env.local` and enter the Supabase publishable key displayed by `supabase status`. Keep the Site URL consistent with the address you use for Next.js.
4. Run `npm run dev -- --hostname 127.0.0.1` and open [RoomMate](http://127.0.0.1:3000). Register an account and use the confirmation link from [Mailpit](http://127.0.0.1:54324).
5. Create a household, generate an invitation link, and open it using a separate browser session to register or sign in as the invited roommate.

`npm run check` runs ESLint, TypeScript, embedded PostgreSQL tests, and the production build. The database tests exercise the application migration with stand-ins for Supabase's auth roles and user ID function.

## Vercel preview and production

1. Import this repository into Vercel. Select the Next.js preset and Node.js 24. Use separate Supabase projects for preview and production.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for each environment. Set `NEXT_PUBLIC_SITE_URL` to the canonical production origin. For previews, use a stable Vercel preview alias with `NEXT_PUBLIC_SITE_URL`, or use Vercel’s automatic deployment URL.
3. Apply the SQL migrations to each intended Supabase project with `supabase link --project-ref <ref>` and `supabase db push`. Configure the Auth Site URL, allow the matching `/auth/confirm` callback, and copy [the confirmation email template](supabase/templates/confirmation.html) into Supabase Auth. Configure SMTP for production confirmations.
4. Deploy the preview and check registration, confirmation, login, household creation, and invitations with separate users. Confirm a user from another household cannot see private data.
5. Apply the production migrations, then build the tested commit with Vercel’s production environment variables. Stage that production deployment, verify it starts, and promote it to the production domain. Check email confirmation and invitations at the canonical production URL.

Availability, assignments, replacements, and the inbox require migrations `202612090001_availability.sql` and `202612090002_assignments.sql`. The second migration enables a minute-by-minute queue in Supabase Cron. Apply both to the preview project's database before exercising the Vercel preview so scheduled changes affect the preview household data.

For the hosted smoke check, use a test household with an administrator and two roommates. Add chores, compare automatic assignments, and set a roommate unavailable at an assigned chore’s deadline. Confirm the offer opens and only one roommate can claim it. Leave another offer to expire and check assignment or escalation in the inbox.

See [Supabase redirects](https://supabase.com/docs/guides/auth/redirect-urls), [Supabase on Vercel](https://supabase.com/kb/faqs/database/nextjs-on-vercel), [Vercel GitHub deployments](https://vercel.com/docs/git/vercel-for-github), and [Vercel deployment promotion](https://vercel.com/docs/deployments/promoting-a-deployment).
