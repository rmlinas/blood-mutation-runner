#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { ManifestError } from "../src/manifest.mjs";
import { buildReport, errorReport, exitCodeForReport } from "../src/report.mjs";
import { runTrials } from "../src/trial.mjs";

function writeJson(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function finish(payload) {
  writeJson(payload);
  process.exit(exitCodeForReport(payload));
}

const manifestArg = process.argv[2];
if (!manifestArg || process.argv.length !== 3) {
  finish(errorReport("usage: blood-mutation-runner MANIFEST"));
}

const manifestPath = resolve(manifestArg);
let parsed;
try {
  parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch {
  finish(errorReport("manifest could not be read"));
}

try {
  const trial = runTrials(parsed, { manifestDir: dirname(manifestPath) });
  finish(buildReport(trial));
} catch (error) {
  if (error instanceof ManifestError) {
    finish(errorReport("manifest is invalid"));
  }
  finish(errorReport("runner failed"));
}
