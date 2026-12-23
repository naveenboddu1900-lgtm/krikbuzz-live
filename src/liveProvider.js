const config = require("./config");

function formatScoreArray(scoreArr) {
  if (!Array.isArray(scoreArr) || scoreArr.length === 0) return [];
  return scoreArr.map((s) => ({
    inning: s.inning || "Innings",
    runs: Number(s.r ?? 0),
    wickets: Number(s.w ?? 0),
    overs: s.o !== undefined ? String(s.o) : "0.0"
  }));
}

function normalizeCricApiMatch(m) {
  const teams = Array.isArray(m.teams) && m.teams.length >= 2
    ? m.teams
    : String(m.name || "TBD vs TBD").split(" vs ").slice(0, 2);
  return {
    id: String(m.id),
    name: m.name || `${teams[0]} vs ${teams[1]}`,
    matchType: (m.matchType || "match").toUpperCase(),
    status: m.status || (m.matchEnded ? "Completed" : m.matchStarted ? "Live" : "Upcoming"),
    state: m.matchEnded ? "completed" : m.matchStarted ? "live" : "upcoming",
    venue: m.venue || "Venue TBA",
    dateTimeGMT: m.dateTimeGMT || m.date || null,
    teams,
    scores: formatScoreArray(m.score),
    provider: "cricapi"
  };
}

function normalizeRapidApiMatches(payload) {
  const out = [];
  const typeMatches = Array.isArray(payload?.typeMatches) ? payload.typeMatches : [];
  for (const group of typeMatches) {
    const seriesMatches = Array.isArray(group?.seriesMatches) ? group.seriesMatches : [];
    for (const s of seriesMatches) {
      const wrapper = s?.seriesAdWrapper;
      const matches = Array.isArray(wrapper?.matches) ? wrapper.matches : [];
      for (const item of matches) {
        const info = item?.matchInfo;
        if (!info?.matchId) continue;
        const score = item?.matchScore || {};
        const scores = [];
        for (const [key, label] of [
          ["team1Score", info.team1?.teamSName || info.team1?.teamName || "Team 1"],
          ["team2Score", info.team2?.teamSName || info.team2?.teamName || "Team 2"]
        ]) {
          const teamScore = score[key];
          if (!teamScore) continue;
          for (const innKey of ["inngs1", "inngs2"]) {
            const inn = teamScore[innKey];
            if (!inn) continue;
            scores.push({
              inning: `${label}${innKey === "inngs2" ? " 2nd Inn" : ""}`,
              runs: Number(inn.runs ?? 0),
              wickets: Number(inn.wickets ?? 0),
              overs: inn.overs !== undefined ? String(inn.overs) : "0.0"
            });
          }
        }
        const stateText = String(info.state || "").toLowerCase();
        out.push({
          id: String(info.matchId),
          name: `${info.team1?.teamName || "Team 1"} vs ${info.team2?.teamName || "Team 2"}`,
          series: info.seriesName || wrapper?.seriesName || "",
          matchType: String(info.matchFormat || group.matchType || "MATCH").toUpperCase(),
          status: info.status || info.state || "Live",
          state: stateText.includes("complete")
            ? "completed"
            : stateText.includes("progress") || stateText.includes("innings") || stateText.includes("lunch") || stateText.includes("tea")
              ? "live"
              : "upcoming",
          venue: info.venueInfo
            ? [info.venueInfo.ground, info.venueInfo.city].filter(Boolean).join(", ")
            : "Venue TBA",
          dateTimeGMT: info.startDate ? new Date(Number(info.startDate)).toISOString() : null,
          teams: [info.team1?.teamName || "Team 1", info.team2?.teamName || "Team 2"],
          scores,
          provider: "rapidapi"
        });
      }
    }
  }
  return out;
}

class LiveCricketProvider {
  constructor() {
    this.cache = { data: null, expiresAt: 0 };
    this.scorecardCache = new Map();
  }

  activeProvider() {
    const pref = config.liveApi.provider;
    const hasCricApi = Boolean(config.liveApi.cricApiKey);
    const hasRapidApi = Boolean(config.liveApi.rapidApiKey);

    if (pref === "cricapi") return hasCricApi ? "cricapi" : null;
    if (pref === "rapidapi") return hasRapidApi ? "rapidapi" : null;
    if (hasCricApi) return "cricapi";
    if (hasRapidApi) return "rapidapi";
    return null;
  }

  async fetchJson(url, headers = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) throw new Error(`Provider HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async getCurrentMatches({ force = false } = {}) {
    const provider = this.activeProvider();
    if (!provider) {
      return {
        configured: false,
        provider: null,
        cachedAt: null,
        matches: [],
        setupHint:
          "Add CRICAPI_KEY (free at cricketdata.org) or RAPIDAPI_KEY (Cricbuzz on RapidAPI) in your .env file and restart the server to load real live matches."
      };
    }

    const now = Date.now();
    if (!force && this.cache.data && now < this.cache.expiresAt) {
      return { ...this.cache.data, fromCache: true };
    }

    let matches = [];
    if (provider === "cricapi") {
      const url = `https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(
        config.liveApi.cricApiKey
      )}&offset=0`;
      const json = await this.fetchJson(url);
      if (json.status !== "success") {
        throw new Error(json.reason || "CricAPI returned non-success status");
      }
      matches = (Array.isArray(json.data) ? json.data : []).map(normalizeCricApiMatch);
    } else if (provider === "rapidapi") {
      const host = config.liveApi.rapidApiHost;
      const url = `https://${host}/matches/v1/live`;
      const json = await this.fetchJson(url, {
        "x-rapidapi-key": config.liveApi.rapidApiKey,
        "x-rapidapi-host": host
      });
      matches = normalizeRapidApiMatches(json);
    }

    // Sort live matches first, then upcoming, then completed
    const rank = { live: 0, upcoming: 1, completed: 2 };
    matches.sort((a, b) => (rank[a.state] ?? 3) - (rank[b.state] ?? 3));

    const payload = {
      configured: true,
      provider,
      cachedAt: new Date(now).toISOString(),
      matches,
      fromCache: false
    };
    this.cache = {
      data: payload,
      expiresAt: now + config.liveApi.cacheTtlMs
    };
    return payload;
  }

  async getMatchScorecard(matchId) {
    const provider = this.activeProvider();
    if (!provider) {
      return { configured: false, provider: null, match: null };
    }
    const cached = this.scorecardCache.get(matchId);
    const now = Date.now();
    if (cached && now < cached.expiresAt) {
      return { ...cached.data, fromCache: true };
    }

    let result;
    if (provider === "cricapi") {
      const url = `https://api.cricapi.com/v1/match_scorecard?apikey=${encodeURIComponent(
        config.liveApi.cricApiKey
      )}&id=${encodeURIComponent(matchId)}`;
      const json = await this.fetchJson(url);
      if (json.status !== "success") {
        throw new Error(json.reason || "Unable to fetch scorecard");
      }
      const d = json.data || {};
      result = {
        configured: true,
        provider,
        cachedAt: new Date(now).toISOString(),
        match: {
          ...normalizeCricApiMatch(d),
          scorecard: Array.isArray(d.scorecard) ? d.scorecard : []
        }
      };
    } else {
      const host = config.liveApi.rapidApiHost;
      const url = `https://${host}/mcenter/v1/${encodeURIComponent(matchId)}/hscard`;
      const json = await this.fetchJson(url, {
        "x-rapidapi-key": config.liveApi.rapidApiKey,
        "x-rapidapi-host": host
      });
      result = {
        configured: true,
        provider,
        cachedAt: new Date(now).toISOString(),
        match: {
          id: String(matchId),
          status: json?.status || "",
          scoreCard: Array.isArray(json?.scoreCard) ? json.scoreCard : []
        }
      };
    }

    this.scorecardCache.set(matchId, {
      data: result,
      expiresAt: now + config.liveApi.cacheTtlMs
    });
    return result;
  }
}

module.exports = {
  LiveCricketProvider,
  normalizeCricApiMatch,
  normalizeRapidApiMatches
};
