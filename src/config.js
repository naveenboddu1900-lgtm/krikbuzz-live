const path = require("path");
const fs = require("fs");

// Minimal .env loader so the project runs without extra dotenv dependency.
function loadDotEnv() {
  const envPath = path.join(__dirname, "..", ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

function parseList(raw, fallback) {
  const source = raw === undefined ? fallback : raw;
  return new Set(
    String(source || "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
  );
}

function parseBool(raw, fallback) {
  if (raw === undefined || raw === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(raw).trim().toLowerCase());
}

const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "development",
  instanceId: process.env.INSTANCE_ID || `node-${process.pid}`,
  jwtSecret: process.env.JWT_SECRET || "dev-only-change-me-before-production",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  allowedOrigins: process.env.ALLOWED_ORIGINS || "*",
  dataFile: path.resolve(
    process.env.DATA_FILE || path.join(__dirname, "..", "data.json")
  ),
  ballIntervalMs: Math.max(250, Number(process.env.BALL_INTERVAL_MS || 2500)),
  enableSimulator: parseBool(process.env.ENABLE_SIMULATOR, true),
  maxStoredBalls: Math.max(500, Number(process.env.MAX_STORED_BALLS || 5000)),
  maxStoredChat: Math.max(100, Number(process.env.MAX_STORED_CHAT || 500)),
  adminEmails: parseList(process.env.ADMIN_EMAILS, "admin@krikbuzz.local"),
  redisUrl: process.env.REDIS_URL || "",
  llm: {
    provider: (process.env.LLM_PROVIDER || "auto").trim().toLowerCase(),
    timeoutMs: Math.max(1000, Number(process.env.LLM_TIMEOUT_MS || 6000)),
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    geminiModel: process.env.GEMINI_MODEL || "gemini-2.0-flash",
    groqApiKey: process.env.GROQ_API_KEY || "",
    groqModel: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
    openRouterApiKey: process.env.OPENROUTER_API_KEY || "",
    openRouterModel:
      process.env.OPENROUTER_MODEL || "meta-llama/llama-3.1-8b-instruct:free"
  },
  chatRateLimit: {
    maxMessages: 5,
    windowMs: 10_000
  },
  liveApi: {
    provider: (process.env.LIVE_API_PROVIDER || "auto").trim().toLowerCase(),
    cricApiKey: (process.env.CRICAPI_KEY || "").trim(),
    rapidApiKey: (process.env.RAPIDAPI_KEY || "").trim(),
    rapidApiHost: (process.env.RAPIDAPI_HOST || "cricbuzz-cricket.p.rapidapi.com").trim(),
    cacheTtlMs: Math.max(10_000, Number(process.env.LIVE_CACHE_TTL_MS || 30_000))
  }
};

module.exports = config;
