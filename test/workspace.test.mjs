import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import {
  WORKSPACE_PREFIX,
  applyLiteralEdit,
  createIsolatedCopy,
  removeIsolatedCopy,
  withIsolatedCopy,
} from "../src/workspace.mjs";

function makeProject() {
  const root = mkdtempSync(join(tmpdir(), "bmr-src-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, "target"));
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "src", "lib.rs"), "fn clamp() { let mark = \"alpha\"; }\n");
  writeFileSync(join(root, "keep.txt"), "original-keep\n");
  writeFileSync(join(root, ".env"), "SECRET=do-not-copy\n");
  writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(root, "target", "artifact"), "built\n");
  writeFileSync(join(root, "node_modules", "dep.js"), "module.exports = 1;\n");
  symlinkSync(join(root, "keep.txt"), join(root, "link.txt"));
  return root;
}

function leftoverCopies() {
  return readdirSync(tmpdir()).filter((name) => name.startsWith(WORKSPACE_PREFIX));
}

test("each trial copies original files and skips git, target, env, deps, and symlinks", () => {
  const source = makeProject();
  try {
    const copy = createIsolatedCopy(source);
    try {
      assert.equal(readFileSync(join(copy, "keep.txt"), "utf8"), "original-keep\n");
      assert.equal(readFileSync(join(copy, "src", "lib.rs"), "utf8").includes("alpha"), true);
      assert.equal(existsSync(join(copy, ".git")), false);
      assert.equal(existsSync(join(copy, "target")), false);
      assert.equal(existsSync(join(copy, ".env")), false);
      assert.equal(existsSync(join(copy, "node_modules")), false);
      assert.equal(existsSync(join(copy, "link.txt")), false);
    } finally {
      removeIsolatedCopy(copy);
    }
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("literal replace does not interpret dollar sequences", () => {
  const source = makeProject();
  try {
    withIsolatedCopy(source, (copy) => {
      const result = applyLiteralEdit(copy, "keep.txt", "original-keep", "price $& $1 $$");
      assert.equal(result.ok, true);
      assert.equal(readFileSync(join(copy, "keep.txt"), "utf8"), "price $& $1 $$\n");
    });
    assert.equal(readFileSync(join(source, "keep.txt"), "utf8"), "original-keep\n");
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("zero matches are invalid_edit", () => {
  const source = makeProject();
  try {
    withIsolatedCopy(source, (copy) => {
      const result = applyLiteralEdit(copy, "keep.txt", "missing-token", "x");
      assert.deepEqual(result, { ok: false, status: "invalid_edit" });
      assert.equal(readFileSync(join(copy, "keep.txt"), "utf8"), "original-keep\n");
    });
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("two matches are invalid_edit", () => {
  const source = makeProject();
  writeFileSync(join(source, "dup.txt"), "aa aa\n");
  try {
    withIsolatedCopy(source, (copy) => {
      const result = applyLiteralEdit(copy, "dup.txt", "aa", "bb");
      assert.deepEqual(result, { ok: false, status: "invalid_edit" });
      assert.equal(readFileSync(join(copy, "dup.txt"), "utf8"), "aa aa\n");
    });
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("overlapping matches are ambiguous and leave the copied file unchanged", () => {
  const source = makeProject();
  writeFileSync(join(source, "overlap.txt"), "aaa");
  try {
    withIsolatedCopy(source, (copy) => {
      assert.deepEqual(applyLiteralEdit(copy, "overlap.txt", "aa", "bb"), {
        ok: false, status: "invalid_edit",
      });
      assert.equal(readFileSync(join(copy, "overlap.txt"), "utf8"), "aaa");
    });
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("the second copy does not contain the first edit", () => {
  const source = makeProject();
  try {
    withIsolatedCopy(source, (copy) => {
      applyLiteralEdit(copy, "keep.txt", "original-keep", "first-edit");
      assert.equal(readFileSync(join(copy, "keep.txt"), "utf8"), "first-edit\n");
    });
    withIsolatedCopy(source, (copy) => {
      assert.equal(readFileSync(join(copy, "keep.txt"), "utf8"), "original-keep\n");
    });
    assert.equal(readFileSync(join(source, "keep.txt"), "utf8"), "original-keep\n");
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("an error mid-trial leaves no temporary directory", () => {
  const source = makeProject();
  const before = new Set(leftoverCopies());
  try {
    assert.throws(() => {
      withIsolatedCopy(source, () => {
        throw new Error("boom");
      });
    }, /boom/);
    const after = leftoverCopies().filter((name) => !before.has(name));
    assert.deepEqual(after, []);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("original directory contents stay unchanged", () => {
  const source = makeProject();
  const beforeKeep = readFileSync(join(source, "keep.txt"), "utf8");
  const beforeLib = readFileSync(join(source, "src", "lib.rs"), "utf8");
  const beforeEnv = readFileSync(join(source, ".env"), "utf8");
  try {
    withIsolatedCopy(source, (copy) => {
      applyLiteralEdit(copy, "src/lib.rs", "alpha", "beta");
      writeFileSync(join(copy, "keep.txt"), "mutated\n");
    });
    assert.equal(readFileSync(join(source, "keep.txt"), "utf8"), beforeKeep);
    assert.equal(readFileSync(join(source, "src", "lib.rs"), "utf8"), beforeLib);
    assert.equal(readFileSync(join(source, ".env"), "utf8"), beforeEnv);
    assert.equal(existsSync(join(source, "link.txt")), true);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});
