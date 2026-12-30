# live-score-api

The one backend for the LiveMatch app and websites, at `https://api.livematch.co`. It's a Node 24 + Fastify
service with Postgres. **New here? Read [ONBOARDING.md](ONBOARDING.md) first.**

## Run it locally

```sh
npm install
# create .env (never commit it). Required: JWT_SECRET, OTP_SECRET, CORS_ORIGINS, SPORTMONKS_API_TOKEN, DATABASE_URL.
# News needs CURRENTS_API_KEY. Locally use DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres and DB_POOL_MAX=1
npm run db:dev          # throwaway local Postgres on :5432 (PGlite, data in .pgdata/)
npm run dev             # API on http://localhost:3000; sign-in codes are printed to the console
npm run worker          # background jobs (news); needs CURRENTS_API_KEY
npm test                # all tests: in-memory Postgres, fake providers, no internet needed
npm run typecheck
```

Node runs the `.ts` files directly (type stripping), so there is no build step.

## Folders

| Path | What's in it |
|---|---|
| `src/server.ts` | Starts everything: config, database, migrations, live poller, push notifier, the 5-minute prediction settle loop |
| `src/app.ts` | Builds the Fastify app: security headers, CORS, rate limit, error format, and the four route groups |
| `src/config.ts` | Reads and checks `.env`, and refuses to start if anything required is missing |
| `src/db.ts`, `src/migrate.ts` | Postgres pool and `tx()` transactions; applies new `migrations/*.sql` on start |
| `src/errors.ts` | `HttpError`, the only error type whose message reaches users |
| `src/auth/` | Sign-in and sessions (see "Auth" below) |
| `src/cricket/` | Everything about match data (see "Cricket data" below) |
| `src/predictions/` | The prediction game: picks, settling, badges, leaderboards |
| `src/notify/` | Push notifications: device registration, sending, deciding what to send |
| `src/news/` | Cricket headlines from Currents API: fetching, and the `news_items` table |
| `src/background-job-server/` | A separate process (its own container) that runs queued and scheduled jobs with pg-boss, which keeps its queue in Postgres. Today: news every 15 minutes. |
| `src/content/` | Our own content: articles, home banners, announcements, admins, Cloudinary upload signing |
| `migrations/` | Database tables, one numbered SQL file per change. Never edit an applied one's meaning; add a new file. |
| `test/` | One file per area, plus `setup.ts` (shared test config and in-memory Postgres) |

## Auth (`src/auth/`)

| File | Job |
|---|---|
| `routes.ts` | `/v1/auth/*` endpoints |
| `identifiers.ts` | Cleans up input so one person gets one account (`98765 43210` becomes `+919876543210`) |
| `otp.ts` | 6-digit codes: random, stored only as an HMAC, 5 minutes, 5 tries, a 60 s resend gap, hourly limits per number and IP |
| `senders.ts` | Delivers codes (WhatsApp through CPXBOAT, or the console in development) |
| `social.ts` | Checks Google, Apple and Facebook tokens with the provider (signature, issuer, *our* client ID) |
| `users.ts` | Finds or creates accounts. A social login joins an existing account only through a provider-verified email. |
| `tokens.ts` | Sessions: a 15-minute access JWT, plus a 60-day refresh token stored hashed, rotated on every use; reusing an old one ends the session |
| `viewer.ts` | `viewerOf()`: who is calling (optional or required sign-in), shared by all routes |

## Cricket data (`src/cricket/`)

| File | Job |
|---|---|
| `provider.ts` | The **only** code that calls Sportmonks. Converts its data into our shapes (`Match`, `Scorecard`, `BallEvent`…). |
| `limits.ts` | The budget guard: follows Sportmonks' rate-limit headers, pauses on 429, caps each endpoint at 1,800 calls an hour |
| `cache.ts` | An in-memory cache that serves stale data while refreshing in the background. Lifetimes are in `LIFE`: live match 20 s, fixtures 10 min, players days. |
| `data.ts` | What routes call: provider + cache, with the right lifetime for each kind of data |
| `live.ts` | The live poller: every 5 s while a match is live. Streams changes over SSE and passes every poll to the notifier. |
| `routes.ts` | The public `/v1/*` data endpoints |

**A request, start to finish:** `GET /v1/match/71033` goes Caddy → `app.ts` (rate limit) → `cricket/routes.ts` →
`data.getMatchDetail` → `cache.ts`. If the cache is fresh it answers from memory. Otherwise `limits.ts` checks the
budget, `provider.ts` calls Sportmonks and converts the result, and it's cached for everyone.

## Content and admin (`src/content/`)

- `store.ts`: database reads and writes for articles (English and Hindi, draft or published) and banners.
- `cloudinary.ts`: signs uploads, so the admin app sends images straight to Cloudinary without ever seeing the
  secret.
- `routes.ts`:
  - **Public:** `/v1/news` (our published articles and Currents headlines; items with `via: "currents"` need a "Powered by Currents News API" credit), `/v1/news/:slug`, `/v1/banners` (only those inside
    their show-from/until dates).
  - **Admin only:** everything under `/v1/admin/*`. A signed-in user with `users.is_admin`; anyone else gets 403.
- **Safety:** article bodies are rich text blocks checked against a strict schema. Only paragraphs, headings,
  lists, quotes, links and images are allowed, and every image must be a `res.cloudinary.com` URL. HTML is never
  stored.

## Predictions and push

- `predictions/predictions.ts`:
  - `predictWinner` locks a pick once the match starts.
  - `settle` gives +10 for a correct pick, 0 for a wrong one, and voids no-result matches. It's safe to run
    repeatedly.
  - `myPredictions` returns points, streaks and badges (badges are computed, not stored).
  - `leaderboard` covers the week or month (in India time) or all time, and never shows phone numbers.
- `notify/notifier.ts`: `onLive` turns live polls into "started", "wicket" and "result" alerts for followers.
  `onSettled` sends prediction results.
- `notify/push.ts` sends through Expo in batches of 100. `claim()` records each alert in `push_events` so nothing
  is ever sent twice, even across restarts.

## Endpoints

All errors are `{ error: { code, message } }`. A data-provider problem is `503 data_unavailable` with
`Retry-After`.

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `{ ok: true }` |
| POST | `/v1/auth/otp/request` | `{ channel: "whatsapp" \| "sms" \| "email", identifier }` → 202 |
| POST | `/v1/auth/otp/verify` | `{ channel, identifier, code }` → tokens + user |
| POST | `/v1/auth/google`, `/apple`, `/facebook` | `{ idToken }` (Facebook: `{ accessToken }`) → tokens + user |
| POST | `/v1/auth/refresh`, `/v1/auth/logout` | `{ refreshToken }` |
| GET / DELETE | `/v1/auth/me` | who am I / delete my account (signed in) |
| GET | `/v1/matches`, `/v1/fixtures`, `/v1/live` | match lists |
| GET | `/v1/match/:id` | `{ match, scorecard, info, commentary }` |
| GET | `/v1/series`, `/v1/series/:id`, `/v1/teams`, `/v1/teams/:id`, `/v1/players/:id` | |
| GET | `/v1/rankings`, `/v1/stats`, `/v1/leagues`, `/v1/seasons/:id/stats`, `/v1/teams/:id/results`, `/v1/h2h/:a/:b` | |
| GET | `/v1/news?lang=en\|hi`, `/v1/news/:slug` | |
| GET | `/v1/live/stream` | Server-Sent Events: `snapshot`, then `patch` events |
| POST | `/v1/predictions` | `{ matchId, pick }` (signed in) |
| GET | `/v1/predictions/match/:id`, `/v1/predictions/me`, `/v1/leaderboard?period=week\|month\|all` | |
| PUT / DELETE | `/v1/devices` | register a phone for alerts `{ token, platform, lang, teams, prefs }` / switch alerts off |
| GET | `/v1/banners` | home banners currently showing |
| * | `/v1/admin/articles`, `/banners`, `/announcements`, `/admins`, `/uploads/sign` | admin panel only |

## Database

| Migration | Tables |
|---|---|
| `001_auth` | `users`, `otp_challenges`, `sessions` |
| `002_social_login` | `user_identities` |
| `003_whatsapp_channel` | allows the `whatsapp` channel |
| `004_predictions` | `predictions` |
| `005_push` | `push_devices`, `push_events` |
| `006_content` | `users.is_admin`, `articles`, `banners`, `announcements` |
| `009_news` | `news_items` |

Deleting a user removes their sessions, social links and predictions. Their phones stay registered for team alerts
but are no longer linked to the account.

## Deploy (VPS, `/opt/live-score-api`)

```sh
npm test                                   # must pass
# copy changed files to the server, then on the server:
docker compose up -d --build api worker    # migrations run on start
curl -s localhost:3200/health              # { ok: true }
docker compose logs api --since 5m         # check for errors
```

Caddy proxies `api.livematch.co` to `127.0.0.1:3200`. Postgres has no public port. Secrets are in the server's
`.env` (chmod 600); `src/config.ts` reads most of the settings.
