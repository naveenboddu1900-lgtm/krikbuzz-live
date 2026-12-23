const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { WebSocket } = require("ws");

const root = path.join(__dirname, "..");
const port = 3600 + Math.floor(Math.random() * 100);
const dataFile = path.join(root, `test-load-${process.pid}.json`);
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
  throw new Error("Load test server did not start");
}

before(async () => {
  serverProc = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_FILE: dataFile,
      JWT_SECRET: "load-test-secret",
      ENABLE_SIMULATOR: "false",
      LLM_PROVIDER: "local"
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

test("M3 Load: 50 concurrent WebSocket clients receive every ball within 1000ms", async () => {
  const signup = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@krikbuzz.local",
      password: "password1",
      name: "Load Admin"
    })
  });
  const { token } = await signup.json();

  const CLIENT_COUNT = 50;
  const sockets = [];
  const arrivalTimes = new Map();

  let resolveAll;
  const allReceived = new Promise((resolve, reject) => {
    resolveAll = resolve;
    setTimeout(() => reject(new Error(`Only ${arrivalTimes.size}/${CLIENT_COUNT} received ball`)), 3000);
  });

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, idx) => {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=demo&since=0`);
        sockets.push(ws);
        ws.on("open", resolve);
        ws.on("error", reject);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw);
          if (msg.type === "ball" && msg.seq === 1) {
            arrivalTimes.set(idx, performance.now());
            if (arrivalTimes.size === CLIENT_COUNT) resolveAll();
          }
        });
      });
    })
  );

  const startedAt = performance.now();
  const simRes = await fetch(`${base}/api/matches/demo/simulate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(simRes.status, 201);

  await allReceived;
  const maxLatencyMs = Math.max(...arrivalTimes.values()) - startedAt;

  for (const ws of sockets) ws.close();

  assert.equal(arrivalTimes.size, CLIENT_COUNT);
  assert.ok(
    maxLatencyMs < 1000,
    `Expected all 50 clients within 1000ms, got ${maxLatencyMs.toFixed(1)}ms`
  );
  console.log(`50-client fan-out max latency: ${maxLatencyMs.toFixed(1)}ms`);
});
