const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { WebSocket } = require("ws");

const { computeScorecard } = require("../src/stats");
const { isNumericallyGrounded } = require("../src/ai");

const root = path.join(__dirname, "..");
const port = 3400 + Math.floor(Math.random() * 100);
const dataFile = path.join(root, `test-contract-${process.pid}.json`);
const base = `http://localhost:${port}`;
let serverProc;

async function waitForServer() {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Test server failed to start");
}

async function reqJson(url, options = {}) {
  const res = await fetch(url, options);
  const body = await res.json();
  return { res, body };
}

before(async () => {
  serverProc = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_FILE: dataFile,
      JWT_SECRET: "contract-test-secret",
      ENABLE_SIMULATOR: "false",
      LLM_PROVIDER: "local",
      OVERS_PER_INNINGS: "2"
    },
    stdio: "ignore"
  });
  await waitForServer();
});

after(async () => {
  if (serverProc) serverProc.kill();
  await new Promise((r) => setTimeout(r, 120));
  for (const suffix of ["", ".tmp"]) {
    if (fs.existsSync(dataFile + suffix)) fs.unlinkSync(dataFile + suffix);
  }
});

test("M1: health, signup, login, roles (fan vs admin)", async () => {
  const health = await reqJson(`${base}/api/health`);
  assert.equal(health.res.status, 200);
  assert.equal(health.body.status, "ok");

  const fanSignup = await reqJson(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "fan@test.local", password: "password1", name: "Fan One" })
  });
  assert.equal(fanSignup.res.status, 201);
  assert.equal(fanSignup.body.user.role, "fan");
  assert.ok(fanSignup.body.token);

  const fanLogin = await reqJson(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "fan@test.local", password: "password1" })
  });
  assert.equal(fanLogin.res.status, 200);
  assert.ok(fanLogin.body.token);

  // Fan cannot call admin simulate endpoint
  const denied = await reqJson(`${base}/api/matches/demo/simulate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fanLogin.body.token}` }
  });
  assert.equal(denied.res.status, 403);

  // Admin can simulate balls
  const adminSignup = await reqJson(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@krikbuzz.local",
      password: "password1",
      name: "Admin User"
    })
  });
  assert.equal(adminSignup.res.status, 201);
  assert.equal(adminSignup.body.user.role, "admin");

  const sim = await reqJson(`${base}/api/matches/demo/simulate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${adminSignup.body.token}` }
  });
  assert.equal(sim.res.status, 201);
  assert.equal(sim.body.ball.type, "ball");
  assert.equal(sim.body.ball.seq, 1);
});

test("M2: scorecard counts legal balls only for overs and run rate", () => {
  const mockMatch = {
    innings: 1,
    cycle: 1,
    oversPerInnings: 2,
    battingTeam: "India",
    bowlingTeam: "Australia",
    target: null,
    balls: [
      { cycle: 1, innings: 1, runs: 4, wicket: false, legal: true },
      { cycle: 1, innings: 1, runs: 1, wicket: false, legal: false, extraType: "wide", extras: 1 },
      { cycle: 1, innings: 1, runs: 1, wicket: false, legal: false, extraType: "noball", extras: 1 },
      { cycle: 1, innings: 1, runs: 6, wicket: false, legal: true },
      { cycle: 1, innings: 1, runs: 0, wicket: true, legal: true }
    ]
  };
  const card = computeScorecard(mockMatch);
  assert.equal(card.runs, 12);
  assert.equal(card.wickets, 1);
  assert.equal(card.legalBalls, 3);
  assert.equal(card.overs, "0.3");
  assert.equal(card.extras, 2);
  assert.equal(card.runRate, "24.00");
});

test("M4: predictions locking, duplicate rejection, scoring (+10/+3), and leaderboard", async () => {
  const adminLogin = await reqJson(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@krikbuzz.local", password: "password1" })
  });
  const fanLogin = await reqJson(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "fan@test.local", password: "password1" })
  });
  const fanHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${fanLogin.body.token}`
  };
  const adminHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${adminLogin.body.token}`
  };

  // Over 1 has already started (1 ball simulated) -> must be locked (409)
  const locked = await reqJson(`${base}/api/matches/demo/predictions`, {
    method: "POST",
    headers: fanHeaders,
    body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" })
  });
  assert.equal(locked.res.status, 409);

  // Over 2 has not started yet -> allowed (201)
  const placed = await reqJson(`${base}/api/matches/demo/predictions`, {
    method: "POST",
    headers: fanHeaders,
    body: JSON.stringify({ innings: 1, over: 2, bucket: "6-10" })
  });
  assert.equal(placed.res.status, 201);

  // Duplicate prediction for same over -> rejected (409)
  const dup = await reqJson(`${base}/api/matches/demo/predictions`, {
    method: "POST",
    headers: fanHeaders,
    body: JSON.stringify({ innings: 1, over: 2, bucket: "11+" })
  });
  assert.equal(dup.res.status, 409);

  // Simulate enough balls to complete both overs (OVERS_PER_INNINGS=2)
  for (let i = 0; i < 16; i += 1) {
    const matches = await reqJson(`${base}/api/matches`);
    if (matches.body.matches[0].innings === 2) break;
    await reqJson(`${base}/api/matches/demo/simulate`, { method: "POST", headers: adminHeaders });
  }

  const lb = await reqJson(`${base}/api/matches/demo/leaderboard`);
  assert.equal(lb.res.status, 200);
  assert.ok(lb.body.leaderboard.length >= 1);
  assert.ok([0, 3, 10].includes(lb.body.leaderboard[0].points));
});

test("M5: fan chat moderation (422) and rate limiting (5/10s -> 429)", async () => {
  const signup = await reqJson(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "chat@test.local", password: "password1", name: "Chatter" })
  });
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${signup.body.token}`
  };

  // Moderation blocks abusive content with HTTP 422
  const abusive = await reqJson(`${base}/api/matches/demo/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "you are a stupid idiot" })
  });
  assert.equal(abusive.res.status, 422);

  // 5 valid messages succeed
  for (let i = 0; i < 5; i += 1) {
    const ok = await reqJson(`${base}/api/matches/demo/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: `Great shot #${i + 1}!` })
    });
    assert.equal(ok.res.status, 201);
  }

  // 6th message within 10s hits HTTP 429
  const limited = await reqJson(`${base}/api/matches/demo/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "Too fast message" })
  });
  assert.equal(limited.res.status, 429);
});

test("M6: grounded Ask the Match refuses unanswerable questions & verifier blocks hallucinated stats", async () => {
  const top = await reqJson(`${base}/api/matches/demo/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Who is the top scorer?" })
  });
  assert.equal(top.res.status, 200);
  assert.ok(typeof top.body.answer === "string" && top.body.answer.length > 0);

  const refuse = await reqJson(`${base}/api/matches/demo/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Will it rain tomorrow and what is the umpire salary?" })
  });
  assert.equal(refuse.res.status, 200);
  assert.match(refuse.body.answer, /can't answer|only answer/i);

  // Numeric grounding verifier catches invented numbers
  const facts = { runs: 42, wickets: 2, overs: "3.4" };
  assert.equal(isNumericallyGrounded("Team is 42/2 after 3.4 overs.", facts), true);
  assert.equal(isNumericallyGrounded("Team is 99/2 after 3.4 overs.", facts), false);
});

test("M3: WebSocket reconnect replays every missed ball in strict ascending order", async () => {
  const ballsResp = await reqJson(`${base}/api/matches/demo/balls?since=0`);
  const total = ballsResp.body.balls.length;
  assert.ok(total >= 5);

  const since = 2;
  const expectedCount = ballsResp.body.balls.filter((b) => b.seq > since).length;

  const received = await new Promise((resolve, reject) => {
    const out = [];
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=demo&since=${since}`);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`Replay timed out (${out.length}/${expectedCount})`));
    }, 3000);
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === "ball") out.push(msg.seq);
      if (out.length === expectedCount) {
        clearTimeout(timer);
        ws.close();
        resolve(out);
      }
    });
    ws.on("error", reject);
  });

  assert.equal(received.length, expectedCount);
  for (let i = 1; i < received.length; i += 1) {
    assert.ok(received[i] > received[i - 1], `Out of order seq: ${received[i - 1]} -> ${received[i]}`);
  }
});

test("Real Live Matches endpoint requires auth (401 without token) and responds cleanly with token", async () => {
  const unauth = await reqJson(`${base}/api/live/matches`);
  assert.equal(unauth.res.status, 401);

  const login = await reqJson(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "fan@test.local", password: "password1" })
  });
  const authed = await reqJson(`${base}/api/live/matches`, {
    headers: { Authorization: `Bearer ${login.body.token}` }
  });
  assert.equal(authed.res.status, 200);
  assert.equal(typeof authed.body.configured, "boolean");
  assert.ok(Array.isArray(authed.body.matches));
});
