# Krikbuzz Live

Mobile-first real-time cricket match centre with grounded AI commentary, predictions, live leaderboard, moderated fan chat, voice Q&A, offline PWA support, and optional Redis pub/sub multi-instance scaling. Built for **India AI Open — Round 2 (Full Stack Developer)**.

## What's Included

### Mandatory (M1–M7)
- **M1 Auth & Roles:** Signup/login with `bcryptjs` password hashing + JWT Bearer tokens; `fan` and `admin` roles enforced server-side (`ADMIN_EMAILS`).
- **M2 Live Feed & Scorecard:** Monotonically increasing integer `seq` per ball, legal vs illegal deliveries (`wide`, `no-ball`), exact runs/wickets/overs (legal balls only)/run rate/extras, batting & bowling tables.
- **M3 Realtime:** Native WebSocket hub at `/ws?matchId=<id>&since=<seq>` with zero-gap ordered reconnect replay before live fan-out, ping/pong heartbeat, and sub-second fan-out tested with 50 concurrent clients.
- **M4 Predictions & Leaderboard:** Predict runs bucket (`0-5`, `6-10`, `11+`) before an over begins; locked once started (`HTTP 409`), duplicate rejected (`HTTP 409`), scored automatically (`10` exact / `3` adjacent / `0` otherwise), live WS leaderboard updates.
- **M5 Fan Chat:** Realtime match chat, sliding-window rate limit (5 messages / 10s → `HTTP 429`), local + optional LLM safety moderation (`HTTP 422`).
- **M6 Grounded AI:**
  - Non-blocking per-ball commentary (instant grounded template first, async LLM upgrade).
  - **Ask the Match** backed strictly by stored ball facts, numeric grounding verifier to block hallucinated stats, and explicit refusal for unanswerable questions.
  - Supports **Gemini**, **Groq**, and **OpenRouter** (`LLM_PROVIDER=auto|gemini|groq|openrouter|local`) with automatic fallback to the local deterministic grounded engine.
- **M7 Product Quality:** Mobile-first responsive broadcast UI, tabs on small screens, loading skeletons, empty/error states, offline banner, keyboard navigation, skip link, ARIA live regions.

### Good to Have (G1–G2)
- **G1 Multi-Instance Redis Scaling:** Set `REDIS_URL` or run `docker compose up --build` (2 Node instances behind Nginx + Redis pub/sub).
- **G2 AI Innings Summary:** Generates 3 grounded highlights automatically when each innings ends and pushes them live over WS.

### Bonus
- **Wicket Push Notifications** (Web Notifications API toggle + in-app toast alerts)
- **Offline PWA Scorecard** (`manifest.json`, `sw.js`, cached app shell + last saved scorecard)
- **Voice "Ask the Match"** (Web Speech API mic input + optional read-aloud toggle)

## Quick Start

```bash
npm install
cp .env.example .env   # optional — works out of the box without API keys
npm start
```

Open `http://localhost:3000`.

### Test Logins
- **Admin account:** Sign up with `admin@krikbuzz.local` (any 6+ char password) to get the `admin` role and unlock `+ Simulate Ball` / `POST /api/matches/:id/simulate`.
- **Fan account:** Sign up with any other email (e.g. `fan@example.com`, password `secret12`) to get the `fan` role for predictions, leaderboard, and fan chat.

### Feature Status
| Requirement | Status | Details |
| --- | --- | --- |
| **M1 Auth & Roles** | Done | `bcryptjs` + JWT Bearer tokens; `fan` & `admin` roles enforced server-side |
| **M2 Live Feed & Scorecard** | Done | Monotonic `seq`, legal-ball-only overs/RR, wides/no-balls, batting & bowling tables |
| **M3 Realtime & Replay** | Done | `/ws?matchId=<id>&since=<seq>` replay-before-live queue; 50 clients in ~7–20 ms |
| **M4 Predictions & Leaderboard** | Done | Over-start lock (`409`), no duplicates (`409`), `+10`/`+3` scoring, live WS updates |
| **M5 Fan Chat** | Done | Realtime WS chat, 5 msgs / 10s rate limit (`429`), safety/AI moderation (`422`) |
| **M6 Grounded AI** | Done | Non-blocking ball commentary + numeric grounding verifier + refusal on unknown stats |
| **M7 Product Quality** | Done | White/brown responsive PWA, login gate, IPL/T20/ODI/Test/U19 & Men/Women rows, ARIA |
| **G1 Redis Multi-Instance** | Done | `src/bus.js` + `docker-compose.yml` (2 Node instances + Nginx + Redis) |
| **G2 AI Innings Summary** | Done | 3 grounded highlights emitted automatically at innings end |
| **Bonus (PWA, Push, Voice)** | Done | Offline scorecard (`sw.js`), wicket browser notifications, Voice Ask the Match |

### AI Usage Log
- Built iteratively with AI coding assistance for scaffolding, Express/WebSocket hub implementation, PWA UI styling, MS Dhoni `#7` emblem generation, and test suite verification.
- All core logic (sequence replay ordering, cricket legal-ball math, prediction locking/scoring, rate limiting, and numeric anti-hallucination verification) was reviewed and verified with automated contract and 50-client load tests (`npm test`).

### Run Multi-Instance Redis Setup (G1)

```bash
docker compose up --build
```

## API Contract

| Method & Path | Description |
| --- | --- |
| `GET /api/health` | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | `{ email, password, name }` → `{ token, user }` |
| `POST /api/auth/login` | `{ email, password }` → `{ token, user }` |
| `GET /api/auth/me` | Bearer auth → `{ user }` |
| `GET /api/matches` | List matches with live scorecards |
| `GET /api/matches/:id/balls?since=<seq>` | `{ balls: [...] }` every ball with `seq > since` |
| `WS /ws?matchId=<id>&since=<seq>` | Replay missed balls in order, then live JSON events |
| `POST /api/matches/:id/predictions` | Bearer auth `{ innings, over, bucket }` |
| `GET /api/matches/:id/leaderboard` | `{ leaderboard: [...] }` |
| `POST /api/matches/:id/chat` | Bearer auth `{ text }` (`422` moderated, `429` rate limit) |
| `POST /api/matches/:id/ask` | `{ question }` → `{ answer, source, grounded }` |
| `POST /api/matches/:id/simulate` | Admin Bearer auth → emits next ball |

## Tests

```bash
npm test              # Runs contract tests + 50-client WS load test
npm run test:contract
npm run test:load
```

## Walkthrough Prep

See [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) for concise notes on reconnect replay, anti-hallucination guardrails, and scaling to 100,000 fans.
