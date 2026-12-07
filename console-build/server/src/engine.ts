// Scoring engine: a faithful port of the fixed analyze_segment.py pipeline
// that was verified on the CAM 04 footage on 2026-11-27.
//
//   Detect → State → Transition → Score
//
// 1. CLAMP: rack counts above the physical rack capacity are impossible
//    (detector double-counts); they are clamped to rack_full.
// 2. HOLD (flicker filter): a new rack level only becomes the held level when
//    it persists for hold_seconds. Shorter excursions are flicker and are
//    suppressed. This is the fix that took the 23–24 min segment from ~14
//    flicker events down to 1 real event.
// 3. TRANSITIONS: a held drop is a TAKE, a held rise is a RETURN.
// 3 + 4 · SCORE: a take still open after grace scores ptsMinus
//    (MISSING) to the taker; a return scores ptsPlus to WHOEVER
//    re-racks it, whenever it happens — returns have no time limit,
//    so a take returned after grace yields BOTH the −1 (already
//    applied at expiry) and the +1 (mirrors identity/scoring.py,
//    whose dedup key includes the kind). A return with no matching
//    take is INCONCLUSIVE (RETURN_NO_TAKE) and never scores — per
//    the SOW rule, unreliable attribution never auto-applies a demerit.

export interface Sample {
  t: number;
  c: number;
}

export interface EngineParams {
  rackFull: number;
  holdSeconds: number;
  graceSeconds: number;
  ptsPlus: number;
  ptsMinus: number;
}

export interface EngineEvent {
  t: number;
  kind: "return" | "missing" | "inconclusive" | "pending";
  label: string;
  from: number;
  to: number;
  durationSec: number | null;
  points: number;
  scored: boolean;
  note: string;
}

export interface EngineResult {
  events: EngineEvent[];
  held: Sample[];
  rawTransitions: number;
  heldTransitions: number;
  suppressed: number;
  clamped: number;
  scoredPlus: number;
  scoredMinus: number;
  inconclusive: number;
  pending: number;
  netPoints: number;
  log: string[];
}

export function runEngine(samplesIn: Sample[], p: EngineParams): EngineResult {
  const log: string[] = [];
  const samples = [...samplesIn].sort((a, b) => a.t - b.t);
  const first = samples[0];
  if (!first) {
    return {
      events: [],
      held: [],
      rawTransitions: 0,
      heldTransitions: 0,
      suppressed: 0,
      clamped: 0,
      scoredPlus: 0,
      scoredMinus: 0,
      inconclusive: 0,
      pending: 0,
      netPoints: 0,
      log: ["No samples supplied — nothing to score."],
    };
  }

  // 1 · clamp
  let clamped = 0;
  const clampedSeries = samples.map((s) => {
    if (s.c > p.rackFull) clamped += 1;
    return { t: s.t, c: Math.min(s.c, p.rackFull) };
  });
  log.push(
    `Loaded ${samples.length} samples · span ${first.t.toFixed(1)}s → ${samples[samples.length - 1]?.t.toFixed(1)}s.`,
  );
  log.push(
    clamped > 0
      ? `Clamp: ${clamped} sample(s) above rack capacity ${p.rackFull} pulled down to ${p.rackFull} (detector over-count).`
      : `Clamp: no samples above rack capacity ${p.rackFull}.`,
  );

  // raw transitions on the clamped series (what the unfixed pipeline saw)
  let rawTransitions = 0;
  for (let i = 1; i < clampedSeries.length; i++) {
    if (clampedSeries[i]?.c !== clampedSeries[i - 1]?.c) rawTransitions += 1;
  }

  // 2 · hold filter → held level series + confirmed transitions
  interface Transition {
    t: number;
    from: number;
    to: number;
  }
  const transitions: Transition[] = [];
  const held: Sample[] = [];
  let level = first.c;
  let candValue: number | null = null;
  let candSince = 0;
  for (const s of clampedSeries) {
    if (s.c === level) {
      candValue = null;
    } else if (candValue === s.c) {
      if (s.t - candSince >= p.holdSeconds) {
        transitions.push({ t: candSince + p.holdSeconds, from: level, to: s.c });
        level = s.c;
        candValue = null;
      }
    } else {
      candValue = s.c;
      candSince = s.t;
    }
    held.push({ t: s.t, c: level });
  }
  const suppressed = Math.max(0, rawTransitions - transitions.length);
  log.push(
    `Hold filter (${p.holdSeconds}s): ${rawTransitions} raw level change(s) → ${transitions.length} held transition(s); ${suppressed} flicker change(s) suppressed.`,
  );

  // 3 + 4 · pair takes and returns, apply grace scoring
  const events: EngineEvent[] = [];
  const openTakes: number[] = []; // timestamps of unmatched takes (FIFO)
  let scoredPlus = 0;
  let scoredMinus = 0;
  let inconclusive = 0;
  for (const tr of transitions) {
    if (tr.to < tr.from) {
      for (let k = tr.to; k < tr.from; k++) openTakes.push(tr.t);
      log.push(
        `TAKE at ${tr.t.toFixed(1)}s · rack ${tr.from} → ${tr.to} (${tr.from - tr.to} unit(s) out, grace ${p.graceSeconds}s started).`,
      );
    } else {
      for (let k = tr.from; k < tr.to; k++) {
        const takeT = openTakes.shift();
        if (takeT === undefined) {
          inconclusive += 1;
          events.push({
            t: tr.t,
            kind: "inconclusive",
            label: "Return — no matching take",
            from: tr.from,
            to: tr.to,
            durationSec: null,
            points: 0,
            scored: false,
            note: "RETURN_NO_TAKE · the take happened before this data starts, so it cannot be attributed. Inconclusive — never auto-scored.",
          });
          log.push(
            `RETURN at ${tr.t.toFixed(1)}s · rack ${tr.from} → ${tr.to} — no open take to match → INCONCLUSIVE (RETURN_NO_TAKE), no score.`,
          );
        } else {
          const dur = tr.t - takeT;
          if (dur <= p.graceSeconds) {
            scoredPlus += 1;
            events.push({
              t: tr.t,
              kind: "return",
              label: "Returned — re-racker scores",
              from: tr.from,
              to: tr.to,
              durationSec: Math.round(dur),
              points: p.ptsPlus,
              scored: true,
              note: `Take at ${takeT.toFixed(1)}s re-racked after ${Math.round(dur)}s — +${p.ptsPlus} to the returner. Returns score whenever they happen; the ${p.graceSeconds}s grace only decides the taker's −1.`,
            });
            log.push(
              `RETURN at ${tr.t.toFixed(1)}s · rack ${tr.from} → ${tr.to} — matched take from ${takeT.toFixed(1)}s (${Math.round(dur)}s ≤ ${p.graceSeconds}s grace) → +${p.ptsPlus} pt to the returner.`,
            );
          } else {
            // Late return: the −1 already applied to the taker at
            // grace expiry (emitted here as the MISSING event), and
            // the return itself still scores +1 to the returner —
            // one take yields both, exactly like scoring.py.
            scoredMinus += 1;
            events.push({
              t: takeT + p.graceSeconds,
              kind: "missing",
              label: "Not returned — grace expired",
              from: tr.from,
              to: tr.to,
              durationSec: Math.round(dur),
              points: p.ptsMinus,
              scored: true,
              note: `Take at ${takeT.toFixed(1)}s was still out when the ${p.graceSeconds}s grace expired → ${p.ptsMinus} to the taker. It was re-racked later (see the return at ${tr.t.toFixed(1)}s).`,
            });
            scoredPlus += 1;
            events.push({
              t: tr.t,
              kind: "return",
              label: "Returned late — re-racker scores",
              from: tr.from,
              to: tr.to,
              durationSec: Math.round(dur),
              points: p.ptsPlus,
              scored: true,
              note: `Take at ${takeT.toFixed(1)}s re-racked after ${Math.round(dur)}s — past the ${p.graceSeconds}s grace, so the taker's −1 stands, and the return itself scores +${p.ptsPlus} to whoever re-racked it: returns have no time limit.`,
            });
            log.push(
              `RETURN (late) at ${tr.t.toFixed(1)}s · rack ${tr.from} → ${tr.to} — take from ${takeT.toFixed(1)}s: −1 already applied at grace expiry (${Math.round(dur)}s > ${p.graceSeconds}s) → +${p.ptsPlus} pt to the returner.`,
            );
          }
        }
      }
    }
  }
  const lastT = samples[samples.length - 1]?.t ?? first.t;
  let pending = 0;
  for (const takeT of openTakes) {
    const age = lastT - takeT;
    if (age > p.graceSeconds) {
      scoredMinus += 1;
      events.push({
        t: takeT + p.graceSeconds,
        kind: "missing",
        label: "Not returned — grace expired",
        from: level,
        to: level,
        durationSec: Math.round(age),
        points: p.ptsMinus,
        scored: true,
        note: `Take at ${takeT.toFixed(1)}s still out at end of data (${Math.round(age)}s > ${p.graceSeconds}s grace).`,
      });
      log.push(
        `MISSING · take from ${takeT.toFixed(1)}s never returned — grace expired at ${(takeT + p.graceSeconds).toFixed(1)}s → ${p.ptsMinus} pt.`,
      );
    } else {
      pending += 1;
      events.push({
        t: takeT,
        kind: "pending",
        label: "Take still open",
        from: level,
        to: level,
        durationSec: Math.round(age),
        points: 0,
        scored: false,
        note: `Take at ${takeT.toFixed(1)}s is ${Math.round(age)}s old — still inside the ${p.graceSeconds}s grace at end of data.`,
      });
      log.push(
        `PENDING · take from ${takeT.toFixed(1)}s still inside grace at end of data — not scored.`,
      );
    }
  }
  events.sort((a, b) => a.t - b.t);
  const netPoints = scoredPlus * p.ptsPlus + scoredMinus * p.ptsMinus;
  log.push(
    `Done: ${scoredPlus} scored return(s), ${scoredMinus} missed, ${inconclusive} inconclusive, ${pending} pending · net ${netPoints > 0 ? "+" : ""}${netPoints} pt(s).`,
  );

  return {
    events,
    held,
    rawTransitions,
    heldTransitions: transitions.length,
    suppressed,
    clamped,
    scoredPlus,
    scoredMinus,
    inconclusive,
    pending,
    netPoints,
    log,
  };
}
