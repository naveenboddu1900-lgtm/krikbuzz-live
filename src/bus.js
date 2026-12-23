const EventEmitter = require("events");
const config = require("./config");

const CHANNEL = "krikbuzz:events";

class EventBus extends EventEmitter {
  constructor() {
    super();
    this.mode = "in-memory";
    this.pub = null;
    this.sub = null;
  }

  async init() {
    if (!config.redisUrl) {
      this.mode = "in-memory";
      return this.mode;
    }
    try {
      const redis = require("redis");
      this.pub = redis.createClient({ url: config.redisUrl });
      this.sub = this.pub.duplicate();
      this.pub.on("error", (err) => console.error("Redis pub error:", err.message));
      this.sub.on("error", (err) => console.error("Redis sub error:", err.message));
      await this.pub.connect();
      await this.sub.connect();
      await this.sub.subscribe(CHANNEL, (raw) => {
        try {
          const event = JSON.parse(raw);
          this.emit("event", event);
        } catch (err) {
          console.error("Invalid Redis event payload:", err.message);
        }
      });
      this.mode = "redis";
      console.log(`EventBus connected via Redis pub/sub (${config.instanceId})`);
    } catch (error) {
      console.warn(
        `Redis unavailable (${error.message}); falling back to in-memory bus.`
      );
      this.mode = "in-memory";
    }
    return this.mode;
  }

  async publish(matchId, payload) {
    const envelope = {
      matchId,
      origin: config.instanceId,
      payload,
      publishedAt: Date.now()
    };
    if (this.mode === "redis" && this.pub) {
      await this.pub.publish(CHANNEL, JSON.stringify(envelope));
    } else {
      this.emit("event", envelope);
    }
  }

  async close() {
    try {
      if (this.sub) await this.sub.quit();
      if (this.pub) await this.pub.quit();
    } catch {
      // Ignore shutdown errors
    }
  }
}

module.exports = { EventBus };
