const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const config = require("./config");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role
  };
}

function issueToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, name: user.name },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

async function verifyPassword(password, hash) {
  return bcrypt.compare(String(password || ""), hash);
}

function validateSignup({ email, password, name }) {
  if (typeof email !== "string" || !EMAIL_RE.test(email.trim())) {
    return "Please provide a valid email address.";
  }
  if (typeof password !== "string" || password.length < 6) {
    return "Password must be at least 6 characters long.";
  }
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 60) {
    return "Name must be between 2 and 60 characters.";
  }
  return null;
}

function createAuthMiddleware(store) {
  function authenticate(req, res, next) {
    const header = req.get("authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) {
      return res.status(401).json({ error: "Authentication required" });
    }
    try {
      const payload = jwt.verify(token, config.jwtSecret);
      const user = store.findUserById(payload.sub);
      if (!user) {
        return res.status(401).json({ error: "Invalid or expired token" });
      }
      req.user = user;
      return next();
    } catch {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== "admin") {
      return res.status(403).json({ error: "Admin role required" });
    }
    return next();
  }

  return { authenticate, requireAdmin };
}

module.exports = {
  publicUser,
  issueToken,
  hashPassword,
  verifyPassword,
  validateSignup,
  createAuthMiddleware
};
