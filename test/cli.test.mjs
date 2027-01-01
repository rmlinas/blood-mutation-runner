import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { buildReport, exitCodeForReport, mutationScore } from "../src/report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "..", "bin", "run.mjs");
const demoManifest = join(here, "..", "examples", "demo.json");

function writeFakeProject(root) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "value.txt"), "ready\n");
  writeFileSync(
    join(root, "check.mjs"),
    `import { readFileSync } from "node:fs";
const value = readFileSync("value.txt", "utf8").trim();
if (value === "compile-error") process.exit(1);
if (value === "hang-check") {
  const start = Date.now();
  while (Date.now() - start < 30_000) {}
}
process.exit(0);
`,
  );
  writeFileSync(
    join(root, "test.mjs"),
    `import { readFileSync } from "node:fs";
const value = readFileSync("value.txt", "utf8").trim();
if (value === "wrong-answer") process.exit(1);
process.exit(0);
`,
  );
}

function makeCase(mutations, timeoutMs = 2000) {
  const dir = mkdtempSync(join(tmpdir(), "bmr-cli-"));
  writeFakeProject(join(dir, "proj"));
  const manifest = {
    timeoutMs,
    targets: [
      {
        id: "fake",
        root: "proj",
        check: ["node", "check.mjs"],
        test: ["node", "test.mjs"],
      },
    ],
    mutations,
  };
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { dir, manifestPath };
}

function runCli(manifestPath) {
  return spawnSync("node", [cli, manifestPath], {
    encoding: "utf8",
    shell: false,
  });
}

test("score is killed / (killed + survived) and null when empty", () => {
  assert.equal(
    mutationScore([
      { status: "killed" },
      { status: "survived" },
      { status: "compile_rejected" },
    ]),
    0.5,
  );
  assert.equal(mutationScore([{ status: "compile_rejected" }]), null);
});

test("one killed, one survived, and one compile_rejected score 0.5 and exit 1", () => {
  const { dir, manifestPath } = makeCase([
    { id: "compile", target: "fake", file: "value.txt", find: "ready", replace: "compile-error" },
    { id: "logic", target: "fake", file: "value.txt", find: "ready", replace: "wrong-answer" },
    { id: "miss", target: "fake", file: "value.txt", find: "ready", replace: "ready-alt" },
  ]);
  try {
    const result = runCli(manifestPath);
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.equal(report.score, 0.5);
    assert.equal(report.results.length, 3);
    for (const row of report.results) {
      assert.equal(typeof row.target, "string");
      assert.equal(typeof row.mutationId, "string");
      assert.equal(typeof row.status, "string");
      assert.equal(typeof row.durationMs, "number");
    }
    assert.equal(result.stdout.includes("ready"), false);
    assert.equal(result.stdout.includes("wrong-answer"), false);
    assert.equal(result.stdout.includes("stdout"), false);
    assert.equal(result.stdout.includes("stderr"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("adding a timeout exits 2", () => {
  const { dir, manifestPath } = makeCase(
    [
      { id: "compile", target: "fake", file: "value.txt", find: "ready", replace: "compile-error" },
      { id: "logic", target: "fake", file: "value.txt", find: "ready", replace: "wrong-answer" },
      { id: "miss", target: "fake", file: "value.txt", find: "ready", replace: "ready-alt" },
      { id: "hang", target: "fake", file: "value.txt", find: "ready", replace: "hang-check" },
    ],
    200,
  );
  try {
    const result = runCli(manifestPath);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.results.some((row) => row.status === "timeout"), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("when every mutation is rejected the report says test strength was not measured", () => {
  const { dir, manifestPath } = makeCase([
    { id: "compile-a", target: "fake", file: "value.txt", find: "ready", replace: "compile-error" },
    { id: "compile-b", target: "fake", file: "value.txt", find: "ready", replace: "compile-error" },
  ]);
  try {
    const result = runCli(manifestPath);
    assert.equal(result.status, 0);
    const report = JSON.parse(result.stdout);
    assert.equal(report.score, null);
    assert.equal(report.testStrengthMeasured, false);
    assert.match(report.note, /Test strength was not measured/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("examples/demo.json runs the Node demo and exits 1", () => {
  const result = runCli(demoManifest);
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(
    report.results.map((row) => [row.mutationId, row.status]),
    [
      ["reject-compile", "compile_rejected"],
      ["caught-logic", "killed"],
      ["missed-logic", "survived"],
    ],
  );
  assert.equal(report.score, 0.5);
});

test("an invalid manifest exits 2 and starts no process", () => {
  const dir = mkdtempSync(join(tmpdir(), "bmr-cli-bad-"));
  const marker = join(dir, "spawned.marker");
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(
    manifestPath,
    `${JSON.stringify({
      targets: [
        {
          id: "fake",
          root: "proj",
          check: ["node", "-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran")`],
          test: ["node", "test.mjs"],
        },
      ],
      mutations: [{ id: "one", target: "fake", file: "value.txt", find: "", replace: "x" }],
    })}\n`,
  );
  try {
    const result = runCli(manifestPath);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.error, "manifest is invalid");
    assert.equal(spawnSync("test", ["-f", marker]).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildReport omits source text", () => {
  const report = buildReport({
    results: [{ target: "t", mutationId: "m", status: "killed", durationMs: 3, find: "secret-source" }],
    targets: [
      {
        id: "t",
        baseline: { status: "passed", durationMs: 1 },
        mutations: [{ target: "t", mutationId: "m", status: "killed", durationMs: 3 }],
      },
    ],
  });
  assert.equal(JSON.stringify(report).includes("secret-source"), false);
  assert.equal(exitCodeForReport(report), 0);
});
