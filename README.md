# Wholeheartedly

## YouTube Video
[![Alt text](https://img.youtube.com/vi/Y6AV1TaSasY/0.jpg)](https://www.youtube.com/watch?v=Y6AV1TaSasY)

Productized development services website. An AI advisor recommends a service package,
the client books a kickoff call and pays a small booking fee with PayPal.

## Stack

- Next.js (App Router) + React and TypeScript.
- Radix UI Primitives `@radix-ui/react-*`, clean components.
- CSS Modules for all styling.
- Supabase (PostgreSQL) for the catalog, scheduling and bookings.
- Advisor chat: Vercel AI SDK - Google Gemini.
- PayPal for payments (Stripe is included but disabled).

## Getting started

This project requires Node.js 20.9+ and a Supabase PostgreSQL DB.

```bash
npm install
cp .env.example .env.local # Fill with environment variables!
npm run dev
```

## Database

- The database schema is defined in `supabase/migrations`.
- The catalog and scheduling rules are in `supabase/seed.sql`. 

**Option A to initialize the DB using Supabase CLI (recommended)**

```bash
npx supabase login
npx supabase init # keeps the existing migrations and seed
npx supabase link --project-ref <your-project-ref>
npm run db:push # this applies migrations and seed
npm run db:types # regenerates src/types/database.ts
```

**Option B: SQL Editor.** Paste and run the migrations files, then `seed.sql`.

### Security

RLS is enabled on every table of the DB schema, anonymous users can only read active services and packages. Everything else is reachable only from server code with the secret key (`src/lib/supabase/admin.ts`, marked `server-only`).

## AI advisor

The landing page chat runs on Gemini (`gemini-3.6-flash`, overridable with
`GOOGLE_ADVISOR_MODEL`) through the Vercel AI SDK.
Set `GOOGLE_GENERATIVE_AI_API_KEY` from Google AI Studio; without it the endpoint
answers with a 503 and the rest of the site keeps working.

- **Route:** `src/app/api/advisor/route.ts` streams the answer back to the browser.
- **Grounding:** the whole catalog is read from Supabase and rendered into the system
  prompt (`src/lib/advisor/prompt.ts`). The `recommendPackage` tool only accepts slugs
  that exist in the database, so the model cannot invent packages or prices, avoiding errors.
- **Persistence:** every recommendation is stored in `advisor_recommendations`, so a
  booking can later be linked to the conversation that produced it.

For improved security, `src/lib/rate-limit.ts` sets a limit on the requests before they reach Gemini, if:

| Limit         | Value                    | Purpose                                  |
| ------------- | ------------------------ | ---------------------------------------- |
| Global daily  | 1500 requests / 24 h     | Hard ceiling on spending                 |
| Global window | 120 requests / 5 min     | Absorbs bursts and DDoS attempts         |
| Per IP        | 10 requests / 5 min      | Stops one visitor draining the quota     |

(in the previous order, first to be checked is Global daily, then Global window and then Per IP)

Requests over a limit get a 429 with `Retry-After` from the server and never call the model. Conversation length is capped too (30 messages, 8000 characters, 800 output tokens per answer, just to make sure).

Counters live in the server process memory, so each instance has its own. That is enough
for a single instance. `I'm considering using Redis (Upstash) if the app scales out!`

## Payments

Booking a call costs `bookingFeeCents` (`src/config/site.ts`), paid with PayPal. It comes off the
price if the client hires a project. Half the price is paid after the call, outside this site.

The visitor approves the payment on PayPal's own page, so card
details never reach this app.

- **Order** (`src/lib/paypal/checkout.ts`): created with the amount saved in the booking. Its
  id is stored in `payments`, in the `stripe_*` columns that both providers share.
- **Charge** (`src/lib/paypal/settle.ts`): when the visitor comes back with `?paid=1`, the page
  captures the order, checks the amount and calls `confirm_booking_payment`. If the 35 minute
  hold lapsed before that, nothing is captured and nobody is charged.
- **Webhook** (`src/app/api/paypal/webhook/route.ts`, optional): does the same for visitors who
  approve the payment and close the tab. Create it in the PayPal dashboard pointing at
  `https://your-domain/api/paypal/webhook` with the events `CHECKOUT.ORDER.APPROVED` and
  `PAYMENT.CAPTURE.COMPLETED`, and copy its id to `PAYPAL_WEBHOOK_ID`. Without it those visitors
  are simply not charged.
- **Edge case:** if the slot was lost after the charge, the booking is cancelled, the payment
  stays recorded as paid and the owner gets an email to refund or reschedule.

`PAYPAL_ENV=sandbox` moves no money and shows a notice on the booking page. `PAYPAL_ENV=live`
charges for real.

**Emails** (`src/lib/booking/notifications.ts`, needs `RESEND_API_KEY`): the client gets the
confirmed time and the address to write to if they want to change or cancel it. The owner gets
who paid, how much and when the call is.

### Stripe (disabled)

The code is still in `src/lib/stripe` and works in test mode only: `getStripe()` refuses an
`sk_live_` key. Set `PAYMENT_PROVIDER=stripe` and the test keys to use it. To replay its webhook
locally:

```bash
npm run payment:simulate              # confirm the latest pending payment
node scripts/simulate-payment.mjs --expire   # release its slot instead
```

## Scripts

- `npm run dev` — Start the development server
- `npm run build` — Production build
- `npm start` — Serve the production build
- `npm run lint` — ESLint (enforces the styling rules below)
- `npm run lint:css` — Stylelint for all CSS files
- `npm run typecheck` — Generate Next.js types and run TypeScript
- `npm run check` — Typecheck + ESLint + Stylelint
- `npm run db:migrate` — Apply pending SQL migrations to Supabase
- `npm run db:types` — Regenerate database types from the live schema
- `npm run payment:simulate` — Replay a paid Stripe webhook locally (only with `PAYMENT_PROVIDER=stripe`)
- `npm run db:push` — Alternative path through the Supabase CLI (unused; needs the CLI linked)


## Styling conventions

**Global CSS is imported only in `src/app/layout.tsx`.** ESLint blocks plain `.css` imports anywhere else.

**All global rules live in cascade layers** (`reset`, `tokens`, `base`). CSS Modules are unlayered, so they always win over globals, independent of stylesheet load order.

**Design tokens are CSS variables on `:root`.** Radix renders Dialogs, Selects and Popovers in a portal attached to `<body>`; tokens on `:root` still reach that content.

**One component, one module.** `Button.tsx` imports `Button.module.css`. Class names are camelCase so they read as `styles.className`.

**Style Radix state with data attributes** on your own classes, for example `.content[data-state="open"]`, `.item[data-highlighted]`, `.button[data-disabled]`.

**CSS Modules are "pure":** every selector must include a local class. Bare selectors such as `body` or `[data-state]` belong in the global layers.

**Keyframes are local to the module** that uses them (animation names are hashed too).

**Radix wrappers are client components** (`"use client"`) that live in `components/ui`, pages and cards stay as server components and pass serializable props.

**Overriding styles through `className`:** import child components before the local `styles` import so their CSS is emitted first and your override wins at equal specificity.