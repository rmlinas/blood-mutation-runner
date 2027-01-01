import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { ManifestError, validateManifest } from "../src/manifest.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const demoPath = join(here, "..", "examples", "demo.json");

function validManifest(overrides = {}) {
  return {
    targets: [
      {
        id: "clamp",
        root: "proj",
        check: ["node", "check.mjs"],
        test: ["node", "test.mjs"],
      },
    ],
    mutations: [
      {
        id: "one",
        target: "clamp",
        file: "src/lib.rs",
        find: "value < min",
        replace: "value > min",
      },
    ],
    ...overrides,
  };
}

test("demo.json is a valid manifest", () => {
  const parsed = JSON.parse(readFileSync(demoPath, "utf8"));
  const manifest = validateManifest(parsed);
  assert.equal(manifest.targets[0].id, "demo-node");
  assert.equal(manifest.targets[0].root, "demo-node");
  assert.equal(manifest.mutations.length, 3);
  assert.deepEqual(manifest.targets[0].check, ["node", "check.mjs"]);
});

test("accepts an empty replace string", () => {
  const manifest = validateManifest(
    validManifest({
      mutations: [
        {
          id: "drop-line",
          target: "clamp",
          file: "src/lib.rs",
          find: "unused();\n",
          replace: "",
        },
      ],
    }),
  );
  assert.equal(manifest.mutations[0].replace, "");
});

test("rejects duplicate target IDs", () => {
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          targets: [
            { id: "clamp", root: "a", check: ["node", "c.mjs"], test: ["node", "t.mjs"] },
            { id: "clamp", root: "b", check: ["node", "c.mjs"], test: ["node", "t.mjs"] },
          ],
        }),
      ),
    (error) => error instanceof ManifestError && /duplicate target id/.test(error.message),
  );
});

test("rejects duplicate mutation IDs", () => {
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          mutations: [
            { id: "one", target: "clamp", file: "a.rs", find: "a", replace: "b" },
            { id: "one", target: "clamp", file: "b.rs", find: "c", replace: "d" },
          ],
        }),
      ),
    (error) => error instanceof ManifestError && /duplicate mutation id/.test(error.message),
  );
});

test("rejects an unknown target", () => {
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          mutations: [{ id: "one", target: "missing", file: "a.rs", find: "a", replace: "b" }],
        }),
      ),
    (error) => error instanceof ManifestError && /unknown target/.test(error.message),
  );
});

test("rejects an empty find string", () => {
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          mutations: [{ id: "one", target: "clamp", file: "a.rs", find: "", replace: "b" }],
        }),
      ),
    (error) => error instanceof ManifestError && /find must not be empty/.test(error.message),
  );
});

test("rejects identical find and replace", () => {
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          mutations: [{ id: "one", target: "clamp", file: "a.rs", find: "same", replace: "same" }],
        }),
      ),
    (error) => error instanceof ManifestError && /find and replace must differ/.test(error.message),
  );
});

test("rejects absolute paths", () => {
  assert.throws(
    () => validateManifest(validManifest({ targets: [{ id: "clamp", root: "/tmp/proj", check: ["node", "c.mjs"], test: ["node", "t.mjs"] }] })),
    (error) => error instanceof ManifestError && /relative path/.test(error.message),
  );
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          mutations: [{ id: "one", target: "clamp", file: "/etc/passwd", find: "a", replace: "b" }],
        }),
      ),
    (error) => error instanceof ManifestError && /relative path/.test(error.message),
  );
});

test("rejects paths that escape the root", () => {
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          targets: [{ id: "clamp", root: "../outside", check: ["node", "c.mjs"], test: ["node", "t.mjs"] }],
        }),
      ),
    (error) => error instanceof ManifestError && /stay inside the root/.test(error.message),
  );
  assert.throws(
    () =>
      validateManifest(
        validManifest({
          mutations: [{ id: "one", target: "clamp", file: "src/../../secret", find: "a", replace: "b" }],
        }),
      ),
    (error) => error instanceof ManifestError && /stay inside the root/.test(error.message),
  );
});

test("an invalid manifest starts no process", () => {
  const marker = join(here, "should-not-run.marker");
  const invalid = validManifest({
    targets: [
      {
        id: "clamp",
        root: "proj",
        check: ["node", "-e", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran")`],
        test: ["node", "test.mjs"],
      },
    ],
    mutations: [{ id: "one", target: "clamp", file: "a.rs", find: "", replace: "b" }],
  });
  assert.throws(() => validateManifest(invalid), ManifestError);
  const probe = spawnSync("node", ["-e", "process.exit(0)"], { encoding: "utf8" });
  assert.equal(probe.status, 0);
  assert.equal(spawnSync("test", ["-f", marker]).status, 1);
});
