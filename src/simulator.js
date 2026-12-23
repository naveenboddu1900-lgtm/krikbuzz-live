const { TEAMS, BOWLERS } = require("./store");
const {
  getInningsBalls,
  computeScorecard,
  computeBattingStats,
  computeOverRuns,
  bucketForRuns,
  computeLeaderboard
} = require("./stats");

// Deterministic weighted outcome pool (realistic T20 scoring rhythm)
const OUTCOMES = [
  { runs: 0, legal: true, extraType: null, wicket: false },
  { runs: 1, legal: true, extraType: null, wicket: false },
  { runs: 1, legal: true, extraType: null, wicket: false },
  { runs: 2, legal: true, extraType: null, wicket: false },
  { runs: 4, legal: true, extraType: null, wicket: false },
  { runs: 0, legal: true, extraType: null, wicket: false },
  { runs: 1, legal: true, extraType: null, wicket: false },
  { runs: 1, legal: false, extraType: "wide", extras: 1, wicket: false },
  { runs: 6, legal: true, extraType: null, wicket: false },
  { runs: 1, legal: true, extraType: null, wicket: false },
  { runs: 0, legal: true, extraType: null, wicket: false },
  { runs: 2, legal: true, extraType: null, wicket: false },
  { runs: 4, legal: true, extraType: null, wicket: false },
  { runs: 1, legal: false, extraType: "noball", extras: 1, wicket: false },
  { runs: 0, legal: true, extraType: null, wicket: true },
  { runs: 3, legal: true, extraType: null, wicket: false },
  { runs: 1, legal: true, extraType: null, wicket: false },
  { runs: 6, legal: true, extraType: null, wicket: false }
];

const DISMISSAL_TYPES = [
  "caught behind",
  "bowled",
  "lbw",
  "caught at deep mid-wicket",
  "caught at cover"
];

function scorePredictionsForOver(match, cycle, innings, over) {
  const runs = computeOverRuns(match, over, innings, cycle);
  const actualBucket = bucketForRuns(runs);
  const order = ["0-5", "6-10", "11+"];
  const actualIndex = order.indexOf(actualBucket);

  const scored = [];
  for (const pred of match.predictions) {
    if (
      (pred.cycle ?? 1) === cycle &&
      pred.innings === innings &&
      pred.over === over &&
      pred.score === null
    ) {
      const predictedIndex = order.indexOf(pred.bucket);
      const diff = Math.abs(predictedIndex - actualIndex);
      pred.actualRuns = runs;
      pred.actualBucket = actualBucket;
      pred.score = diff === 0 ? 10 : diff === 1 ? 3 : 0;
      scored.push(pred);
    }
  }
  return scored;
}

function buildTemplateCommentary(ball) {
  const overLabel = `${ball.over - 1}.${ball.legal ? ball.ballInOver : ball.ballInOver}`;
  if (ball.wicket) {
    return `${overLabel} WICKET! ${ball.bowler} removes ${ball.batsman} (${ball.dismissal}) — leaves on ${ball.batsmanRuns}.`;
  }
  if (ball.extraType === "wide") {
    return `${overLabel} Wide ball from ${ball.bowler}, ${ball.runs} extra added to ${ball.battingTeam}'s total.`;
  }
  if (ball.extraType === "noball") {
    return `${overLabel} No ball! ${ball.bowler} oversteps, ${ball.runs} run${ball.runs === 1 ? "" : "s"} recorded.`;
  }
  if (ball.runs === 6) {
    return `${overLabel} SIX! ${ball.batsman} sends ${ball.bowler} cleanly over the boundary!`;
  }
  if (ball.runs === 4) {
    return `${overLabel} FOUR! ${ball.batsman} punches ${ball.bowler} through the gap to the rope.`;
  }
  if (ball.runs === 0) {
    return `${overLabel} Dot ball. ${ball.bowler} keeps ${ball.batsman} quiet.`;
  }
  return `${overLabel} ${ball.batsman} takes ${ball.runs} run${ball.runs === 1 ? "" : "s"} off ${ball.bowler}.`;
}

function pickNextOutcome(seq, matchId = "demo") {
  // Per-match phase offset so worldwide matches play out differently!
  let seed = 0;
  for (let i = 0; i < matchId.length; i += 1) seed += matchId.charCodeAt(i);
  const idx = (seq * 7 + (seq % 5) * 3 + seed) % OUTCOMES.length;
  return OUTCOMES[idx];
}

function advanceMatch(match, aiService) {
  const seq = match.lastSeq + 1;
  match.lastSeq = seq;

  const outcome = pickNextOutcome(seq, match.id);
  const battingXI = TEAMS[match.battingTeam] || TEAMS.India;
  const bowlingAttack = BOWLERS[match.bowlingTeam] || BOWLERS.Australia;

  const striker = match.striker || battingXI[0];
  const bowler = match.currentBowler || bowlingAttack[(match.currentOver - 1) % bowlingAttack.length];

  const prevBatRow = computeBattingStats(match).find((b) => b.name === striker);
  const batsmanRunsOnBall = outcome.extraType ? 0 : outcome.runs;
  const batsmanRuns = (prevBatRow ? prevBatRow.runs : 0) + batsmanRunsOnBall;
  const isLegal = outcome.legal !== false;

  const ballInOver = isLegal
    ? match.ballsInCurrentOver + 1
    : match.ballsInCurrentOver;

  const dismissal = outcome.wicket
    ? `${DISMISSAL_TYPES[seq % DISMISSAL_TYPES.length]} b ${bowler}`
    : null;

  const ball = {
    type: "ball",
    seq,
    matchId: match.id,
    cycle: match.cycle,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    over: match.currentOver,
    ballInOver,
    batsman: striker,
    batsmanRunsOnBall,
    batsmanRuns,
    bowler,
    runs: outcome.runs,
    extras: outcome.extras || 0,
    extraType: outcome.extraType || null,
    wicket: Boolean(outcome.wicket),
    dismissal,
    legal: isLegal,
    timestamp: new Date().toISOString()
  };
  ball.commentary = buildTemplateCommentary(ball);
  ball.commentarySource = "template";

  match.balls.push(ball);

  // Rotate strike or bring in next batter
  if (ball.wicket) {
    const nextIdx = match.nextBatsmanIndex;
    if (nextIdx < battingXI.length) {
      match.striker = battingXI[nextIdx];
      match.nextBatsmanIndex += 1;
    } else {
      match.striker = battingXI[0];
    }
  } else if (isLegal && outcome.runs % 2 === 1) {
    const prevStriker = match.striker;
    match.striker = match.nonStriker;
    match.nonStriker = prevStriker;
  }

  let scoredPredictions = [];
  let completedOver = null;
  let inningsCompleted = null;

  if (isLegal) {
    match.ballsInCurrentOver += 1;
    if (match.ballsInCurrentOver === 6) {
      completedOver = match.currentOver;
      scoredPredictions = scorePredictionsForOver(
        match,
        match.cycle,
        match.innings,
        completedOver
      );
      match.currentOver += 1;
      match.ballsInCurrentOver = 0;

      // End of over: swap strike and rotate bowler
      const prevStriker = match.striker;
      match.striker = match.nonStriker;
      match.nonStriker = prevStriker;
      match.currentBowler = bowlingAttack[(match.currentOver - 1) % bowlingAttack.length];
    }
  }

  const card = computeScorecard(match);
  const inningsDone =
    card.wickets >= 10 ||
    card.legalBalls >= match.oversPerInnings * 6 ||
    (match.innings === 2 && match.target && card.runs >= match.target);

  if (inningsDone) {
    // Score any remaining open predictions on the final partial over too
    if (match.ballsInCurrentOver > 0) {
      const partialScored = scorePredictionsForOver(
        match,
        match.cycle,
        match.innings,
        match.currentOver
      );
      scoredPredictions = scoredPredictions.concat(partialScored);
    }

    const finishedInnings = {
      cycle: match.cycle,
      innings: match.innings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      scorecard: card,
      batting: computeBattingStats(match),
      balls: getInningsBalls(match).length
    };
    inningsCompleted = finishedInnings;

    if (match.innings === 1) {
      match.target = card.runs + 1;
      match.innings = 2;
      const oldBat = match.battingTeam;
      match.battingTeam = match.bowlingTeam;
      match.bowlingTeam = oldBat;
      match.currentOver = 1;
      match.ballsInCurrentOver = 0;
      match.nextBatsmanIndex = 2;
      match.striker = TEAMS[match.battingTeam][0];
      match.nonStriker = TEAMS[match.battingTeam][1];
      match.currentBowler = BOWLERS[match.bowlingTeam][0];
      match.result = `${match.battingTeam} need ${match.target} runs to win`;
    } else {
      const margin =
        card.runs >= match.target
          ? `${match.battingTeam} won by ${Math.max(1, 10 - card.wickets)} wicket${10 - card.wickets === 1 ? "" : "s"}`
          : card.runs === match.target - 1
            ? "Match tied!"
            : `${match.bowlingTeam} won by ${match.target - 1 - card.runs} run${match.target - 1 - card.runs === 1 ? "" : "s"}`;
      match.result = `${margin} — restarting live demo match`;
      // Loop forever cleanly using this match's own teams & strictly increasing seq!
      const home = match.homeTeam || "India";
      const away = match.awayTeam || "Australia";
      match.cycle += 1;
      match.innings = 1;
      match.battingTeam = home;
      match.bowlingTeam = away;
      match.target = null;
      match.currentOver = 1;
      match.ballsInCurrentOver = 0;
      match.nextBatsmanIndex = 2;
      match.striker = (TEAMS[home] || TEAMS.India)[0];
      match.nonStriker = (TEAMS[home] || TEAMS.India)[1];
      match.currentBowler = (BOWLERS[away] || BOWLERS.Australia)[0];
    }
  }

  // Attach live scorecard snapshot so clients stay 100% accurate with zero extra HTTP fetches
  ball.scorecard = computeScorecard(match);

  // Trigger optional non-blocking commentary upgrade metadata
  if (aiService && typeof aiService.hasRemoteProvider === "function") {
    ball.aiPending = aiService.hasRemoteProvider();
  }

  return {
    ball,
    completedOver,
    scoredPredictions,
    leaderboard: scoredPredictions.length > 0 ? computeLeaderboard(match) : null,
    inningsCompleted
  };
}

module.exports = {
  advanceMatch,
  scorePredictionsForOver,
  buildTemplateCommentary
};
