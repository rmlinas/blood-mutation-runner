import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, "..");

function listTar(tgz) {
  const result = spawnSync("tar", ["-tzf", tgz], { encoding: "utf8", shell: false });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split("\n").filter(Boolean);
}

test("packed archive contains the CLI, both demos, and license files", () => {
  const packDir = mkdtempSync(join(tmpdir(), "bmr-pack-"));
  try {
    const packed = spawnSync("npm", ["pack", "--pack-destination", packDir], {
      cwd: pkgRoot,
      encoding: "utf8",
      shell: false,
    });
    assert.equal(packed.status, 0, packed.stderr);
    const tgzName = readdirSync(packDir).find((name) => name.endsWith(".tgz"));
    assert.ok(tgzName);
    const files = listTar(join(packDir, tgzName));
    for (const needed of [
      "package/bin/run.mjs",
      "package/examples/paired.json",
      "package/examples/demo.json",
      "package/examples/demo-node/value.txt",
      "package/examples/demo-node/check.mjs",
      "package/examples/demo-node/test.mjs",
      "package/examples/blood/clamp.blood",
      "package/examples/blood/clamp_tests.blood",
      "package/examples/blood/package.blood",
      "package/examples/rust/Cargo.toml",
      "package/examples/rust/src/lib.rs",
      "package/LICENSE",
      "package/README.md",
    ]) {
      assert.equal(files.includes(needed), true, needed);
    }
    assert.equal(files.some((name) => name.includes("node_modules")), false);
    assert.equal(files.some((name) => name.endsWith(".tgz")), false);
    assert.equal(files.some((name) => name.includes("/target/")), false);
    assert.equal(files.some((name) => name.includes("docs/oss-tooling")), false);
  } finally {
    rmSync(packDir, { recursive: true, force: true });
  }
});

test("packed CLI runs from a clean directory", () => {
  const packDir = mkdtempSync(join(tmpdir(), "bmr-pack-"));
  const installDir = mkdtempSync(join(tmpdir(), "bmr-install-"));
  try {
    const packed = spawnSync("npm", ["pack", "--pack-destination", packDir], {
      cwd: pkgRoot,
      encoding: "utf8",
      shell: false,
    });
    assert.equal(packed.status, 0, packed.stderr);
    const tgzName = readdirSync(packDir).find((name) => name.endsWith(".tgz"));
    const tgz = join(packDir, tgzName);
    const installed = spawnSync("npm", ["install", tgz], {
      cwd: installDir,
      encoding: "utf8",
      shell: false,
    });
    assert.equal(installed.status, 0, installed.stderr);

    const fakeRoot = join(installDir, "fake");
    mkdirSync(join(fakeRoot, "proj"), { recursive: true });
    writeFileSync(join(fakeRoot, "proj", "value.txt"), "ready\n");
    writeFileSync(
      join(fakeRoot, "proj", "check.mjs"),
      `import { readFileSync } from "node:fs";
const value = readFileSync("value.txt", "utf8").trim();
if (value === "compile-error") process.exit(1);
process.exit(0);
`,
    );
    writeFileSync(
      join(fakeRoot, "proj", "test.mjs"),
      `import { readFileSync } from "node:fs";
const value = readFileSync("value.txt", "utf8").trim();
if (value === "wrong-answer") process.exit(1);
process.exit(0);
`,
    );
    writeFileSync(
      join(fakeRoot, "manifest.json"),
      `${JSON.stringify(
        {
          targets: [
            {
              id: "fake",
              root: "proj",
              check: ["node", "check.mjs"],
              test: ["node", "test.mjs"],
            },
          ],
          mutations: [
            { id: "compile", target: "fake", file: "value.txt", find: "ready", replace: "compile-error" },
            { id: "logic", target: "fake", file: "value.txt", find: "ready", replace: "wrong-answer" },
            { id: "miss", target: "fake", file: "value.txt", find: "ready", replace: "ready-alt" },
          ],
        },
        null,
        2,
      )}\n`,
    );

    const cli = join(installDir, "node_modules", ".bin", "blood-mutation-runner");
    assert.equal(existsSync(cli), true);
    const ran = spawnSync(cli, [join(fakeRoot, "manifest.json")], {
      cwd: installDir,
      encoding: "utf8",
      shell: false,
    });
    assert.equal(ran.status, 1, ran.stderr);
    const report = JSON.parse(ran.stdout);
    assert.equal(report.score, 0.5);
    assert.equal(
      readFileSync(join(installDir, "node_modules", "blood-mutation-runner", "examples", "paired.json"), "utf8").includes(
        "rust-clamp",
      ),
      true,
    );
    cpSync(
      join(installDir, "node_modules", "blood-mutation-runner", "examples"),
      join(installDir, "examples"),
      { recursive: true },
    );
    assert.equal(existsSync(join(installDir, "examples", "blood", "clamp.blood")), true);
    assert.equal(existsSync(join(installDir, "examples", "rust", "src", "lib.rs")), true);
  } finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
  }
});
