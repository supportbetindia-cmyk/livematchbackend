# live-score-api

Central backend for the Live Score websites and mobile app, served at `https://api.livematch.co`.
One Fastify service + one Postgres. Passwordless sign-in with one-time codes (email or SMS), and the cricket data
(Sportmonks) that used to be fetched by each website separately.

## Endpoints

| Method | Path | Body / header | Returns |
|---|---|---|---|
| GET | `/health` | | `{ ok: true }` |
| POST | `/v1/auth/otp/request` | `{ channel: "email" \| "sms" \| "whatsapp", identifier }` | 202 `{ sent, expiresIn, resendIn }` |
| POST | `/v1/auth/otp/verify` | `{ channel, identifier, code }` | `{ accessToken, refreshToken, expiresIn, user }` |
| POST | `/v1/auth/google`, `/v1/auth/apple` | `{ idToken }` (Apple: also `name` on first sign-in) | `{ accessToken, refreshToken, expiresIn, user }` |
| POST | `/v1/auth/facebook` | `{ accessToken }` or `{ idToken }` (iOS Limited Login) | same |
| POST | `/v1/auth/refresh` | `{ refreshToken }` | new `{ accessToken, refreshToken, expiresIn }` |
| POST | `/v1/auth/logout` | `{ refreshToken }` | 204 |
| GET | `/v1/auth/me` | `Authorization: Bearer <accessToken>` | `{ user }` |

Cricket data (same paths and response shapes as the websites' `/api/v1`, cached in memory with the same timings):

| Path | Returns |
|---|---|
| `/v1/matches` | `{ live, upcoming, recent }` |
| `/v1/match/:id` | `{ match, scorecard, info, commentary }` |
| `/v1/series`, `/v1/series/:id` | series list; `{ matches: { info, matchList }, pointsTable }` |
| `/v1/teams`, `/v1/teams/:id` | teams; `{ team, matches }` |
| `/v1/players/:id` | player profile |
| `/v1/rankings` | ICC rankings |
| `/v1/stats?season=` | `{ leagues, seasonId, players }` |
| `/v1/news?lang=en\|hi`, `/v1/news/:slug` | news feed; one of our articles |
| `/v1/fixtures`, `/v1/live`, `/v1/leagues` | all matches in the window; live matches; leagues (used by the websites) |
| `/v1/seasons/:id/stats`, `/v1/teams/:id/results`, `/v1/h2h/:a/:b` | season leaderboard; team form; head-to-head (used by the websites) |
| `/v1/live/stream` | Server-Sent Events: `snapshot` (all live matches) on connect, then `patch` events (`{ id: LivePatch \| null }`); `: ping` every 25s |

Errors are always `{ error: { code, message } }`. A provider problem (outage, request budget used up) is a 503
`data_unavailable` with `Retry-After`.

**Tokens:** the access token is a 15-minute JWT. The refresh token lasts 60 days (renewed on each use) and is
**single-use**: every refresh returns a new one, and replaying an old one ends that session. Clients must keep
only one refresh in flight at a time.

**Codes:** 6 digits, valid 5 minutes, 5 attempts, single-use. Limits: 1 send per 60s and 5 per hour per
email/phone, 20 per hour per IP.

## Develop

```sh
npm install
cp .env.example .env          # fill secrets; uncomment the local DATABASE_URL + DB_POOL_MAX=1
npm run db:dev                # local Postgres (PGlite) on :5432, data in .pgdata/
npm run dev                   # API on :3000, codes printed to the console
npm test                      # end-to-end auth tests (in-memory Postgres)
npm run typecheck
```

## Deploy (VPS)

```sh
docker compose up -d --build  # Postgres + API; migrations run on API start
```

Caddy: `api.livematch.co { reverse_proxy 127.0.0.1:3200 }`.
