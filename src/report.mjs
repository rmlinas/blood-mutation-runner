const UNFINISHED = new Set([
  "baseline_failed",
  "timeout",
  "runner_error",
  "invalid_edit",
]);

export function mutationScore(results) {
  let killed = 0;
  let survived = 0;
  for (const row of results) {
    if (row.status === "killed") killed += 1;
    if (row.status === "survived") survived += 1;
  }
  const denom = killed + survived;
  if (denom === 0) return null;
  return killed / denom;
}

export function testStrengthMeasured(results) {
  return results.some((row) => row.status === "killed" || row.status === "survived");
}

export function exitCodeForReport(report) {
  if (report.error) return 2;
  for (const target of report.targets ?? []) {
    if (target.baseline?.status && target.baseline.status !== "passed") return 2;
  }
  for (const row of report.results ?? []) {
    if (UNFINISHED.has(row.status)) return 2;
  }
  if ((report.results ?? []).some((row) => row.status === "survived")) return 1;
  return 0;
}

function publicMutation(row) {
  return {
    target: row.target,
    mutationId: row.mutationId,
    status: row.status,
    durationMs: row.durationMs,
  };
}

export function buildReport(trial) {
  const results = (trial.results ?? []).map(publicMutation);
  const targets = (trial.targets ?? []).map((target) => ({
    id: target.id,
    baseline: {
      status: target.baseline.status,
      durationMs: target.baseline.durationMs,
    },
    mutations: (target.mutations ?? []).map(publicMutation),
  }));
  const score = mutationScore(results);
  const measured = testStrengthMeasured(results);
  const report = {
    results,
    targets,
    score,
    testStrengthMeasured: measured,
  };
  if (!measured) {
    report.note = "Test strength was not measured.";
  }
  return report;
}

export function errorReport(message) {
  return {
    error: message,
    results: [],
    targets: [],
    score: null,
    testStrengthMeasured: false,
    note: "Test strength was not measured.",
  };
}
