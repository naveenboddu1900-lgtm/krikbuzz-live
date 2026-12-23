# Krikbuzz Live — 20-Minute AI Walkthrough Guide

Use this reference to explain every design decision clearly during the Round 2 walkthrough.

## 1. How a reconnecting fan gets missed balls (no gaps, no duplicates, before live ones)

Implemented in [src/wsHub.js](../src/wsHub.js):

1. On the client ([public/app.js](../public/app.js)), `state.seq` tracks the highest ball `seq` already rendered and `state.seenSeq` deduplicates any repeat message.
2. When the socket drops and reconnects, the client opens:
   `/ws?matchId=demo&since=<lastSeenSeq>`
3. On the server (`WsHub.onConnection`):
   - It creates per-socket state with `replaying: true`, `lastSentSeq: since`, and an in-memory `queue: []`.
   - It registers the socket in `matchClients` **before** reading the missed balls, so no live ball produced during replay can slip through.
   - Any live ball broadcast while `replaying === true` is pushed into `meta.queue` instead of being sent early.
   - All stored balls with `ball.seq > since` are sorted ascending and sent first, updating `meta.lastSentSeq`.
   - Once replay completes, `meta.replaying = false`, and `meta.queue` drains in order — skipping any ball with `seq <= meta.lastSentSeq`.
4. **Result:** strictly increasing `seq`, zero missed balls, zero duplicates, even if a live ball fires mid-reconnect.

## 2. How we stop the AI from inventing stats

Implemented in [src/ai.js](../src/ai.js):

1. **Zero invented context:** Both commentary (`generateCommentary`) and Q&A (`askMatch`) receive **only** structured JSON facts computed deterministically from stored balls in [src/stats.js](../src/stats.js) (`computeScorecard`, `computeBattingStats`, `computeBowlingStats`).
2. **Numeric grounding verifier (`isNumericallyGrounded`):** Before returning any LLM output (commentary, Q&A, or innings summary), we extract every number using regex and verify that **every single number appears in the serialized facts object**. If an LLM hallucinates even one number (e.g. says `99` runs when total is `42`), its response is rejected automatically.
3. **Explicit refusal + deterministic fallback:** Speculative/off-topic questions (weather, future winner, player salary, etc.) are refused cleanly. If no LLM key is set, or the LLM times out, or verification fails, the app serves a deterministic answer built strictly from `stats.js`.
4. **Never blocks the live feed:** The simulator broadcasts the ball immediately with grounded template commentary. Optional remote LLM commentary runs asynchronously and arrives later as a `commentary_update` event.

## 3. What breaks first at 100,000 concurrent fans (and how to fix it)

| Bottleneck at 100k fans | Why it breaks first | Production fix |
| --- | --- | --- |
| **Single Node.js WebSocket fan-out loop** | Serializing & writing 100k WS frames on one event loop saturates CPU/memory and exceeds the 1s SLA. | Run a fleet of stateless WS edge nodes behind an L4/L7 LB + **Redis pub/sub** (already wired in `src/bus.js` + `docker-compose.yml`), or use NATS/Kafka. Shard fan-out per match room. |
| **File-based JSON persistence (`data.json`)** | Full-snapshot writes don't scale horizontally across instances or handle high write throughput. | Move persistent state to **PostgreSQL** (append-only `balls` table indexed by `(match_id, seq)`) + **Redis** hot cache for the latest scorecard and replay tail. |
| **Hot-path HTTP polling (`GET /balls?since=0`)** | 100k reconnecting clients after a blip trigger a thundering herd on the API. | Serve initial snapshot & replay chunks from Redis/CDN edge cache (`s-maxage`), add jittered exponential backoff on client reconnect (already started in `app.js`), and cap replay window size. |
| **LLM rate limits / latency on chat & Q&A** | 100k fans asking questions or chatting simultaneously will exhaust API quotas. | Pre-compute shared match commentary/summaries once per ball (fan out to all), cache repeated Q&A intents, rate-limit per user (`5/10s` already enforced), and run fast local toxicity pre-filtering before calling an LLM. |
| **OS file descriptors & TCP limits** | Default Linux `ulimit -n` (~1024) caps concurrent sockets far below 100k. | Raise `nofile` limits, tune `somaxconn`/ephemeral ports, keep `perMessageDeflate: false` (already set in `WsHub`) to save ~300KB RAM per idle socket. |

## 4. Key File Map

- `server.js` — Express REST API contract, side-effect orchestration, graceful shutdown
- `src/config.js` — `.env` loader & environment configuration
- `src/store.js` — Atomic debounced persistence + bounded ball/chat storage
- `src/auth.js` — `bcryptjs` hashing, JWT issuing/verification, `fan`/`admin` middleware
- `src/stats.js` — Pure cricket scoring math (legal balls only for overs & run rate)
- `src/simulator.js` — Realistic looping T20 simulator with wides, no-balls, wickets, innings transitions
- `src/ai.js` — Gemini / Groq / OpenRouter chain + numeric grounding verifier + moderation + innings summary
- `src/bus.js` — EventBus switching cleanly between in-memory and Redis pub/sub
- `src/wsHub.js` — Replay-before-live WebSocket hub with heartbeat and dedupe
- `public/app.js` — Mobile-first PWA client, zero-XSS rendering, voice Ask, wicket notifications
- `test/contract.test.js` & `test/load.test.js` — Automated contract, grounding, and 50-client latency tests
