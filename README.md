# live-score-api

Central backend for the Live Score websites and mobile app, served at `https://api.livematch.co`.
One Fastify service + one Postgres. Phase 1: passwordless sign-in with one-time codes (email or SMS).

## Endpoints

| Method | Path | Body / header | Returns |
|---|---|---|---|
| GET | `/health` | | `{ ok: true }` |
| POST | `/v1/auth/otp/request` | `{ channel: "email" \| "sms", identifier }` | 202 `{ sent, expiresIn, resendIn }` |
| POST | `/v1/auth/otp/verify` | `{ channel, identifier, code }` | `{ accessToken, refreshToken, expiresIn, user }` |
| POST | `/v1/auth/refresh` | `{ refreshToken }` | new `{ accessToken, refreshToken, expiresIn }` |
| POST | `/v1/auth/logout` | `{ refreshToken }` | 204 |
| GET | `/v1/auth/me` | `Authorization: Bearer <accessToken>` | `{ user }` |

Errors are always `{ error: { code, message } }`.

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
