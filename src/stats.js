function getInningsBalls(match, innings = match.innings, cycle = match.cycle) {
  return match.balls.filter(
    (ball) =>
      (ball.cycle ?? 1) === cycle &&
      (ball.innings ?? 1) === innings
  );
}

function computeScorecard(match, innings = match.innings, cycle = match.cycle) {
  const balls = getInningsBalls(match, innings, cycle);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let extras = 0;
  let wides = 0;
  let noBalls = 0;

  for (const ball of balls) {
    runs += ball.runs;
    if (ball.wicket) wickets += 1;
    if (ball.legal !== false) legalBalls += 1;
    if (ball.extraType === "wide") {
      extras += ball.extras || 1;
      wides += 1;
    } else if (ball.extraType === "noball") {
      extras += ball.extras || 1;
      noBalls += 1;
    } else {
      if (ball.runs === 4) fours += 1;
      if (ball.runs === 6) sixes += 1;
    }
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const remBalls = legalBalls % 6;
  const overs = `${completedOvers}.${remBalls}`;
  const runRate = legalBalls > 0 ? ((runs * 6) / legalBalls).toFixed(2) : "0.00";

  const remainingBalls = Math.max(0, match.oversPerInnings * 6 - legalBalls);
  const runsNeeded =
    match.target && innings === 2 ? Math.max(0, match.target - runs) : null;
  const requiredRunRate =
    runsNeeded !== null && remainingBalls > 0
      ? ((runsNeeded * 6) / remainingBalls).toFixed(2)
      : null;

  return {
    cycle,
    innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs,
    runRate,
    extras,
    wides,
    noBalls,
    fours,
    sixes,
    target: innings === 2 ? match.target : null,
    runsNeeded,
    remainingBalls,
    requiredRunRate,
    oversPerInnings: match.oversPerInnings,
    striker: match.striker,
    nonStriker: match.nonStriker,
    bowler: match.currentBowler
  };
}

function computeBattingStats(match, innings = match.innings, cycle = match.cycle) {
  const balls = getInningsBalls(match, innings, cycle);
  const table = new Map();

  for (const ball of balls) {
    const name = ball.batsman;
    if (!table.has(name)) {
      table.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: "not out"
      });
    }
    const row = table.get(name);
    const batRuns =
      typeof ball.batsmanRunsOnBall === "number"
        ? ball.batsmanRunsOnBall
        : ball.extraType === "wide"
          ? 0
          : ball.extraType === "noball"
            ? Math.max(0, ball.runs - (ball.extras || 1))
            : ball.runs;

    row.runs += batRuns;
    if (ball.extraType !== "wide") {
      row.balls += 1;
    }
    if (batRuns === 4 && !ball.extraType) row.fours += 1;
    if (batRuns === 6 && !ball.extraType) row.sixes += 1;
    if (ball.wicket) {
      row.out = true;
      row.dismissal = ball.dismissal || `out b ${ball.bowler}`;
    }
  }

  return [...table.values()].map((row) => ({
    ...row,
    strikeRate: row.balls > 0 ? ((row.runs * 100) / row.balls).toFixed(1) : "0.0"
  }));
}

function computeBowlingStats(match, innings = match.innings, cycle = match.cycle) {
  const balls = getInningsBalls(match, innings, cycle);
  const table = new Map();

  for (const ball of balls) {
    const name = ball.bowler;
    if (!table.has(name)) {
      table.set(name, {
        name,
        legalBalls: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0
      });
    }
    const row = table.get(name);
    if (ball.legal !== false) row.legalBalls += 1;
    row.runs += ball.runs;
    if (ball.wicket) row.wickets += 1;
    if (ball.extraType === "wide") row.wides += 1;
    if (ball.extraType === "noball") row.noBalls += 1;
  }

  return [...table.values()].map((row) => ({
    ...row,
    overs: `${Math.floor(row.legalBalls / 6)}.${row.legalBalls % 6}`,
    economy:
      row.legalBalls > 0 ? ((row.runs * 6) / row.legalBalls).toFixed(2) : "0.00"
  }));
}

function computeRecentOverBalls(match) {
  const current = getInningsBalls(match).filter(
    (ball) => ball.over === match.currentOver
  );
  return current.slice(-8).map((ball) => ({
    seq: ball.seq,
    label: ball.wicket
      ? "W"
      : ball.extraType === "wide"
        ? `${ball.runs}Wd`
        : ball.extraType === "noball"
          ? `${ball.runs}Nb`
          : String(ball.runs),
    runs: ball.runs,
    wicket: ball.wicket,
    legal: ball.legal !== false,
    extraType: ball.extraType || null
  }));
}

function computeOverRuns(match, over, innings = match.innings, cycle = match.cycle) {
  return getInningsBalls(match, innings, cycle)
    .filter((ball) => ball.over === over)
    .reduce((sum, ball) => sum + ball.runs, 0);
}

function computeLeaderboard(match) {
  const totals = new Map();
  for (const pred of match.predictions) {
    const existing = totals.get(pred.userId) || {
      userId: pred.userId,
      name: pred.userName,
      points: 0,
      predictions: 0,
      exactHits: 0,
      adjacentHits: 0
    };
    existing.predictions += 1;
    if (typeof pred.score === "number") {
      existing.points += pred.score;
      if (pred.score === 10) existing.exactHits += 1;
      else if (pred.score === 3) existing.adjacentHits += 1;
    }
    totals.set(pred.userId, existing);
  }
  return [...totals.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.exactHits - a.exactHits ||
      a.name.localeCompare(b.name)
  );
}

function bucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

function buildMatchFacts(match) {
  const inningsBalls = getInningsBalls(match);
  const scorecard = computeScorecard(match);
  const batting = computeBattingStats(match).sort((a, b) => b.runs - a.runs);
  const bowling = computeBowlingStats(match).sort(
    (a, b) => b.wickets - a.wickets || a.runs - b.runs
  );
  const lastBall = inningsBalls.at(-1) || null;
  const lastOverNumber = Math.max(
    1,
    match.ballsInCurrentOver === 0 ? match.currentOver - 1 : match.currentOver
  );
  const lastOverRuns = inningsBalls.length
    ? computeOverRuns(match, lastOverNumber)
    : 0;

  return {
    matchName: match.name,
    innings: match.innings,
    cycle: match.cycle,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    scorecard,
    batting,
    bowling,
    topScorer: batting[0] || null,
    topWicketTaker: bowling.find((b) => b.wickets > 0) || bowling[0] || null,
    lastBall,
    lastOverNumber,
    lastOverRuns,
    totalBallsRecorded: inningsBalls.length,
    lastResult: match.result || null
  };
}

module.exports = {
  getInningsBalls,
  computeScorecard,
  computeBattingStats,
  computeBowlingStats,
  computeRecentOverBalls,
  computeOverRuns,
  computeLeaderboard,
  bucketForRuns,
  buildMatchFacts
};
