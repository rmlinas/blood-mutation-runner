import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { validateManifest } from "../src/manifest.mjs";
import { runTrials } from "../src/trial.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const examplesDir = join(here, "..", "examples");
const paired = JSON.parse(readFileSync(join(examplesDir, "paired.json"), "utf8"));

function commandWorks(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", shell: false });
  return result.status === 0;
}

const hasCargo = commandWorks("cargo", ["--version"]) && commandWorks("rustc", ["--version"]);
const hasBlood = commandWorks("blood", ["--version"]);

test("paired.json names Blood check/test and Rust cargo test commands", () => {
  const manifest = validateManifest(paired);
  const blood = manifest.targets.find((target) => target.id === "blood-clamp");
  const rust = manifest.targets.find((target) => target.id === "rust-clamp");
  assert.deepEqual(blood.check, ["blood", "check"]);
  assert.deepEqual(blood.test, ["blood", "test", "--engine", "vm"]);
  assert.deepEqual(rust.check, ["cargo", "test", "--offline", "--no-run"]);
  assert.deepEqual(rust.test, ["cargo", "test", "--offline"]);
  assert.equal(manifest.mutations.filter((mutation) => mutation.target === "blood-clamp").length, 3);
  assert.equal(manifest.mutations.filter((mutation) => mutation.target === "rust-clamp").length, 3);
});

test("rust clamp demo classifies compile_rejected, killed, and survived", { skip: !hasCargo }, () => {
  const rustOnly = {
    ...paired,
    targets: paired.targets.filter((target) => target.id === "rust-clamp"),
    mutations: paired.mutations.filter((mutation) => mutation.target === "rust-clamp"),
  };
  const report = runTrials(rustOnly, { manifestDir: examplesDir });
  assert.equal(report.targets[0].baseline.status, "passed");
  assert.deepEqual(
    report.results.map((row) => [row.mutationId, row.status]),
    [
      ["rust-compile-error", "compile_rejected"],
      ["rust-caught-logic", "killed"],
      ["rust-missed-logic", "survived"],
    ],
  );
});

test("blood clamp demo classifies compile_rejected, killed, and survived", { skip: !hasBlood }, () => {
  const bloodOnly = {
    ...paired,
    targets: paired.targets.filter((target) => target.id === "blood-clamp"),
    mutations: paired.mutations.filter((mutation) => mutation.target === "blood-clamp"),
  };
  const report = runTrials(bloodOnly, { manifestDir: examplesDir });
  assert.equal(report.targets[0].baseline.status, "passed");
  assert.deepEqual(
    report.results.map((row) => [row.mutationId, row.status]),
    [
      ["blood-compile-error", "compile_rejected"],
      ["blood-caught-logic", "killed"],
      ["blood-missed-logic", "survived"],
    ],
  );
});

test("blood compiler trial stays untested when blood is missing", { skip: hasBlood }, () => {
  assert.equal(hasBlood, false);
});
