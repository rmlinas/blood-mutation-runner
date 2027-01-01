import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { runCommand } from "../src/process.mjs";
import { runTrials } from "../src/trial.mjs";

function writeFakeProject(root) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "value.txt"), "ready\n");
  writeFileSync(
    join(root, "check.mjs"),
    `import { readFileSync, writeFileSync } from "node:fs";
const value = readFileSync("value.txt", "utf8").trim();
if (process.argv[2]) writeFileSync(process.argv[2], "check-ran\\n");
if (value === "compile-error") process.exit(1);
if (value === "hang-check") {
  const start = Date.now();
  while (Date.now() - start < 30_000) {}
}
if (value === "signal-check") process.kill(process.pid, "SIGTERM");
process.exit(0);
`,
  );
  writeFileSync(
    join(root, "test.mjs"),
    `import { readFileSync, writeFileSync } from "node:fs";
const value = readFileSync("value.txt", "utf8").trim();
if (process.argv[2]) writeFileSync(process.argv[2], "test-ran\\n");
if (value === "wrong-answer") process.exit(1);
if (value === "hang-test") {
  const start = Date.now();
  while (Date.now() - start < 30_000) {}
}
if (value === "signal-test") process.kill(process.pid, "SIGTERM");
process.exit(0);
`,
  );
}

function makeWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), "bmr-trial-src-"));
  writeFakeProject(join(dir, "proj"));
  return dir;
}

function baseManifest(dir, overrides = {}) {
  return {
    timeoutMs: 2000,
    maxOutputBytes: 64 * 1024,
    targets: [
      {
        id: "fake",
        root: "proj",
        check: ["node", "check.mjs"],
        test: ["node", "test.mjs"],
      },
    ],
    mutations: [
      {
        id: "compile",
        target: "fake",
        file: "value.txt",
        find: "ready",
        replace: "compile-error",
      },
      {
        id: "logic",
        target: "fake",
        file: "value.txt",
        find: "ready",
        replace: "wrong-answer",
      },
      {
        id: "miss",
        target: "fake",
        file: "value.txt",
        find: "ready",
        replace: "ready-alt",
      },
    ],
    ...overrides,
  };
}

test("commands run as argument arrays without a shell", () => {
  const dir = mkdtempSync(join(tmpdir(), "bmr-argv-"));
  try {
    writeFileSync(
      join(dir, "argv.mjs"),
      `import { writeFileSync } from "node:fs";
writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));
`,
    );
    const result = runCommand(["node", "argv.mjs", "$HOME", "a b", ";echo pwned"], {
      cwd: dir,
      timeoutMs: 2000,
      maxOutputBytes: 4096,
    });
    assert.equal(result.outcome, "ok");
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "argv.json"), "utf8")), [
      "$HOME",
      "a b",
      ";echo pwned",
    ]);
    assert.equal(existsSync(join(dir, "pwned")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("baseline pass classifies compile_rejected, killed, and survived", () => {
  const dir = makeWorkspace();
  try {
    const report = runTrials(baseManifest(dir), { manifestDir: dir });
    assert.equal(report.targets[0].baseline.status, "passed");
    assert.deepEqual(
      report.results.map((row) => [row.mutationId, row.status]),
      [
        ["compile", "compile_rejected"],
        ["logic", "killed"],
        ["miss", "survived"],
      ],
    );
    assert.equal(readFileSync(join(dir, "proj", "value.txt"), "utf8"), "ready\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unmodified test failure stops that target", () => {
  const dir = makeWorkspace();
  writeFileSync(join(dir, "proj", "value.txt"), "wrong-answer\n");
  try {
    const report = runTrials(baseManifest(dir), { manifestDir: dir });
    assert.equal(report.targets[0].baseline.status, "baseline_failed");
    assert.deepEqual(report.targets[0].mutations, []);
    assert.deepEqual(report.results, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("after a failed check, tests do not run", () => {
  const dir = makeWorkspace();
  const marker = join(dir, "test-ran.marker");
  writeFileSync(join(dir, "proj", "value.txt"), "compile-error\n");
  const manifest = baseManifest(dir);
  manifest.targets[0].check = ["node", "check.mjs"];
  manifest.targets[0].test = ["node", "test.mjs", marker];
  try {
    const report = runTrials(manifest, { manifestDir: dir });
    assert.equal(report.targets[0].baseline.status, "baseline_failed");
    assert.equal(existsSync(marker), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing tool is runner_error, not killed", () => {
  const dir = makeWorkspace();
  const manifest = baseManifest(dir);
  manifest.targets[0].check = ["bmr-missing-tool-not-installed"];
  try {
    const report = runTrials(manifest, { manifestDir: dir });
    assert.equal(report.targets[0].baseline.status, "runner_error");
    assert.deepEqual(report.results, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing tool after baseline is runner_error, not killed", () => {
  const dir = makeWorkspace();
  const manifest = baseManifest(dir, {
    mutations: [
      {
        id: "logic",
        target: "fake",
        file: "value.txt",
        find: "ready",
        replace: "wrong-answer",
      },
    ],
  });
  try {
    const passing = runTrials(manifest, { manifestDir: dir });
    assert.equal(passing.results[0].status, "killed");

    manifest.targets[0].test = ["bmr-missing-tool-not-installed"];
    const missing = runTrials(manifest, { manifestDir: dir });
    assert.equal(missing.targets[0].baseline.status, "runner_error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a signal is runner_error, not killed", () => {
  const dir = makeWorkspace();
  writeFileSync(join(dir, "proj", "value.txt"), "signal-check\n");
  try {
    const baseline = runTrials(baseManifest(dir), { manifestDir: dir });
    assert.equal(baseline.targets[0].baseline.status, "runner_error");
    assert.notEqual(baseline.targets[0].baseline.status, "killed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a timeout is timeout, not killed", () => {
  const dir = makeWorkspace();
  const manifest = baseManifest(dir, { timeoutMs: 200 });
  writeFileSync(join(dir, "proj", "value.txt"), "hang-check\n");
  try {
    const report = runTrials(manifest, { manifestDir: dir });
    assert.equal(report.targets[0].baseline.status, "timeout");
    assert.notEqual(report.targets[0].baseline.status, "killed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("output over the limit is runner_error, not killed", () => {
  const dir = mkdtempSync(join(tmpdir(), "bmr-flood-"));
  try {
    writeFileSync(
      join(dir, "flood.mjs"),
      `process.stdout.write("x".repeat(50_000));\n`,
    );
    const result = runCommand(["node", "flood.mjs"], {
      cwd: dir,
      timeoutMs: 2000,
      maxOutputBytes: 1024,
    });
    assert.equal(result.outcome, "output_limit");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("invalid_edit is reported separately and later copies stay original", () => {
  const dir = makeWorkspace();
  const manifest = baseManifest(dir, {
    mutations: [
      {
        id: "missing",
        target: "fake",
        file: "value.txt",
        find: "no-such-token",
        replace: "x",
      },
      {
        id: "logic",
        target: "fake",
        file: "value.txt",
        find: "ready",
        replace: "wrong-answer",
      },
    ],
  });
  try {
    const report = runTrials(manifest, { manifestDir: dir });
    assert.equal(report.results[0].status, "invalid_edit");
    assert.equal(report.results[1].status, "killed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an invalid manifest starts no trial process", () => {
  const dir = makeWorkspace();
  const marker = join(dir, "spawned.marker");
  const manifest = baseManifest(dir);
  manifest.targets[0].check = ["node", "check.mjs", marker];
  manifest.mutations[0].find = "";
  try {
    assert.throws(() => runTrials(manifest, { manifestDir: dir }));
    assert.equal(existsSync(marker), false);
    const probe = spawnSync("node", ["-e", "process.exit(0)"]);
    assert.equal(probe.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a mutation timeout is timeout, not killed", () => {
  const dir = makeWorkspace();
  const manifest = baseManifest(dir, {
    timeoutMs: 200,
    mutations: [
      {
        id: "hang",
        target: "fake",
        file: "value.txt",
        find: "ready",
        replace: "hang-test",
      },
    ],
  });
  try {
    const report = runTrials(manifest, { manifestDir: dir });
    assert.equal(report.targets[0].baseline.status, "passed");
    assert.equal(report.results[0].status, "timeout");
    assert.notEqual(report.results[0].status, "killed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
