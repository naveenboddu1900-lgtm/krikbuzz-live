# Krikbuzz Live — Architecture

## 1. System Diagram

```text
+-------------------------------------------------------------------+
|  Mobile-First PWA Client (public/index.html, app.js, sw.js)       |
|  - Login Gate + JWT Bearer Storage (Incognito-safe fallback)      |
|  - 13 Worldwide Matches (IPL/WPL, T20, ODI, Test, U19, Men/Women) |
|  - WebSocket Client (/ws?matchId=<id>&since=<seq>) + Dedupe       |
|  - Predictions, Fan Chat, Voice "Ask the Match", Wicket Alerts    |
+---------------------------------+---------------------------------+
                                  | HTTPS REST + WSS
                                  v
+-------------------------------------------------------------------+
|  Node.js / Express + ws Server (server.js)                        |
|                                                                   |
|  REST API (/api/*)            WsHub (src/wsHub.js)                |
|  - Auth & Roles (src/auth.js) - Replay-before-live queue per sock |
|  - Stats Engine (src/stats.js)- Ping/Pong heartbeat (25s)         |
|  - Predictions & Leaderboard  - perMessageDeflate: false          |
|  - Chat Moderation & 5/10s RL                                     |
+--------+--------------------+--------------------+----------------+
         |                    |                    |
         v                    v                    v
+----------------+   +-----------------+   +------------------------+
| Simulator      |   | EventBus        |   | Grounded AI Service    |
| src/simulator  |   | src/bus.js      |   | src/ai.js              |
| - 13 matches   |   | - In-memory OR  |   | - Gemini/Groq/OpenRtr  |
| - Looping demo |   |   Redis Pub/Sub |   | - Numeric verifier     |
| - Legal/extras |   |   (G1 scaling)  |   | - Local fallback       |
+--------+-------+   +-----------------+   +------------------------+
         |
         v
+-------------------------------------------------------------------+
|  Atomic Persistence (src/store.js -> data.json)                   |
|  - Debounced async write-to-temp + atomic rename                  |
|  - Bounded ball (5000) & chat (500) windows                       |
+-------------------------------------------------------------------+
```

## 2. Data Model

- **`User`**: `{ id, email, name, passwordHash (bcrypt), role ("fan" | "admin"), createdAt }`
- **`Match`**: `{ id, category ("ipl" | "t20" | "odi" | "test" | "u19"), division ("mens" | "womens" | "u19"), name, homeTeam, awayTeam, format, venue, cycle, innings, oversPerInnings, target, currentOver, ballsInCurrentOver, lastSeq, striker, nonStriker, currentBowler, balls[], predictions[], chat[], chatLimits }`
- **`Ball`**: `{ type: "ball", seq (monotonic int), matchId, cycle, innings, over, ballInOver, batsman, batsmanRuns, bowler, runs, extras, extraType ("wide" | "noball" | null), wicket, dismissal, legal, commentary, commentarySource, scorecard, timestamp }`
- **`Prediction`**: `{ id, userId, userName, cycle, innings, over, bucket ("0-5" | "6-10" | "11+"), score (10 | 3 | 0 | null), actualRuns, actualBucket }`
- **`ChatMessage`**: `{ id, userId, name, role, text, moderationSource, timestamp }`

## 3. Reconnect & Replay Ordering (`src/wsHub.js`)

1. Client tracks highest rendered `state.seq` and reconnects to `/ws?matchId=<id>&since=<seq>`.
2. Server registers the socket in `matchClients` with `{ replaying: true, lastSentSeq: since, queue: [] }` **before** reading stored balls.
3. Any live ball emitted during replay is buffered in `meta.queue` instead of sent early.
4. All stored balls with `seq > since` are sent in strict ascending `seq` order.
5. Replay finishes (`replaying = false`), then `meta.queue` drains while skipping any `seq <= lastSentSeq` — guaranteeing zero gaps and zero duplicates.

## 4. AI Grounding Guardrails (`src/ai.js`)

1. **Non-blocking commentary:** Balls broadcast immediately with deterministic template commentary; optional LLM commentary runs asynchronously and arrives as `commentary_update`.
2. **Numeric Grounding Verifier (`isNumericallyGrounded`):** Extracts every number in an LLM response and verifies it exists in the computed `stats.js` JSON snapshot. Any unverified number triggers an immediate fallback to the deterministic grounded engine.
3. **Explicit Refusal:** Out-of-scope questions (weather, future winner, salaries, etc.) are refused rather than guessed.

## 5. Key Trade-offs & Scaling to 100,000 Fans

| Decision | Trade-off | Upgrade Path at 100k Fans |
| --- | --- | --- |
| **Atomic JSON store (`data.json`)** | Zero-setup portability & fast in-memory reads; single-node write bottleneck at massive scale. | Replace with PostgreSQL (`balls` table indexed by `(match_id, seq)`) + Redis hot cache. |
| **In-memory `EventBus` default + Redis Pub/Sub (`REDIS_URL`)** | Single-node runs with zero external infra; multi-instance fan-out enabled via `docker-compose.yml`. | Run stateless WS edge fleet behind L4/L7 LB + Redis/NATS pub/sub. |
| **Grounded local fallback + optional LLM** | Works reliably with zero API keys and zero latency spikes; LLM adds richer prose when configured. | Pre-compute shared per-ball commentary once per match and cache common Q&A intents. |
