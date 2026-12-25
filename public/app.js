(() => {
  "use strict";

  const TOKEN_KEY = "krikbuzz-token";
  const CACHE_KEY = "krikbuzz-offline-snapshot";
  const NOTIFY_KEY = "krikbuzz-wicket-alerts";

  const memoryStorage = new Map();
  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memoryStorage.has(key) ? memoryStorage.get(key) : null;
    }
  }
  function storageSet(key, value) {
    memoryStorage.set(key, String(value));
    try {
      window.localStorage.setItem(key, String(value));
    } catch {
      // Incognito / strict privacy mode fallback
    }
  }
  function storageRemove(key) {
    memoryStorage.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage restrictions
    }
  }

  const state = {
    matchId: "demo",
    token: storageGet(TOKEN_KEY) || "",
    user: null,
    authMode: "login",
    seq: 0,
    seenSeq: new Set(),
    ballElements: new Map(),
    matchMeta: null,
    overBalls: [],
    currentOver: 1,
    currentInnings: 1,
    ballsInCurrentOver: 0,
    oversPerInnings: 6,
    socket: null,
    reconnectDelay: 1000,
    reconnectTimer: null,
    wicketAlerts: storageGet(NOTIFY_KEY) === "1",
    scorecardTimer: null,
    gateAuthMode: "login",
    liveRefreshTimer: null,
    matchBooted: false,
    externalMatches: [],
    simMatches: [],
    providerName: null,
    selectedFormat: "all",
    selectedDivision: "all"
  };

  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showToast(message, variant = "info") {
    const region = $("toast-region");
    const toast = el("div", `toast ${variant}`, message);
    region.appendChild(toast);
    setTimeout(() => toast.remove(), 4200);
  }

  function setConnection(status, label) {
    const pill = $("connection-status");
    pill.classList.remove("live", "offline");
    if (status === "live") pill.classList.add("live");
    if (status === "offline") pill.classList.add("offline");
    $("connection-label").textContent = label;
  }

  function saveOfflineSnapshot(snapshot) {
    storageSet(CACHE_KEY, JSON.stringify({ ...snapshot, savedAt: Date.now() }));
  }

  function loadOfflineSnapshot() {
    try {
      const raw = storageGet(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function formatBallBadge(ball) {
    if (ball.wicket) return { text: "W", cls: "wicket" };
    if (ball.extraType === "wide") return { text: `${ball.runs}Wd`, cls: "extra" };
    if (ball.extraType === "noball") return { text: `${ball.runs}Nb`, cls: "extra" };
    if (ball.runs === 6) return { text: "6", cls: "six" };
    if (ball.runs === 4) return { text: "4", cls: "four" };
    return { text: ball.runs === 0 ? "•" : String(ball.runs), cls: "" };
  }

  function getNextPredictableOver() {
    if (state.ballsInCurrentOver === 0 && state.currentOver <= state.oversPerInnings) {
      return state.currentOver;
    }
    return state.currentOver + 1;
  }

  function updatePredictHeader() {
    const nextOver = getNextPredictableOver();
    if (nextOver > state.oversPerInnings) {
      $("predict-target-over").textContent = "Final over in play";
      document.querySelectorAll(".bucket-btn").forEach((b) => { b.disabled = true; });
    } else {
      $("predict-target-over").textContent = `Innings ${state.currentInnings} · Over ${nextOver}`;
      document.querySelectorAll(".bucket-btn").forEach((b) => { b.disabled = !state.user; });
    }
  }

  function renderScorecardHero(card) {
    if (!card) return;
    const formatText = state.matchMeta?.format || "T20I Live";
    const venueText = state.matchMeta?.venue ? ` · ${state.matchMeta.venue}` : "";
    $("match-meta").textContent = `${formatText} · Innings ${card.innings}${venueText}`;
    if (state.matchMeta?.homeTeam && state.matchMeta?.awayTeam) {
      const title = $("match-title");
      title.textContent = "";
      title.appendChild(document.createTextNode(`${state.matchMeta.homeTeam} `));
      title.appendChild(el("span", "vs", "vs"));
      title.appendChild(document.createTextNode(` ${state.matchMeta.awayTeam}`));
    }
    $("batting-team").textContent = card.battingTeam || "India";
    $("score-main").textContent = `${card.runs}/${card.wickets}`;
    $("score-overs").textContent = `(${card.overs} ov)`;
    $("run-rate").textContent = card.runRate || "0.00";
    $("fours-count").textContent = String(card.fours ?? 0);
    $("sixes-count").textContent = String(card.sixes ?? 0);
    $("extras-count").textContent = String(card.extras ?? 0);
    $("striker-name").textContent = card.striker || "—";
    $("bowler-name").textContent = card.bowler || "—";

    const targetEl = $("target-line");
    if (card.target && card.innings === 2) {
      targetEl.textContent = `${card.battingTeam} need ${card.runsNeeded} off ${card.remainingBalls} balls (Target ${card.target}${card.requiredRunRate ? ` · RRR ${card.requiredRunRate}` : ""})`;
      targetEl.classList.remove("hidden");
    } else {
      targetEl.classList.add("hidden");
    }

    state.currentInnings = card.innings;
    state.oversPerInnings = card.oversPerInnings || state.oversPerInnings;
    updatePredictHeader();
  }

  function renderOverStrip() {
    const container = $("over-balls");
    container.textContent = "";
    if (state.overBalls.length === 0) {
      container.appendChild(el("span", "empty-inline", "New over starting..."));
      return;
    }
    for (const ball of state.overBalls.slice(-8)) {
      const badge = formatBallBadge(ball);
      const dot = el("span", `over-dot ${badge.cls}`, badge.text);
      dot.setAttribute("role", "listitem");
      container.appendChild(dot);
    }
  }

  function renderInningsSummary(summary) {
    if (!summary || !Array.isArray(summary.highlights)) return;
    $("summary-title").textContent = `Innings ${summary.innings} Summary — ${summary.battingTeam} ${summary.score}`;
    $("summary-source").textContent =
      summary.source === "grounded-local" ? "Grounded AI" : `AI (${summary.source})`;
    const list = $("summary-highlights");
    list.textContent = "";
    for (const line of summary.highlights) {
      list.appendChild(el("li", "", line));
    }
    $("innings-summary").classList.remove("hidden");
  }

  function triggerWicketNotification(ball) {
    const text = `WICKET! ${ball.batsman} out (${ball.dismissal || "out"}) — ${ball.scorecard?.battingTeam || ""} ${ball.scorecard?.runs ?? ""}/${ball.scorecard?.wickets ?? ""}`;
    showToast(text, "wicket");

    if (
      state.wicketAlerts &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification("Krikbuzz Live — Wicket!", {
          body: text,
          icon: "/logo.jpg",
          tag: `wicket-${ball.seq}`
        });
      } catch {
        // Ignore notification errors in restricted contexts
      }
    }
  }

  function appendBall(ball, isLive = false) {
    if (!ball || typeof ball.seq !== "number") return;
    if (state.seenSeq.has(ball.seq)) return;

    state.seenSeq.add(ball.seq);
    if (ball.seq > state.seq) state.seq = ball.seq;
    $("seq-display").textContent = String(state.seq);

    const feed = $("balls-feed");
    feed.querySelectorAll(".skeleton-line, .empty-state").forEach((n) => n.remove());

    const badge = formatBallBadge(ball);
    const card = el("article", `ball-card ${badge.cls}`);
    card.dataset.seq = String(ball.seq);

    const badgeEl = el("div", `ball-badge ${badge.cls}`, badge.text);
    const body = el("div", "ball-body");
    const commentEl = el("p", "ball-text", ball.commentary || "");
    const metaEl = el("div", "ball-meta");
    metaEl.appendChild(el("span", "", `Inn ${ball.innings || 1} · Over ${ball.over}.${ball.ballInOver}`));
    metaEl.appendChild(el("span", "", `Seq #${ball.seq}`));
    if (ball.commentarySource && ball.commentarySource !== "template") {
      metaEl.appendChild(el("span", "", `AI: ${ball.commentarySource}`));
    }
    body.appendChild(commentEl);
    body.appendChild(metaEl);

    card.appendChild(badgeEl);
    card.appendChild(body);
    feed.prepend(card);
    state.ballElements.set(ball.seq, { commentEl, metaEl });

    // Keep DOM bounded for long-running sessions
    while (feed.children.length > 60) {
      const oldest = feed.lastElementChild;
      if (!oldest) break;
      const oldSeq = Number(oldest.dataset.seq);
      state.ballElements.delete(oldSeq);
      oldest.remove();
    }
    $("feed-count").textContent = `${state.seenSeq.size} balls`;

    // Track current over strip
    const inningsChanged = ball.innings !== state.currentInnings;
    if (inningsChanged || ball.over !== state.currentOver) {
      state.overBalls = [];
      state.currentOver = ball.over;
      state.ballsInCurrentOver = 0;
    }
    state.overBalls.push(ball);
    if (ball.legal !== false) {
      state.ballsInCurrentOver = ball.ballInOver >= 6 ? 0 : ball.ballInOver;
      if (ball.ballInOver >= 6) {
        state.currentOver = ball.over + 1;
      }
    }
    renderOverStrip();

    if (ball.scorecard) {
      renderScorecardHero(ball.scorecard);
      saveOfflineSnapshot({ scorecard: ball.scorecard, seq: state.seq });
    }
    updatePredictHeader();

    if (isLive && ball.wicket) {
      triggerWicketNotification(ball);
    }

    // Throttle full batting/bowling table refresh so 50+ fans stay light
    if (isLive && !state.scorecardTimer) {
      state.scorecardTimer = setTimeout(() => {
        state.scorecardTimer = null;
        refreshScorecardTables();
      }, 2500);
    }
  }

  function applyCommentaryUpdate(msg) {
    const entry = state.ballElements.get(msg.seq);
    if (!entry) return;
    entry.commentEl.textContent = msg.commentary;
    const tag = el("span", "", `AI: ${msg.source}`);
    entry.metaEl.appendChild(tag);
  }

  function appendChat(msg) {
    const feed = $("chat-feed");
    feed.querySelectorAll(".empty-state").forEach((n) => n.remove());
    const box = el("div", "chat-msg");
    const head = el("div", "chat-msg-head");
    const nameText = msg.role === "admin" ? `${msg.name} (admin)` : msg.name;
    head.appendChild(el("strong", "", nameText));
    const time = msg.timestamp
      ? new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "";
    head.appendChild(el("span", "muted", time));
    box.appendChild(head);
    box.appendChild(el("p", "chat-msg-text", msg.text));
    feed.prepend(box);
    while (feed.children.length > 60) feed.lastElementChild.remove();
  }

  function renderLeaderboard(rows) {
    const container = $("leaderboard-list");
    container.textContent = "";
    if (!rows || rows.length === 0) {
      container.appendChild(el("p", "empty-state", "No predictions yet. Be the first!"));
      return;
    }
    rows.slice(0, 10).forEach((row, idx) => {
      const item = el("div", "lb-row");
      const left = el("span", "");
      left.appendChild(el("span", "lb-rank", `#${idx + 1}`));
      left.appendChild(document.createTextNode(row.name));
      item.appendChild(left);
      item.appendChild(el("span", "lb-pts", `${row.points} pts`));
      container.appendChild(item);
    });
  }

  function renderMyPredictions(preds) {
    const container = $("my-predictions");
    container.textContent = "";
    if (!state.user) {
      container.appendChild(el("p", "empty-state", "Sign in to view your prediction history."));
      return;
    }
    if (!preds || preds.length === 0) {
      container.appendChild(el("p", "empty-state", "No predictions placed yet."));
      return;
    }
    for (const p of preds.slice(0, 6)) {
      const row = el("div", "pred-row");
      const label = el("span", "", `Inn ${p.innings} · Over ${p.over} → ${p.bucket}`);
      const status =
        p.score === null
          ? el("span", "muted", "Pending")
          : el(
              "span",
              p.score > 0 ? "lb-pts" : "muted",
              `+${p.score} pts (${p.actualRuns}r)`
            );
      row.appendChild(label);
      row.appendChild(status);
      container.appendChild(row);
    }
  }

  function renderTables(batting, bowling) {
    const batBody = $("batting-body");
    batBody.textContent = "";
    if (!batting || batting.length === 0) {
      const tr = el("tr");
      const td = el("td", "empty-cell", "No batting data yet.");
      td.colSpan = 6;
      tr.appendChild(td);
      batBody.appendChild(tr);
    } else {
      for (const b of batting) {
        const tr = el("tr");
        const nameCell = el("td");
        nameCell.appendChild(document.createTextNode(b.name + (b.out ? "" : "*")));
        nameCell.appendChild(el("span", "batter-sub", b.dismissal));
        tr.appendChild(nameCell);
        tr.appendChild(el("td", "", String(b.runs)));
        tr.appendChild(el("td", "", String(b.balls)));
        tr.appendChild(el("td", "", String(b.fours)));
        tr.appendChild(el("td", "", String(b.sixes)));
        tr.appendChild(el("td", "", String(b.strikeRate)));
        batBody.appendChild(tr);
      }
    }

    const bowlBody = $("bowling-body");
    bowlBody.textContent = "";
    if (!bowling || bowling.length === 0) {
      const tr = el("tr");
      const td = el("td", "empty-cell", "No bowling data yet.");
      td.colSpan = 5;
      tr.appendChild(td);
      bowlBody.appendChild(tr);
    } else {
      for (const bw of bowling) {
        const tr = el("tr");
        tr.appendChild(el("td", "", bw.name));
        tr.appendChild(el("td", "", bw.overs));
        tr.appendChild(el("td", "", String(bw.runs)));
        tr.appendChild(el("td", "", String(bw.wickets)));
        tr.appendChild(el("td", "", String(bw.economy)));
        bowlBody.appendChild(tr);
      }
    }
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function refreshScorecardTables() {
    try {
      const data = await api(`/api/matches/${encodeURIComponent(state.matchId)}/scorecard`);
      renderScorecardHero(data.scorecard);
      renderTables(data.batting, data.bowling);
      if (data.lastInningsSummary) renderInningsSummary(data.lastInningsSummary);
      saveOfflineSnapshot({
        scorecard: data.scorecard,
        batting: data.batting,
        bowling: data.bowling,
        seq: state.seq
      });
    } catch {
      // Non-fatal in offline mode
    }
  }

  async function refreshMyPredictions() {
    if (!state.user) {
      renderMyPredictions([]);
      return;
    }
    try {
      const data = await api(`/api/matches/${encodeURIComponent(state.matchId)}/predictions`);
      renderMyPredictions(data.predictions);
    } catch {
      // Ignore transient failure
    }
  }

  function applyAuthUI() {
    const gate = $("auth-gate");
    const appShell = $("match-app");
    if (state.user) {
      gate.classList.add("hidden");
      appShell.classList.remove("hidden");
      $("auth-open-btn").classList.add("hidden");
      $("user-badge").classList.remove("hidden");
      $("user-name").textContent = state.user.name;
      $("user-role").textContent = state.user.role;
      $("chat-input").disabled = false;
      $("chat-submit").disabled = false;
      $("chat-input").placeholder = "Cheer for your team...";
      $("predict-status").textContent = "Pick a bucket for the upcoming over.";
      if (state.user.role === "admin") {
        $("admin-simulate-btn").classList.remove("hidden");
      } else {
        $("admin-simulate-btn").classList.add("hidden");
      }
      startAuthenticatedSession();
    } else {
      stopAuthenticatedSession();
      gate.classList.remove("hidden");
      appShell.classList.add("hidden");
      $("auth-open-btn").classList.remove("hidden");
      $("user-badge").classList.add("hidden");
      $("admin-simulate-btn").classList.add("hidden");
      $("chat-input").disabled = true;
      $("chat-submit").disabled = true;
      $("chat-input").placeholder = "Sign in to join fan chat";
      $("predict-status").textContent = "Sign in to lock your prediction.";
      setConnection("offline", "Login required");
    }
    updatePredictHeader();
  }

  function detectMatchCategory(m) {
    if (m.category) return String(m.category).toLowerCase();
    const raw = `${m.matchType || ""} ${m.format || ""} ${m.series || ""} ${m.name || ""}`.toLowerCase();
    if (raw.includes("u19") || raw.includes("under-19") || raw.includes("under 19")) return "u19";
    if (raw.includes("ipl") || raw.includes("wpl") || raw.includes("indian premier")) return "ipl";
    if (raw.includes("test")) return "test";
    if (raw.includes("odi")) return "odi";
    return "t20";
  }

  function detectMatchDivision(m) {
    if (m.division) return String(m.division).toLowerCase();
    const raw = `${m.format || ""} ${m.series || ""} ${m.name || ""}`.toLowerCase();
    if (raw.includes("u19") || raw.includes("under-19") || raw.includes("under 19")) return "u19";
    if (raw.includes("women") || raw.includes("wt20") || raw.includes("wpl")) return "womens";
    return "mens";
  }

  function divisionLabel(div) {
    if (div === "womens") return "Women's";
    if (div === "u19") return "Under-19";
    return "Men's";
  }

  function updateFormatCounts(simMatches, externalMatches) {
    const counts = { all: 0, ipl: 0, t20: 0, odi: 0, test: 0, u19: 0 };
    const divCounts = { all: 0, mens: 0, womens: 0, u19: 0 };
    for (const m of [...externalMatches, ...simMatches]) {
      const cat = detectMatchCategory(m);
      const div = detectMatchDivision(m);
      counts.all += 1;
      divCounts.all += 1;
      if (counts[cat] !== undefined) counts[cat] += 1;
      if (divCounts[div] !== undefined) divCounts[div] += 1;
    }
    for (const [key, val] of Object.entries(counts)) {
      const node = document.querySelector(`.format-count[data-count="${key}"]`);
      if (node) node.textContent = String(val);
    }
    for (const [key, val] of Object.entries(divCounts)) {
      const node = document.querySelector(`.division-count[data-div-count="${key}"]`);
      if (node) node.textContent = String(val);
    }
  }

  function renderWorldwideMatches(simMatches, externalMatches, providerName) {
    state.simMatches = simMatches;
    state.externalMatches = externalMatches;
    state.providerName = providerName;
    updateFormatCounts(simMatches, externalMatches);

    const list = $("real-matches-list");
    const badge = $("live-provider-badge");
    list.textContent = "";

    const fmt = state.selectedFormat;
    const divFilter = state.selectedDivision;
    const matchesFilter = (m) => {
      const fmtOk = fmt === "all" || detectMatchCategory(m) === fmt;
      const divOk = divFilter === "all" || detectMatchDivision(m) === divFilter;
      return fmtOk && divOk;
    };

    const filteredExternal = externalMatches.filter(matchesFilter);
    const filteredSim = simMatches.filter(matchesFilter);

    const totalAll = simMatches.length + externalMatches.length;
    const showingCount = filteredExternal.length + filteredSim.length;
    const sectionParts = [];
    if (divFilter !== "all") sectionParts.push(divisionLabel(divFilter));
    if (fmt !== "all") sectionParts.push(fmt.toUpperCase());
    const sectionLabel = sectionParts.length ? sectionParts.join(" · ") : "worldwide";

    badge.textContent = providerName
      ? `${showingCount} of ${totalAll} ${sectionLabel} matches (${providerName.toUpperCase()} + Match Centre) · tap any row to watch`
      : `${showingCount} ${sectionLabel} match${showingCount === 1 ? "" : "es"} live · tap any row to open`;

    if (showingCount === 0) {
      list.appendChild(
        el("p", "empty-state", `No ${sectionLabel} matches live right now.`)
      );
      return;
    }

    // External real-provider matches row by row (when API key is configured)
    for (const m of filteredExternal.slice(0, 10)) {
      const cat = detectMatchCategory(m);
      const div = detectMatchDivision(m);
      const row = el("div", `live-match-row ${m.state || ""}`);

      const main = el("div", "row-main");
      const badges = el("div", "row-badges");
      badges.appendChild(el("span", `state-pill ${m.state || ""}`, m.state || "match"));
      badges.appendChild(el("span", "category-tag", cat.toUpperCase()));
      badges.appendChild(el("span", "division-tag", divisionLabel(div)));
      main.appendChild(badges);
      main.appendChild(el("h3", "live-match-title", m.name));
      if (m.venue) main.appendChild(el("p", "live-match-venue", m.venue));
      row.appendChild(main);

      const scoreCol = el("div", "row-score");
      if (Array.isArray(m.scores) && m.scores.length > 0) {
        for (const s of m.scores) {
          const line = el("div", "live-score-row");
          line.appendChild(el("span", "muted", s.inning));
          line.appendChild(el("strong", "", `${s.runs}/${s.wickets} (${s.overs})`));
          scoreCol.appendChild(line);
        }
      }
      if (m.status) scoreCol.appendChild(el("p", "live-match-status", m.status));
      row.appendChild(scoreCol);

      const action = el("div", "row-action");
      action.appendChild(el("span", "muted small", String(m.provider || "").toUpperCase()));
      row.appendChild(action);
      list.appendChild(row);
    }

    // Interactive worldwide live Match Centre rows
    for (const m of filteredSim) {
      const cat = detectMatchCategory(m);
      const div = detectMatchDivision(m);
      const isSelected = m.id === state.matchId;
      const btn = el("button", `live-match-row live${isSelected ? " selected" : ""}`);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(isSelected));
      btn.addEventListener("click", () => switchMatch(m.id));

      const main = el("div", "row-main");
      const badges = el("div", "row-badges");
      badges.appendChild(el("span", "state-pill live", "LIVE"));
      badges.appendChild(el("span", "category-tag", cat.toUpperCase()));
      badges.appendChild(el("span", "division-tag", divisionLabel(div)));
      main.appendChild(badges);
      main.appendChild(el("h3", "live-match-title", m.name));
      if (m.venue) main.appendChild(el("p", "live-match-venue", m.venue));
      btn.appendChild(main);

      const scoreCol = el("div", "row-score");
      scoreCol.appendChild(
        el("span", "muted small", `${m.scorecard.battingTeam} · Innings ${m.innings}`)
      );
      scoreCol.appendChild(
        el("strong", "", `${m.scorecard.runs}/${m.scorecard.wickets} (${m.scorecard.overs} ov)`)
      );
      const statusLine = m.target && m.innings === 2
        ? `Target ${m.target} · Need ${m.scorecard.runsNeeded} off ${m.scorecard.remainingBalls}b`
        : `RR ${m.scorecard.runRate} · ${m.scorecard.striker || ""}`;
      scoreCol.appendChild(el("p", "live-match-status", statusLine));
      btn.appendChild(scoreCol);

      const action = el("div", "row-action");
      action.appendChild(
        isSelected
          ? el("span", "watching-tag", "Watching")
          : el("span", "btn-outline small", "Open Match")
      );
      action.appendChild(el("span", "muted small", (m.format || "T20I").split("·")[0].trim()));
      btn.appendChild(action);

      list.appendChild(btn);
    }
  }

  async function loadRealLiveMatches(force = false) {
    if (!state.user) return;
    try {
      const matchesResp = await api("/api/matches");
      const simMatches = Array.isArray(matchesResp.matches) ? matchesResp.matches : [];

      let externalMatches = [];
      let providerName = null;
      try {
        const liveResp = await api(`/api/live/matches${force ? "?refresh=1" : ""}`);
        if (liveResp.configured && Array.isArray(liveResp.matches)) {
          externalMatches = liveResp.matches;
          providerName = liveResp.provider;
        }
      } catch (err) {
        if (err.status === 401) {
          state.token = "";
          state.user = null;
          storageRemove(TOKEN_KEY);
          applyAuthUI();
          showToast("Session expired — please sign in again.", "error");
          return;
        }
      }

      renderWorldwideMatches(simMatches, externalMatches, providerName);
    } catch {
      // Keep last rendered cards if refresh temporarily fails
    }
  }

  async function switchMatch(newMatchId) {
    if (!newMatchId || newMatchId === state.matchId) return;
    state.matchId = newMatchId;
    state.seq = 0;
    state.seenSeq.clear();
    state.ballElements.clear();
    state.overBalls = [];

    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.socket) {
      const old = state.socket;
      state.socket = null;
      old.close();
    }

    $("balls-feed").textContent = "";
    $("balls-feed").appendChild(el("div", "skeleton-line"));
    $("chat-feed").textContent = "";
    $("chat-feed").appendChild(el("p", "empty-state", "Loading match chat..."));
    $("innings-summary").classList.add("hidden");
    $("ask-answer").textContent =
      "Ask any stat question—answers come strictly from stored ball data, never guessed.";

    await loadInitialMatch();
    await refreshMyPredictions();
    await loadRealLiveMatches(false);
    connectWebSocket();
    showToast(`Switched to ${state.matchMeta?.name || newMatchId}`, "success");
  }

  function startAuthenticatedSession() {
    if (!state.matchBooted) {
      state.matchBooted = true;
      loadInitialMatch().finally(connectWebSocket);
      loadRealLiveMatches(false);
    } else if (!state.socket || state.socket.readyState !== WebSocket.OPEN) {
      connectWebSocket();
      loadRealLiveMatches(false);
    }
    if (!state.liveRefreshTimer) {
      state.liveRefreshTimer = setInterval(() => loadRealLiveMatches(false), 5_000);
    }
  }

  function stopAuthenticatedSession() {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.liveRefreshTimer) {
      clearInterval(state.liveRefreshTimer);
      state.liveRefreshTimer = null;
    }
    if (state.socket) {
      const old = state.socket;
      state.socket = null;
      old.close();
    }
    state.matchBooted = false;
  }

  async function restoreSession() {
    if (!state.token) {
      applyAuthUI();
      return;
    }
    try {
      const data = await api("/api/auth/me");
      state.user = data.user;
    } catch {
      state.token = "";
      state.user = null;
      storageRemove(TOKEN_KEY);
    }
    applyAuthUI();
    await refreshMyPredictions();
  }

  async function loadInitialMatch() {
    try {
      const [detail, ballsData] = await Promise.all([
        api(`/api/matches/${encodeURIComponent(state.matchId)}`),
        api(`/api/matches/${encodeURIComponent(state.matchId)}/balls?since=0`)
      ]);

      $("offline-banner").classList.add("hidden");
      state.matchMeta = detail.match;
      state.currentOver = detail.match.currentOver;
      state.ballsInCurrentOver = detail.match.ballsInCurrentOver;
      state.currentInnings = detail.match.innings;
      state.oversPerInnings = detail.match.oversPerInnings;
      renderScorecardHero(detail.match.scorecard);
      renderTables(detail.batting, detail.bowling);
      renderLeaderboard(detail.leaderboard);
      if (detail.match.lastInningsSummary) {
        renderInningsSummary(detail.match.lastInningsSummary);
      }

      const feed = $("balls-feed");
      feed.querySelectorAll(".skeleton-line, .empty-state").forEach((n) => n.remove());
      const recentBalls = ballsData.balls.slice(-40);
      if (recentBalls.length === 0) {
        feed.appendChild(el("p", "empty-state", "Waiting for the first ball..."));
      } else {
        for (const ball of recentBalls) {
          appendBall(ball, false);
        }
      }

      // Restore recent chat history
      const chatFeed = $("chat-feed");
      chatFeed.textContent = "";
      if (Array.isArray(detail.chat) && detail.chat.length > 0) {
        for (const msg of detail.chat) appendChat(msg);
      } else {
        chatFeed.appendChild(el("p", "empty-state", "Be the first fan to cheer!"));
      }

      saveOfflineSnapshot({
        scorecard: detail.match.scorecard,
        batting: detail.batting,
        bowling: detail.bowling,
        seq: state.seq
      });
    } catch {
      const cached = loadOfflineSnapshot();
      if (cached?.scorecard) {
        renderScorecardHero(cached.scorecard);
        if (cached.batting && cached.bowling) {
          renderTables(cached.batting, cached.bowling);
        }
        $("offline-banner").classList.remove("hidden");
      }
      setConnection("offline", "Offline");
    }
  }

  function connectWebSocket() {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${location.host}/ws?matchId=${encodeURIComponent(state.matchId)}&since=${state.seq}`;
    const socket = new WebSocket(wsUrl);
    state.socket = socket;

    socket.addEventListener("open", () => {
      state.reconnectDelay = 1000;
      $("offline-banner").classList.add("hidden");
      setConnection("live", "Live");
    });

    socket.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === "ball") appendBall(msg, true);
      else if (msg.type === "commentary_update") applyCommentaryUpdate(msg);
      else if (msg.type === "chat") appendChat(msg);
      else if (msg.type === "leaderboard") {
        renderLeaderboard(msg.leaderboard);
        refreshMyPredictions();
      } else if (msg.type === "innings_summary") {
        renderInningsSummary(msg.summary);
        showToast(`Innings ${msg.summary.innings} complete — AI highlights ready!`, "success");
      }
    });

    socket.addEventListener("close", () => {
      if (!state.user || state.socket !== socket) return;
      setConnection("offline", "Reconnecting...");
      const delay = Math.min(state.reconnectDelay, 8000);
      state.reconnectDelay = delay * 1.5;
      state.reconnectTimer = setTimeout(connectWebSocket, delay);
    });
  }

  // ---------- Event Wiring ----------
  // Mobile tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.dataset.panel === target);
      });
    });
  });

  // Auth modal
  const authDialog = $("auth-dialog");
  function setAuthMode(mode) {
    state.authMode = mode;
    const isSignup = mode === "signup";
    $("mode-login").classList.toggle("active", !isSignup);
    $("mode-signup").classList.toggle("active", isSignup);
    $("mode-login").setAttribute("aria-selected", String(!isSignup));
    $("mode-signup").setAttribute("aria-selected", String(isSignup));
    $("name-field").classList.toggle("hidden", !isSignup);
    $("auth-name").required = isSignup;
    $("auth-submit-btn").textContent = isSignup ? "Create account" : "Login";
    $("auth-error").textContent = "";
  }

  $("auth-open-btn").addEventListener("click", () => {
    setAuthMode("login");
    authDialog.showModal();
  });
  $("auth-close-btn").addEventListener("click", () => authDialog.close());
  $("mode-login").addEventListener("click", () => setAuthMode("login"));
  $("mode-signup").addEventListener("click", () => setAuthMode("signup"));

  $("auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("auth-error").textContent = "";
    const email = $("auth-email").value.trim();
    const password = $("auth-password").value;
    const name = $("auth-name").value.trim();
    const isSignup = state.authMode === "signup";
    try {
      const data = await api(`/api/auth/${isSignup ? "signup" : "login"}`, {
        method: "POST",
        body: JSON.stringify(isSignup ? { email, password, name } : { email, password })
      });
      state.token = data.token;
      state.user = data.user;
      storageSet(TOKEN_KEY, data.token);
      applyAuthUI();
      await refreshMyPredictions();
      authDialog.close();
      showToast(`Welcome, ${data.user.name}!`, "success");
    } catch (err) {
      $("auth-error").textContent = err.message;
    }
  });

  $("logout-btn").addEventListener("click", () => {
    state.token = "";
    state.user = null;
    storageRemove(TOKEN_KEY);
    applyAuthUI();
    renderMyPredictions([]);
    showToast("Signed out.");
  });

  // Admin simulate button
  $("admin-simulate-btn").addEventListener("click", async () => {
    try {
      await api(`/api/matches/${encodeURIComponent(state.matchId)}/simulate`, { method: "POST", body: "{}" });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Predictions
  document.querySelectorAll(".bucket-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.user) {
        authDialog.showModal();
        return;
      }
      const over = getNextPredictableOver();
      const bucket = btn.dataset.bucket;
      $("predict-status").textContent = "Submitting prediction...";
      try {
        await api(`/api/matches/${encodeURIComponent(state.matchId)}/predictions`, {
          method: "POST",
          body: JSON.stringify({ innings: state.currentInnings, over, bucket })
        });
        $("predict-status").textContent = `Locked ${bucket} runs for Innings ${state.currentInnings}, Over ${over}!`;
        showToast(`Prediction locked: ${bucket} for Over ${over}`, "success");
        refreshMyPredictions();
      } catch (err) {
        $("predict-status").textContent = err.message;
        showToast(err.message, "error");
      }
    });
  });

  // Fan chat
  $("chat-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("chat-input");
    const text = input.value.trim();
    if (!text) return;
    $("chat-status").textContent = "Checking & sending...";
    try {
      await api(`/api/matches/${encodeURIComponent(state.matchId)}/chat`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      input.value = "";
      $("chat-status").textContent = "";
    } catch (err) {
      $("chat-status").textContent = err.message;
      showToast(err.message, "error");
    }
  });

  // Ask the Match + quick chips + Voice Ask (Bonus)
  async function runAsk(question) {
    const q = question.trim();
    if (!q) return;
    $("ask-answer").textContent = "Checking verified match data...";
    try {
      const data = await api(`/api/matches/${encodeURIComponent(state.matchId)}/ask`, {
        method: "POST",
        body: JSON.stringify({ question: q })
      });
      $("ask-answer").textContent = data.answer;
      if ($("speak-toggle").checked && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(data.answer));
      }
    } catch (err) {
      $("ask-answer").textContent = err.message;
    }
  }

  $("ask-form").addEventListener("submit", (event) => {
    event.preventDefault();
    runAsk($("ask-input").value);
  });

  document.querySelectorAll(".prompt-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("ask-input").value = chip.dataset.q;
      runAsk(chip.dataset.q);
    });
  });

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceBtn = $("voice-btn");
  if (!SpeechRecognition) {
    voiceBtn.disabled = true;
    voiceBtn.title = "Voice input not supported in this browser";
  } else {
    voiceBtn.addEventListener("click", () => {
      const rec = new SpeechRecognition();
      rec.lang = "en-IN";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      voiceBtn.classList.add("listening");
      $("voice-status").textContent = "Listening...";
      rec.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        $("ask-input").value = transcript;
        $("voice-status").textContent = `Heard: "${transcript}"`;
        runAsk(transcript);
      };
      rec.onerror = () => {
        $("voice-status").textContent = "Voice capture cancelled or unavailable.";
      };
      rec.onend = () => voiceBtn.classList.remove("listening");
      rec.start();
    });
  }

  // Wicket push notifications toggle (Bonus)
  function updateNotifyButton() {
    const btn = $("notify-toggle");
    btn.setAttribute("aria-pressed", String(state.wicketAlerts));
    btn.textContent = state.wicketAlerts ? "Wicket Alerts: On" : "Wicket Alerts: Off";
  }
  updateNotifyButton();

  $("notify-toggle").addEventListener("click", async () => {
    if (!state.wicketAlerts) {
      if ("Notification" in window && Notification.permission === "default") {
        await Notification.requestPermission();
      }
      state.wicketAlerts = true;
      storageSet(NOTIFY_KEY, "1");
      showToast("Wicket alerts enabled.", "success");
    } else {
      state.wicketAlerts = false;
      storageSet(NOTIFY_KEY, "0");
    }
    updateNotifyButton();
  });

  $("refresh-scorecard-btn").addEventListener("click", refreshScorecardTables);

  window.addEventListener("online", () => {
    $("offline-banner").classList.add("hidden");
    if (!state.socket || state.socket.readyState !== WebSocket.OPEN) {
      connectWebSocket();
    }
  });
  window.addEventListener("offline", () => {
    $("offline-banner").classList.remove("hidden");
    setConnection("offline", "Offline");
  });

  // Inline Login Gate form (must log in to view matches)
  function setGateAuthMode(mode) {
    state.gateAuthMode = mode;
    const isSignup = mode === "signup";
    $("gate-mode-login").classList.toggle("active", !isSignup);
    $("gate-mode-signup").classList.toggle("active", isSignup);
    $("gate-mode-login").setAttribute("aria-selected", String(!isSignup));
    $("gate-mode-signup").setAttribute("aria-selected", String(isSignup));
    $("gate-name-field").classList.toggle("hidden", !isSignup);
    $("gate-name").required = isSignup;
    $("gate-submit-btn").textContent = isSignup ? "Create Account & View Matches" : "Login & View Matches";
    $("gate-error").textContent = "";
  }
  $("gate-mode-login").addEventListener("click", () => setGateAuthMode("login"));
  $("gate-mode-signup").addEventListener("click", () => setGateAuthMode("signup"));

  $("gate-auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("gate-error").textContent = "";
    const email = $("gate-email").value.trim();
    const password = $("gate-password").value;
    const name = $("gate-name").value.trim();
    const isSignup = state.gateAuthMode === "signup";
    try {
      const data = await api(`/api/auth/${isSignup ? "signup" : "login"}`, {
        method: "POST",
        body: JSON.stringify(isSignup ? { email, password, name } : { email, password })
      });
      state.token = data.token;
      state.user = data.user;
      storageSet(TOKEN_KEY, data.token);
      applyAuthUI();
      await refreshMyPredictions();
      showToast(`Welcome, ${data.user.name}!`, "success");
    } catch (err) {
      $("gate-error").textContent = err.message;
    }
  });

  $("refresh-live-btn").addEventListener("click", () => loadRealLiveMatches(true));

  // Cricket format & division section tabs
  document.querySelectorAll(".format-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.selectedFormat = pill.dataset.format || "all";
      document.querySelectorAll(".format-pill").forEach((p) => {
        const active = p === pill;
        p.classList.toggle("active", active);
        p.setAttribute("aria-selected", String(active));
      });
      renderWorldwideMatches(state.simMatches, state.externalMatches, state.providerName);
    });
  });

  document.querySelectorAll(".division-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.selectedDivision = pill.dataset.division || "all";
      document.querySelectorAll(".division-pill").forEach((p) => {
        const active = p === pill;
        p.classList.toggle("active", active);
        p.setAttribute("aria-selected", String(active));
      });
      renderWorldwideMatches(state.simMatches, state.externalMatches, state.providerName);
    });
  });

  // Register PWA Service Worker (Bonus)
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }

  // Boot: restore session; matches load only once logged in
  restoreSession();
})();
