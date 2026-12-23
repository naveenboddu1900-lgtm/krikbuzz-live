const config = require("./config");
const { buildMatchFacts } = require("./stats");

// High-recall local profanity/harassment/obfuscation filter (fallback & pre-check)
const TOXIC_PATTERNS = [
  /\b(hate\s*speech|kill\s*(you|yourself|him|her|them)|die\s+bitch|murder\s+you)\b/i,
  /\b(idiot|stupid|moron|dumbass|loser|trash|scumbag|bastard|bitch|fuck(?:ing|er|ed)?|shit(?:ty)?|asshole|cunt|dickhead|slut|whore|retard(?:ed)?|chutiya|madarchod|behenchod|bhosdike|harami|gaandu|kutta|abuse)\b/i,
  /\b(st[*u]p[i1]d|[1i]d[1i][0o]t|f[*u]ck|sh[1i]t|b[1i]tch|a\$\$h[0o]le)\b/i,
  /(.)\1{9,}/i // spam flood of same char
];

function extractNumbers(text) {
  const matches = String(text || "").match(/\d+(?:\.\d+)?/g);
  return matches ? matches.map((n) => n) : [];
}

function collectAllowedNumbers(obj, set = new Set()) {
  if (obj === null || obj === undefined) return set;
  if (typeof obj === "number" && Number.isFinite(obj)) {
    set.add(String(obj));
    if (!Number.isInteger(obj)) {
      set.add(obj.toFixed(1));
      set.add(obj.toFixed(2));
    }
    return set;
  }
  if (typeof obj === "string") {
    for (const num of extractNumbers(obj)) set.add(num);
    return set;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectAllowedNumbers(item, set);
    return set;
  }
  if (typeof obj === "object") {
    for (const value of Object.values(obj)) collectAllowedNumbers(value, set);
  }
  return set;
}

// Verify every number emitted by an LLM actually exists in the grounded facts.
function isNumericallyGrounded(text, factsObject, extraAllowed = []) {
  const allowed = collectAllowedNumbers(factsObject);
  for (const x of extraAllowed) allowed.add(String(x));
  const numbersInText = extractNumbers(text);
  return numbersInText.every((num) => {
    if (allowed.has(num)) return true;
    const asFloat = Number(num);
    if (Number.isFinite(asFloat)) {
      if (allowed.has(String(Math.round(asFloat)))) return true;
      if (allowed.has(asFloat.toFixed(1))) return true;
      if (allowed.has(asFloat.toFixed(2))) return true;
    }
    return false;
  });
}

function getProviderChain() {
  const pref = config.llm.provider;
  if (pref === "local") return [];

  const available = [];
  if (config.llm.geminiApiKey) available.push("gemini");
  if (config.llm.groqApiKey) available.push("groq");
  if (config.llm.openRouterApiKey) available.push("openrouter");

  if (pref === "auto") return available;
  return available.includes(pref) ? [pref] : [];
}

async function fetchWithTimeout(url, options, timeoutMs = config.llm.timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(systemPrompt, userPrompt, maxTokens = 160) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    config.llm.geminiModel
  )}:generateContent?key=${encodeURIComponent(config.llm.geminiApiKey)}`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens }
    })
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
}

async function callOpenAICompatible(baseUrl, apiKey, model, systemPrompt, userPrompt, maxTokens = 160, extraHeaders = {}) {
  const res = await fetchWithTimeout(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    })
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content?.trim() || "";
}

async function callLLMChain(systemPrompt, userPrompt, maxTokens = 160) {
  const chain = getProviderChain();
  for (const provider of chain) {
    try {
      let text = "";
      if (provider === "gemini") {
        text = await callGemini(systemPrompt, userPrompt, maxTokens);
      } else if (provider === "groq") {
        text = await callOpenAICompatible(
          "https://api.groq.com/openai/v1/chat/completions",
          config.llm.groqApiKey,
          config.llm.groqModel,
          systemPrompt,
          userPrompt,
          maxTokens
        );
      } else if (provider === "openrouter") {
        text = await callOpenAICompatible(
          "https://openrouter.ai/api/v1/chat/completions",
          config.llm.openRouterApiKey,
          config.llm.openRouterModel,
          systemPrompt,
          userPrompt,
          maxTokens,
          { "X-Title": "Krikbuzz Live" }
        );
      }
      if (text) return { text, provider };
    } catch (error) {
      console.warn(`LLM provider ${provider} failed: ${error.message}`);
    }
  }
  return null;
}

function answerFromFacts(question, facts) {
  const q = question.toLowerCase();
  const card = facts.scorecard;

  // Explicitly refuse speculative or off-topic questions
  if (
    /\b(who will win|predict|future|next ball|weather|rain|umpire|crowd|stadium|pitch report|salary|net worth|wife|girlfriend|birthday|age|ipl trophy|world cup|toss|coin)\b/i.test(
      q
    )
  ) {
    return "I can't answer that from the stored match data. Ask me about the live score, run rate, wickets, top scorer, top bowler, last over, boundaries, or a specific player's stats.";
  }

  // Specific player lookup (batter or bowler)
  for (const batter of facts.batting) {
    const first = batter.name.toLowerCase().split(" ")[0];
    const last = batter.name.toLowerCase().split(" ").slice(-1)[0];
    if (q.includes(batter.name.toLowerCase()) || (last.length > 3 && q.includes(last)) || (first.length > 4 && q.includes(first))) {
      return `${batter.name} has ${batter.runs} run${batter.runs === 1 ? "" : "s"} off ${batter.balls} ball${batter.balls === 1 ? "" : "s"} (${batter.fours} four${batter.fours === 1 ? "" : "s"}, ${batter.sixes} six${batter.sixes === 1 ? "" : "es"}, SR ${batter.strikeRate}) — ${batter.dismissal}.`;
    }
  }

  for (const bowler of facts.bowling) {
    const last = bowler.name.toLowerCase().split(" ").slice(-1)[0];
    if (q.includes(bowler.name.toLowerCase()) || (last.length > 3 && q.includes(last))) {
      return `${bowler.name} has figures of ${bowler.wickets}/${bowler.runs} in ${bowler.overs} overs (economy ${bowler.economy}).`;
    }
  }

  if (/top scorer|highest scorer|most runs|leading run/.test(q)) {
    return facts.topScorer
      ? `${facts.topScorer.name} is the top scorer with ${facts.topScorer.runs} runs off ${facts.topScorer.balls} balls (SR ${facts.topScorer.strikeRate}).`
      : "No batting runs have been recorded in this innings yet.";
  }

  if (/top bowler|best bowler|most wicket|leading wicket|who took.*wicket/.test(q)) {
    return facts.topWicketTaker
      ? `${facts.topWicketTaker.name} leads the bowling with ${facts.topWicketTaker.wickets} wicket${facts.topWicketTaker.wickets === 1 ? "" : "s"} for ${facts.topWicketTaker.runs} runs in ${facts.topWicketTaker.overs} overs.`
      : "No bowling figures have been recorded in this innings yet.";
  }

  if (/boundary|boundaries|four|six/.test(q)) {
    return `There have been ${card.fours} four${card.fours === 1 ? "" : "s"} and ${card.sixes} six${card.sixes === 1 ? "" : "es"} in this innings.`;
  }

  if (/extra|wide|no.?ball/.test(q)) {
    return `Extras so far: ${card.extras} (${card.wides} wide${card.wides === 1 ? "" : "s"}, ${card.noBalls} no-ball${card.noBalls === 1 ? "" : "s"}).`;
  }

  if (/last over|previous over/.test(q)) {
    return facts.totalBallsRecorded
      ? `Over ${facts.lastOverNumber} yielded ${facts.lastOverRuns} run${facts.lastOverRuns === 1 ? "" : "s"}.`
      : "No overs have been bowled in this innings yet.";
  }

  if (/last ball|latest ball|recent ball/.test(q)) {
    return facts.lastBall
      ? `Last ball (seq ${facts.lastBall.seq}): ${facts.lastBall.commentary}`
      : "No deliveries have been recorded in this innings yet.";
  }

  if (/target|need to win|chase|required/.test(q)) {
    if (card.target) {
      return `${facts.battingTeam} need ${card.runsNeeded} run${card.runsNeeded === 1 ? "" : "s"} from ${card.remainingBalls} legal balls to reach ${card.target} (RRR ${card.requiredRunRate || "0.00"}).`;
    }
    return `This is innings 1 (${facts.battingTeam} batting first), so no target has been set yet.`;
  }

  if (/run rate|crr|\brr\b/.test(q)) {
    return `${facts.battingTeam}'s current run rate is ${card.runRate} after ${card.overs} overs.`;
  }

  if (/wicket/.test(q)) {
    return `${card.wickets} wicket${card.wickets === 1 ? "" : "s"} have fallen in innings ${facts.innings}.`;
  }

  if (/over/.test(q)) {
    return `${card.overs} legal overs have been bowled (${card.legalBalls} legal balls).`;
  }

  if (/score|total|runs|status|summary|who is batting|batsm[ae]n|batter/.test(q)) {
    return `${facts.battingTeam} are ${card.runs}/${card.wickets} after ${card.overs} overs (RR ${card.runRate}). At the crease: ${card.striker} & ${card.nonStriker}, bowled by ${card.bowler}.`;
  }

  return "I can only answer questions backed by stored match data: score, overs, run rate, wickets, top scorer, top bowler, boundaries, extras, last ball, last over, target, or current player stats.";
}

function buildLocalInningsSummary(finishedInnings) {
  const { battingTeam, bowlingTeam, scorecard, batting } = finishedInnings;
  const topBatter = [...batting].sort((a, b) => b.runs - a.runs)[0];
  const highlights = [
    `${battingTeam} finished on ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs (run rate ${scorecard.runRate}).`,
    topBatter
      ? `Top knock: ${topBatter.name} scored ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
      : `Extras contributed ${scorecard.extras} runs (${scorecard.wides} wides, ${scorecard.noBalls} no-balls).`,
    `Boundary count: ${scorecard.fours} fours and ${scorecard.sixes} sixes; ${bowlingTeam} claimed ${scorecard.wickets} wicket${scorecard.wickets === 1 ? "" : "s"}.`
  ];
  return highlights;
}

class AIService {
  hasRemoteProvider() {
    return getProviderChain().length > 0;
  }

  activeProviders() {
    return getProviderChain();
  }

  async moderateChat(text) {
    for (const pattern of TOXIC_PATTERNS) {
      if (pattern.test(text)) {
        return {
          allowed: false,
          reason: "Message blocked by safety moderation (abusive or spam content).",
          source: "local"
        };
      }
    }

    if (!this.hasRemoteProvider()) {
      return { allowed: true, reason: "", source: "local" };
    }

    const result = await callLLMChain(
      'You are a strict cricket fan-chat safety moderator. Reply with ONLY valid JSON: {"allowed":true} or {"allowed":false,"reason":"short reason"}. Block harassment, slurs, hate speech, threats, profanity, or spam.',
      text,
      60
    );
    if (result) {
      try {
        const jsonMatch = result.text.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          if (typeof parsed.allowed === "boolean") {
            return {
              allowed: parsed.allowed,
              reason: parsed.reason || "Message blocked by AI moderation.",
              source: result.provider
            };
          }
        }
      } catch {
        // Ignore parse failures and treat as allowed since local filter already ran
      }
    }

    return { allowed: true, reason: "", source: "local" };
  }

  async generateCommentary(ball) {
    const facts = {
      over: ball.over,
      ballInOver: ball.ballInOver,
      batsman: ball.batsman,
      batsmanRuns: ball.batsmanRuns,
      bowler: ball.bowler,
      runs: ball.runs,
      wicket: ball.wicket,
      dismissal: ball.dismissal,
      extraType: ball.extraType,
      legal: ball.legal,
      battingTeam: ball.battingTeam
    };
    const result = await callLLMChain(
      "Write EXACTLY ONE energetic cricket commentary sentence using ONLY the provided JSON ball fields. Never invent stats, speeds, venues, fielders, or numbers not in the JSON.",
      JSON.stringify(facts),
      80
    );
    if (result && isNumericallyGrounded(result.text, facts, [ball.over - 1])) {
      return {
        commentary: result.text.replace(/\s+/g, " ").trim(),
        source: result.provider
      };
    }
    return null;
  }

  async askMatch(match, question) {
    const facts = buildMatchFacts(match);
    const localAnswer = answerFromFacts(question, facts);

    if (!this.hasRemoteProvider()) {
      return { answer: localAnswer, source: "grounded-local", grounded: true };
    }

    const systemPrompt = [
      "You are the Krikbuzz Live grounded match assistant.",
      "Answer strictly from the JSON match facts below.",
      "NEVER invent, estimate, or extrapolate any statistic, player, venue, or future prediction.",
      "If the question cannot be answered from the JSON facts, politely refuse and state what data is available.",
      "Keep answers concise (1-2 sentences)."
    ].join(" ");

    const result = await callLLMChain(
      systemPrompt,
      `FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}`,
      140
    );

    if (result && isNumericallyGrounded(result.text, facts, [1, 2])) {
      return {
        answer: result.text.trim(),
        source: result.provider,
        grounded: true
      };
    }

    // Strict fallback if LLM fails or emits any unverified number
    return {
      answer: localAnswer,
      source: result ? "grounded-fallback-verifier" : "grounded-local",
      grounded: true
    };
  }

  async generateInningsSummary(finishedInnings) {
    const localHighlights = buildLocalInningsSummary(finishedInnings);
    if (!this.hasRemoteProvider()) {
      return {
        cycle: finishedInnings.cycle,
        innings: finishedInnings.innings,
        battingTeam: finishedInnings.battingTeam,
        bowlingTeam: finishedInnings.bowlingTeam,
        score: `${finishedInnings.scorecard.runs}/${finishedInnings.scorecard.wickets} (${finishedInnings.scorecard.overs})`,
        highlights: localHighlights,
        source: "grounded-local",
        timestamp: new Date().toISOString()
      };
    }

    const facts = {
      battingTeam: finishedInnings.battingTeam,
      bowlingTeam: finishedInnings.bowlingTeam,
      scorecard: finishedInnings.scorecard,
      topBatters: [...finishedInnings.batting].sort((a, b) => b.runs - a.runs).slice(0, 3)
    };
    const result = await callLLMChain(
      'Return ONLY a JSON array of exactly 3 short highlight strings summarizing this innings using ONLY the provided numbers and names. Example: ["highlight 1","highlight 2","highlight 3"].',
      JSON.stringify(facts),
      200
    );
    if (result) {
      try {
        const match = result.text.match(/\[[\s\S]*\]/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          if (
            Array.isArray(parsed) &&
            parsed.length === 3 &&
            parsed.every(
              (line) =>
                typeof line === "string" &&
                isNumericallyGrounded(line, facts, [1, 2, 3])
            )
          ) {
            return {
              cycle: finishedInnings.cycle,
              innings: finishedInnings.innings,
              battingTeam: finishedInnings.battingTeam,
              bowlingTeam: finishedInnings.bowlingTeam,
              score: `${finishedInnings.scorecard.runs}/${finishedInnings.scorecard.wickets} (${finishedInnings.scorecard.overs})`,
              highlights: parsed,
              source: result.provider,
              timestamp: new Date().toISOString()
            };
          }
        }
      } catch {
        // Fall through to deterministic summary
      }
    }

    return {
      cycle: finishedInnings.cycle,
      innings: finishedInnings.innings,
      battingTeam: finishedInnings.battingTeam,
      bowlingTeam: finishedInnings.bowlingTeam,
      score: `${finishedInnings.scorecard.runs}/${finishedInnings.scorecard.wickets} (${finishedInnings.scorecard.overs})`,
      highlights: localHighlights,
      source: "grounded-local",
      timestamp: new Date().toISOString()
    };
  }
}

module.exports = {
  AIService,
  isNumericallyGrounded,
  extractNumbers,
  answerFromFacts
};
