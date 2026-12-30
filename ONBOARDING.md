# LiveMatch: start here

LiveMatch is a cricket live-score product: an Android/iOS app and three websites, all fed by one backend.
This page is the map. Each repo's README has the details for working in it.

## 1. The four repos

| Repo | What it is | Runs where |
|---|---|---|
| `live-score-api` | The backend. One Node/Fastify API and one Postgres database. Every client talks only to this. | VPS `89.167.88.216`, Docker, `https://api.livematch.co` |
| `live-score-app` | The mobile app (Expo / React Native, Android first, iOS later) | Users' phones; builds made on Expo EAS |
| `live_score` | The website (Next.js). The same code serves two domains. | `livematch.co` on the VPS (Docker) and `ipllivescore.live` on Hostinger |
| `live-score-admin` | The admin panel (Vite + React): articles, home banners, announcements, admins | `https://admin.livematch.co`, static files on the VPS (`/srv/livematch-admin`) |

## 2. How it fits together

```
Phone app ─┐
Websites ──┼──HTTPS──► Caddy (VPS) ──► API container :3200 ──► Postgres container
           │                              │
           │                              ├─► Sportmonks          cricket data (paid, rate-limited)
           │                              ├─► Currents API         news (background-job-server)
           │                              ├─► Cloudinary          images uploaded in the admin panel
           │                              ├─► CPXBOAT             WhatsApp sign-in codes
           │                              ├─► Google/Apple/FB     verify social sign-in
           │                              └─► Expo push ─► Firebase (Android) / APNs (iPhone)
           └── websites also hold one open connection to /v1/live/stream for live scores
```

- **Cricket data is never stored**, only cached in memory. Each Sportmonks result is fetched once and shared by
  every user (a live match refreshes every 20 s), and a budget guard stops the API from going over the Sportmonks
  plan. Don't add code that calls Sportmonks per user.
- **Postgres holds people and content**: accounts, sessions, predictions, phones registered for alerts, and the
  articles, banners and announcements written in the admin panel.
- **A live poller** inside the API checks Sportmonks every 5 s while a match is live. It streams score changes to
  the websites and sends push alerts (match start, wicket, result) to phones following those teams.

## 3. What the product does today

- Live scores, fixtures by day, series, teams, players, rankings, stats, news (English and Hindi)
- Match page: Live tab (this over, batters, bowler, animated ball headline, spoken commentary), scorecard,
  commentary, info
- Sign-in: WhatsApp code and Google (Apple ready on the backend, Facebook built but not switched on)
- Follow teams, then get push alerts for their matches
- Predictions game: pick a winner and earn +10 points, with badges and weekly/monthly/all-time leaderboards. It's
  free to play: points can never be bought or exchanged for money. Keep it that way, because real-money gaming is
  banned in India.
- Settings: language (English/Hindi), theme (system/light/dark), notifications, delete account

## 4. Accounts and access

Each new developer should get **their own** login or role. Never share the owner's passwords, `.env` files or
root SSH key.

| Service | Used for | What to give a developer |
|---|---|---|
| GitHub (private repos) | Code | Collaborator access |
| Expo (`ashu912941`) | App builds (EAS), push service | Invite to the Expo account as Developer |
| Firebase project `livescore-521c5` | Android push only | Usually nothing; the key is already uploaded to EAS |
| Google Cloud project `livematch` | Google sign-in client IDs | Only if they work on sign-in |
| VPS (root SSH) | Running the API and website | Their own SSH key; ideally a non-root user that can run `docker compose` |
| Sportmonks, CPXBOAT, Cloudinary, Hostinger | Data, WhatsApp, image hosting, second website host | Owner keeps these. Developers don't need them to work locally on the app. |

Secrets live only in `.env` files on the server (chmod 600) and in EAS. **Nothing secret is ever committed.**
Each repo's `.gitignore` covers `.env` and Firebase key files.

## 5. First day

1. **App only** (most common): clone `live-score-app`, run `npm install`, then `npx expo start`. It uses the live API
   (`EXPO_PUBLIC_API_URL=https://api.livematch.co` in `.env`), so no backend setup is needed. Install the
   development build APK (ask for the latest EAS link) and connect it to Metro on the same Wi-Fi.
2. **Backend**: clone `live-score-api` and follow its README. Running `npm run db:dev` starts a local throwaway
   Postgres, and `npm test` needs no internet, keys or database.
3. Read the request flow in the API README ("A request, start to finish") before changing data code.

## 6. Team rules

- **No code comments.** The code should explain itself through clear names and small functions, and the
  explanations live in these docs. If something is surprising, rename it or put the reason in the docs or the commit
  message.
- **No duplicated code.** If you copy a block a second time, make it a shared helper (examples: `lib/storage.ts`,
  `components/ErrorState.tsx`, `test/setup.ts`).
- **Keep it simple.** Use the smallest change that works. No abstractions "for later" and no new library when a
  few lines do the job.
- **Every user-facing string goes through `useT()`**, with both English and Hindi. Every colour comes from the
  theme (`useColors()` or classes like `bg-card text-ink`).
- **The backend has tests.** Add or adjust one with any logic change, and `npm test` must pass before deploying.
- **Commits**: one topic each, with a message that says what changed and why. Never commit `.env`, keys or
  `serviceAccount.json`.

## 7. Shipping

| What | How |
|---|---|
| API | `npm test`, then copy the changed files to `/opt/live-score-api` on the VPS and run `docker compose up -d --build api`. Migrations run on start. Check `curl localhost:3200/health`. |
| App (testing) | `npx eas-cli build --profile development --platform android`, then install the APK from the build page |
| App (Play Store) | `npx eas-cli build --profile production --platform android`, then upload the AAB in Google Play Console |
| Website | VPS: `/opt/livescore`, `git pull`, then `docker compose --env-file .env.local up -d --build`. Hostinger: redeploy from its panel. |
| Admin panel | `npm run build`, then copy `dist/` to `/srv/livematch-admin` on the VPS. Caddy serves it and forwards `/v1` to the API. |

## 8. Open items

- Privacy policy and account-deletion pages on the website (needed for the Play Store)
- Production Android build and Google Play listing
- Sign in with Apple, before any iPhone release
- The repos have no Git remote yet: push them to private GitHub repos before anyone else starts
- Rotate the Sportmonks token (it was shared in plain text once)
