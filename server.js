const http = require("http");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");

const config = require("./src/config");
const { Store } = require("./src/store");
const {
  publicUser,
  issueToken,
  hashPassword,
  verifyPassword,
  validateSignup,
  createAuthMiddleware
} = require("./src/auth");
const {
  computeScorecard,
  computeBattingStats,
  computeBowlingStats,
  computeRecentOverBalls,
  computeLeaderboard
} = require("./src/stats");
const { advanceMatch } = require("./src/simulator");
const { AIService } = require("./src/ai");
const { EventBus } = require("./src/bus");
const { WsHub, parseSequence } = require("./src/wsHub");
const { LiveCricketProvider } = require("./src/liveProvider");

const app = express();
const store = new Store();
const ai = new AIService();
const bus = new EventBus();
const liveProvider = new LiveCricketProvider();
const { authenticate, requireAdmin } = createAuthMiddleware(store);

store.load();

// Basic security headers (no extra dependency required)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(
  cors({
    origin:
      config.allowedOrigins === "*"
        ? true
        : config.allowedOrigins.split(",").map((s) => s.trim())
  })
);
app.use(express.json({ limit: "32kb" }));
app.use(
  express.static(path.join(__dirname, "public"), {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith("sw.js")) {
        res.setHeader("Cache-Control", "no-cache");
      }
    }
  })
);

function matchOr404(req, res, next) {
  const match = store.getMatch(req.params.id);
  if (!match) return res.status(404).json({ error: "Match not found" });
  req.match = match;
  return next();
}

function serializeMatchSummary(match) {
  return {
    id: match.id,
    category: match.category || "t20",
    division: match.division || "mens",
    name: match.name,
    homeTeam: match.homeTeam || match.battingTeam,
    awayTeam: match.awayTeam || match.bowlingTeam,
    format: match.format,
    series: match.series || "",
    venue: match.venue || "",
    status: match.status,
    cycle: match.cycle,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    currentOver: match.currentOver,
    ballsInCurrentOver: match.ballsInCurrentOver,
    oversPerInnings: match.oversPerInnings,
    target: match.target,
    result: match.result,
    lastSeq: match.lastSeq,
    scorecard: computeScorecard(match),
    recentOver: computeRecentOverBalls(match),
    lastInningsSummary: match.lastInningsSummary,
    connectedFans: wsHub ? wsHub.connectedCount(match.id) : 0
  };
}

function emitBallAndSideEffects(match) {
  const { ball, completedOver, scoredPredictions, leaderboard, inningsCompleted } =
    advanceMatch(match, ai);
  store.scheduleSave();

  // Immediately publish ball so live feed is NEVER blocked by AI commentary.
  bus.publish(match.id, ball).catch((err) => {
    console.error("Failed to publish ball:", err.message);
  });

  if (completedOver !== null || scoredPredictions.length > 0) {
    bus
      .publish(match.id, {
        type: "leaderboard",
        matchId: match.id,
        over: completedOver,
        leaderboard: leaderboard || computeLeaderboard(match),
        scoredCount: scoredPredictions.length
      })
      .catch(() => {});
  }

  // Non-blocking AI commentary upgrade (M6a)
  if (ai.hasRemoteProvider()) {
    ai.generateCommentary(ball)
      .then((upgrade) => {
        if (!upgrade) return;
        ball.commentary = upgrade.commentary;
        ball.commentarySource = upgrade.source;
        ball.aiPending = false;
        store.scheduleSave();
        bus
          .publish(match.id, {
            type: "commentary_update",
            matchId: match.id,
            seq: ball.seq,
            commentary: upgrade.commentary,
            source: upgrade.source
          })
          .catch(() => {});
      })
      .catch(() => {});
  }

  // Non-blocking AI innings summary with 3 highlights (G2)
  if (inningsCompleted) {
    ai.generateInningsSummary(inningsCompleted)
      .then((summary) => {
        match.lastInningsSummary = summary;
        match.inningsSummaries.push(summary);
        store.scheduleSave();
        bus
          .publish(match.id, {
            type: "innings_summary",
            matchId: match.id,
            summary
          })
          .catch(() => {});
      })
      .catch(() => {});
  }

  return ball;
}

// ---------- Health & Metadata ----------
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    instanceId: config.instanceId,
    busMode: bus.mode,
    llmProviders: ai.activeProviders(),
    liveCricketProvider: liveProvider.activeProvider() || "not-configured",
    connectedClients: wsHub ? wsHub.connectedCount() : 0
  });
});

// ---------- Real Live Cricket Matches (auth required; CricAPI / RapidAPI with throttling cache) ----------
app.get("/api/live/matches", authenticate, async (req, res) => {
  try {
    const force = req.query.refresh === "1";
    const data = await liveProvider.getCurrentMatches({ force });
    return res.json(data);
  } catch (error) {
    return res.status(502).json({
      configured: Boolean(liveProvider.activeProvider()),
      provider: liveProvider.activeProvider(),
      matches: [],
      error: `Unable to reach live cricket provider: ${error.message}`
    });
  }
});

app.get("/api/live/matches/:matchId", authenticate, async (req, res) => {
  try {
    const data = await liveProvider.getMatchScorecard(req.params.matchId);
    if (!data.configured) {
      return res.status(503).json({
        error: "Live cricket API key not configured. Add CRICAPI_KEY or RAPIDAPI_KEY to .env."
      });
    }
    return res.json(data);
  } catch (error) {
    return res.status(502).json({
      error: `Unable to load live scorecard: ${error.message}`
    });
  }
});

// ---------- Auth (M1) ----------
app.post("/api/auth/signup", async (req, res) => {
  const validationError = validateSignup(req.body || {});
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }
  const email = req.body.email.trim().toLowerCase();
  const name = req.body.name.trim();
  if (store.findUserByEmail(email)) {
    return res.status(409).json({ error: "Email is already registered" });
  }
  const user = {
    id: `user-${crypto.randomUUID()}`,
    email,
    name,
    passwordHash: await hashPassword(req.body.password),
    role: config.adminEmails.has(email) ? "admin" : "fan",
    createdAt: new Date().toISOString()
  };
  store.addUser(user);
  return res.status(201).json({
    token: issueToken(user),
    user: publicUser(user)
  });
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body || {};
  const user = store.findUserByEmail(email);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return res.status(401).json({ error: "Invalid email or password" });
  }
  return res.json({
    token: issueToken(user),
    user: publicUser(user)
  });
});

app.get("/api/auth/me", authenticate, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

// ---------- Matches & Live Feed (M2 / M3) ----------
app.get("/api/matches", (req, res) => {
  res.json({
    matches: store.listMatches().map(serializeMatchSummary)
  });
});

app.get("/api/matches/:id", matchOr404, (req, res) => {
  res.json({
    match: serializeMatchSummary(req.match),
    batting: computeBattingStats(req.match),
    bowling: computeBowlingStats(req.match),
    leaderboard: computeLeaderboard(req.match),
    chat: req.match.chat.slice(-60)
  });
});

app.get("/api/matches/:id/balls", matchOr404, (req, res) => {
  const since = parseSequence(req.query.since);
  const balls = req.match.balls
    .filter((ball) => ball.seq > since)
    .sort((a, b) => a.seq - b.seq);
  res.json({ balls });
});

app.get("/api/matches/:id/scorecard", authenticate, matchOr404, (req, res) => {
  res.json({
    scorecard: computeScorecard(req.match),
    batting: computeBattingStats(req.match),
    bowling: computeBowlingStats(req.match),
    recentOver: computeRecentOverBalls(req.match),
    lastInningsSummary: req.match.lastInningsSummary
  });
});

// ---------- Predictions & Leaderboard (M4) ----------
app.get("/api/matches/:id/predictions", authenticate, matchOr404, (req, res) => {
  const mine = req.match.predictions
    .filter((p) => p.userId === req.user.id)
    .slice(-20)
    .reverse();
  res.json({ predictions: mine });
});

app.post("/api/matches/:id/predictions", authenticate, matchOr404, (req, res) => {
  const { innings, over, bucket } = req.body || {};
  const validBuckets = ["0-5", "6-10", "11+"];
  if (
    innings !== req.match.innings ||
    !Number.isInteger(over) ||
    over < 1 ||
    over > req.match.oversPerInnings ||
    !validBuckets.includes(bucket)
  ) {
    return res.status(400).json({
      error: `Provide valid innings (${req.match.innings}), over (1-${req.match.oversPerInnings}), and bucket (0-5, 6-10, 11+).`
    });
  }

  const hasStarted =
    over < req.match.currentOver ||
    (over === req.match.currentOver && req.match.ballsInCurrentOver > 0);
  if (hasStarted) {
    return res.status(409).json({
      error: `Predictions for over ${over} are locked because the over has started.`
    });
  }

  const duplicate = req.match.predictions.some(
    (p) =>
      p.userId === req.user.id &&
      (p.cycle ?? 1) === req.match.cycle &&
      p.innings === innings &&
      p.over === over
  );
  if (duplicate) {
    return res.status(409).json({
      error: `You already submitted a prediction for over ${over}.`
    });
  }

  const prediction = {
    id: `pred-${crypto.randomUUID()}`,
    userId: req.user.id,
    userName: req.user.name,
    cycle: req.match.cycle,
    innings,
    over,
    bucket,
    score: null,
    actualRuns: null,
    actualBucket: null,
    createdAt: new Date().toISOString()
  };
  req.match.predictions.push(prediction);
  store.scheduleSave();

  // Keep leaderboard updated with active participants
  bus
    .publish(req.match.id, {
      type: "leaderboard",
      matchId: req.match.id,
      leaderboard: computeLeaderboard(req.match)
    })
    .catch(() => {});

  return res.status(201).json({ prediction });
});

app.get("/api/matches/:id/leaderboard", matchOr404, (req, res) => {
  res.json({ leaderboard: computeLeaderboard(req.match) });
});

// ---------- Fan Chat + Rate Limit + AI Moderation (M5) ----------
app.get("/api/matches/:id/chat", matchOr404, (req, res) => {
  res.json({ messages: req.match.chat.slice(-60) });
});

app.post("/api/matches/:id/chat", authenticate, matchOr404, async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text || text.length > 280) {
    return res.status(400).json({ error: "Chat message must be 1 to 280 characters." });
  }

  // AI / safety moderation returns HTTP 422 before consuming rate limit slot.
  const moderation = await ai.moderateChat(text);
  if (!moderation.allowed) {
    return res.status(422).json({
      error: moderation.reason || "Message blocked by moderation.",
      moderationSource: moderation.source
    });
  }

  // Per-user sliding window: max 5 messages per 10 seconds -> HTTP 429
  const now = Date.now();
  const windowMs = config.chatRateLimit.windowMs;
  const timestamps = (req.match.chatLimits[req.user.id] || []).filter(
    (ts) => now - ts < windowMs
  );
  if (timestamps.length >= config.chatRateLimit.maxMessages) {
    const retryAfterSec = Math.ceil((windowMs - (now - timestamps[0])) / 1000);
    res.setHeader("Retry-After", String(Math.max(1, retryAfterSec)));
    return res.status(429).json({
      error: `Rate limit exceeded: max ${config.chatRateLimit.maxMessages} messages per 10 seconds.`
    });
  }
  timestamps.push(now);
  req.match.chatLimits[req.user.id] = timestamps;

  const message = {
    id: `chat-${crypto.randomUUID()}`,
    userId: req.user.id,
    name: req.user.name,
    role: req.user.role,
    text,
    moderationSource: moderation.source,
    timestamp: new Date(now).toISOString()
  };
  req.match.chat.push(message);
  store.scheduleSave();

  bus
    .publish(req.match.id, { type: "chat", ...message })
    .catch(() => {});

  return res.status(201).json({ message });
});

// ---------- Ask the Match (M6b) ----------
app.post("/api/matches/:id/ask", matchOr404, async (req, res) => {
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question || question.length > 300) {
    return res.status(400).json({ error: "Question must be 1 to 300 characters." });
  }
  const result = await ai.askMatch(req.match, question);
  return res.json(result);
});

// ---------- Admin Simulate (M1 + contract) ----------
app.post(
  "/api/matches/:id/simulate",
  authenticate,
  requireAdmin,
  matchOr404,
  (req, res) => {
    const ball = emitBallAndSideEffects(req.match);
    res.status(201).json({ ball });
  }
);

// ---------- Fallback ----------
app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API route not found" });
  }
  return res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Express error handler
app.use((err, req, res, next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON payload" });
  }
  console.error("Unhandled error:", err);
  return res.status(500).json({ error: "Internal server error" });
});

const server = http.createServer(app);
let wsHub = null;
let simulatorTimer = null;

async function start() {
  await bus.init();
  wsHub = new WsHub(server, store, bus);

  // Ensure every live match starts with balls on fresh boot
  if (config.enableSimulator) {
    for (const match of store.listMatches()) {
      if (match.balls.length === 0) {
        // Seed 3-5 quick opening balls on non-demo matches so the grid looks alive immediately
        const seedCount = match.id === "demo" ? 1 : 4;
        for (let i = 0; i < seedCount; i += 1) {
          emitBallAndSideEffects(match);
        }
      }
    }
  }

  server.listen(config.port, () => {
    console.log(
      `Krikbuzz Live listening on http://localhost:${config.port} [matches=${
        store.listMatches().length
      }, bus=${bus.mode}, llm=${
        ai.activeProviders().join(",") || "grounded-local"
      }]`
    );
  });

  if (config.enableSimulator) {
    let tick = 0;
    simulatorTimer = setInterval(() => {
      tick += 1;
      const hasWatchers = wsHub && wsHub.connectedCount() > 0;
      for (const match of store.listMatches()) {
        // Always keep "demo" ticking every interval per Round 2 contract;
        // throttle other matches when no fans are connected to conserve cloud resources.
        if (match.id === "demo" || hasWatchers || tick % 6 === 0) {
          emitBallAndSideEffects(match);
        }
      }
    }, config.ballIntervalMs);
  }
}

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down cleanly...`);
  if (simulatorTimer) clearInterval(simulatorTimer);
  if (wsHub) wsHub.close();
  await bus.close();
  try {
    await store.flushSync();
  } catch (err) {
    console.error("Final flush error:", err.message);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
