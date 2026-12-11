# RoomMate

RoomMate is a household management app built with Next.js and Supabase for deployment on Vercel. The [implementation tracker](IMPLEMENTATION_PLAN.md) maps the BRD to the development backlog and records verification and deployment status.

## Install RoomMate

Open the deployed site in Chrome and choose **Install** from the browser menu. On iPhone, open the site in Safari, choose **Share → Add to Home Screen**, and turn on **Open as Web App**. RoomMate opens the dashboard in its own window and uses an internet connection for household data.

## Local development

1. Install Node.js 24, Docker, and Supabase CLI v3. Install the application dependencies with `npm ci`.
2. Start Docker, then run `supabase start` from this directory. The local stack applies migrations on a fresh database. Use `supabase migration up` to apply new migrations to an existing local stack.
3. Copy `.env.example` to `.env.local` and enter the Supabase publishable key displayed by `supabase status`. Keep the Site URL consistent with the address you use for Next.js.
4. Run `npm run dev -- --hostname 127.0.0.1` and open [RoomMate](http://127.0.0.1:3000). Register an account and use the confirmation link from [Mailpit](http://127.0.0.1:54324).
5. To test emailed invitations, configure `RESEND_API_KEY` and `ROOMMATE_INVITE_FROM` in `.env.local`. Create a household, send an invitation from the Household page, and open it in a separate browser session. Sign in or register with the invited email address and select **Join household**.

`npm run check` runs ESLint, TypeScript, embedded PostgreSQL tests, and the production build. The database tests exercise the application migration with stand-ins for Supabase's auth roles and user ID function.

## Vercel preview and production

1. Import this repository into Vercel. Select the Next.js preset and Node.js 24. Use separate Supabase projects for preview and production.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for each environment. Set `NEXT_PUBLIC_SITE_URL` to the canonical production origin. For previews, use a stable Vercel preview alias with `NEXT_PUBLIC_SITE_URL`, or use Vercel’s automatic deployment URL.
3. Sign in with `supabase login`. Preview the intended project's pending migrations with `supabase db push --remote=<ref> --dry-run`, then apply them with `supabase db push --remote=<ref>`. Configure the Auth Site URL, allow the matching `/auth/confirm` callback, and copy [the confirmation email template](supabase/templates/confirmation.html) into Supabase Auth. Configure SMTP for production confirmations.
4. Deploy the preview and check registration, confirmation, login, household creation, and invitations with separate users. Confirm a user from another household cannot see private data.
5. Apply the production migrations, then build the tested commit with Vercel’s production environment variables. Stage that production deployment, verify it starts, and promote it to the production domain. Check email confirmation and invitations at the canonical production URL.

If an email confirmation opens localhost, check **Authentication → URL Configuration** in the hosted Supabase dashboard. Set **Site URL** to the Vercel production origin and add that same origin with `/auth/confirm` under **Redirect URLs**. For `room-mate-seven.vercel.app`, the values are `https://room-mate-seven.vercel.app` and `https://room-mate-seven.vercel.app/auth/confirm`. Request a fresh confirmation email after saving the hosted settings.

If confirmation reaches the Vercel dashboard and that page errors, check that the Supabase URL configured in Vercel points to the project with the application migrations. A `PGRST205` response for `profiles` or `household_members` means those tables are unavailable through that project's API. The first migration creates both tables and backfills profiles for existing Supabase Auth accounts.

Apply the versioned migrations through `202612100003_push_notifications.sql` before exercising the Vercel preview. They provision the household, chores, availability, review rounds, points, groceries, linked expenses, reports, notifications, emailed invitations, and recurring chores that rotate between roommates in an order the administrator can fix, and notifications that appear outside the app. They also enable Cron and the notification Realtime publication. Evidence and receipts use private buckets with a 3 MB limit per file.

Set the server-side Vercel variables `RESEND_API_KEY` and `ROOMMATE_INVITE_FROM` for each environment that sends invitations. The sender can be `RoomMate <invites@your-domain.example>` using a domain you have verified in Resend. Supabase Auth sends registration confirmation emails separately through its SMTP configuration. [Resend sender domain setup](https://resend.com/docs/dashboard/domains/introduction)

For the hosted smoke check, use a test household with an administrator and three roommates. Add chores, compare automatic assignments, and set a roommate unavailable at an assigned chore’s deadline. Confirm only one roommate can claim a replacement. Exercise a swap, photo submission, majority rejection and resubmission, and confirm one point award after approval. Record a shopping trip, reconcile its expense shares, record a partial settlement, and check the inbox and activity history. Check evidence and receipt access from a second household, test notification quiet hours, and visit the screens on a narrow viewport.

See [Supabase redirects](https://supabase.com/docs/guides/auth/redirect-urls), [Supabase on Vercel](https://supabase.com/kb/faqs/database/nextjs-on-vercel), [Vercel GitHub deployments](https://vercel.com/docs/git/vercel-for-github), and [Vercel deployment promotion](https://vercel.com/docs/deployments/promoting-a-deployment).

## Notifications outside the app

RoomMate sends Web Push notifications to phones and computers, so chore, grocery and payment updates appear even when the app is closed. Each person turns them on per device from the banner on the dashboard or from **Inbox → Notification settings**. Their tone and quiet hours apply, and quiet hours deliver silently. On iPhone and iPad, add RoomMate to the Home Screen first and open it from there.

How it works: every update already becomes a notification row. A database trigger asks the app's `/api/push/dispatch` route to deliver new rows, and a job retries anything missed every minute. The route sends to the recipient's subscribed devices and removes devices that no longer exist.

Set it up once per environment:

1. Generate keys with `npx web-push generate-vapid-keys`. Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (an `https:` URL or `mailto:` address that identifies you to the push services).
2. Set `PUSH_DISPATCH_SECRET` to a long random value, and set `SUPABASE_SERVICE_ROLE_KEY` as a server-only variable. Both are secrets: never prefix them with `NEXT_PUBLIC_`. Redeploy so the public key reaches the browser.
3. Apply the migrations, then tell the database where to call. Run this in the SQL editor, using your canonical origin and the same secret as step 2. The `pg_net` extension must be enabled, which Supabase projects do by default.

   ```sql
   insert into private.push_settings (url, secret)
   values ('https://your-app.example/api/push/dispatch', '<PUSH_DISPATCH_SECRET>')
   on conflict (only_row) do update set url = excluded.url, secret = excluded.secret;
   ```

4. Open **Inbox → Notification settings**, turn notifications on, and press **Send a test**.

For local development with the Supabase containers, the database must reach the app on your machine. Start the app with `npm run dev -- --hostname 0.0.0.0` and use `http://host.docker.internal:3000/api/push/dispatch` as the URL. Browsers only allow push on `https:` sites and on `localhost`, so open the app at `http://localhost:3000` when testing in the browser.

## Paying roommates and monthly bills

Each person can save a UPI ID on the Expenses page. The person who owes then gets a **Pay via UPI** button that opens their payment app with the payee and amount filled in, and an **I’ve paid** button. The payment shows as waiting until the receiver taps **Yes, received**, and only then do the balances change. An unconfirmed payment reminds the receiver after a day. The receiver, or an administrator, can also record a payment outright with **Received** or **Paid**.

Administrators can add **Monthly bills** (rent, wifi, electricity) with a due day, who pays and who shares it. A fixed amount becomes an expense on its due day, split equally. A bill with no amount asks the person who pays it to add the figure that day. Everyone sharing the bill gets a heads-up two days before. A job runs every hour but only acts from 9am in the household’s time zone, and a bill added after its due day starts next month. Apply `202612100007_upi_and_recurring_bills.sql` before using it.

## Weekly summary

Every Sunday from 9am in the household’s time zone, each roommate gets one personal notification: what they owe or are owed, how many chores they finished and have coming up, and any bills due in the next week. It also appears in the inbox. The summary is written by the database when it is created, so it needs no extra setup beyond applying `202612100008_weekly_summary.sql`.

## Two-minute setup

New administrators see a "Set up your home" checklist on the dashboard until three steps are done: invite a roommate, add chores, add bills.

- **Invite by link.** `createShareLink` makes a one-use invitation link (valid seven days) with no email service. The link box has a "Share on WhatsApp" button.
- **Starter chores.** Common recurring chores (dishes, trash, cooking, groceries, cleaning), turns shared out automatically. Defined in `src/lib/starter-kit.ts`.
- **Starter bills.** Rent, electricity, wifi, water and gas, paid by the administrator and shared by everyone.
- A bill shared by "everyone" (empty member list, migration `202612100009`) also covers roommates who join later.

Apply migration `202612100009_bills_for_everyone.sql` after `…0007` and `…0008`.

## Notice board

`/dashboard/board` holds short notes and polls (two to six options, one changeable vote each). Everyone else is notified when something is posted. The author or an admin can close a poll or delete a notice, and only admins can pin. Needs migration `202612100010_notice_board.sql`, after `…0009`.

## Expenses: insights, private spending, cancelling payments

- **Insights** (`/dashboard/expenses/insights`): a donut of spending by category for a chosen month, a six-month trend, and who paid what. "Me, including private" shows only your own share plus your private spending.
- **Private expenses** (`/dashboard/expenses/personal`): spending only you can see. Stored in `personal_expenses` behind row-level security, so not even an administrator can read it, and it never affects balances, notifications or activity.
- **Cancelling:** either person, or an administrator, can cancel a payment that is still open (a request, or an unconfirmed "I've paid"). The other person is notified.
- **Notifications:** money notifications go only to the people involved and say what the amount means for them.

Migrations `202612100011` to `202612100013`, in order, after `…0010`.

## Household features and Member view

Apply `202612100014_household_features.sql` before running the version with household feature controls. Existing flats start with every feature enabled.

Administrators can open **Household** and use **Household features** to choose what the flat uses. Today and Chores stay available. Turning a feature off hides its records, and turning it back on restores them. Expenses being off pauses recurring bills and payment reminders. Groceries can still record a shopping trip and submit the chore for review when Expenses is off.

Use **Switch to Member view** to work with the member controls while keeping your own chores in view. **Back to Admin view** restores the management controls. The view preference applies in the current browser.
