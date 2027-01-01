import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { assertRelativePath } from "./manifest.mjs";

const SKIP_NAMES = new Set([
  ".git",
  "target",
  ".env",
  "node_modules",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
]);

export const WORKSPACE_PREFIX = "bmr-trial-";

function shouldSkip(name) {
  return SKIP_NAMES.has(name);
}

function isInside(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(".."));
}

function copyTree(source, destination) {
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) return;
  if (stat.isFile()) {
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
    return;
  }
  if (!stat.isDirectory()) return;

  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source)) {
    if (shouldSkip(entry)) continue;
    const from = join(source, entry);
    const childStat = lstatSync(from);
    if (childStat.isSymbolicLink()) continue;
    copyTree(from, join(destination, entry));
  }
}

export function createIsolatedCopy(sourceRoot) {
  const resolved = resolve(sourceRoot);
  if (!existsSync(resolved) || !lstatSync(resolved).isDirectory()) {
    throw new Error("target root is not a directory");
  }
  const copyRoot = mkdtempSync(join(tmpdir(), WORKSPACE_PREFIX));
  try {
    copyTree(resolved, copyRoot);
    return copyRoot;
  } catch (error) {
    rmSync(copyRoot, { recursive: true, force: true });
    throw error;
  }
}

export function removeIsolatedCopy(copyRoot) {
  if (!copyRoot) return;
  const resolved = resolve(copyRoot);
  const base = resolve(tmpdir());
  if (!isInside(base, resolved)) return;
  const name = resolved.slice(resolved.lastIndexOf(sep) + 1);
  if (!name.startsWith(WORKSPACE_PREFIX)) return;
  if (dirname(resolved) !== base) return;
  rmSync(resolved, { recursive: true, force: true });
}

export function withIsolatedCopy(sourceRoot, fn) {
  const copyRoot = createIsolatedCopy(sourceRoot);
  try {
    return fn(copyRoot);
  } finally {
    removeIsolatedCopy(copyRoot);
  }
}

export async function withIsolatedCopyAsync(sourceRoot, fn) {
  const copyRoot = createIsolatedCopy(sourceRoot);
  try {
    return await fn(copyRoot);
  } finally {
    removeIsolatedCopy(copyRoot);
  }
}

/**
 * Apply one exact literal replacement. `$` sequences are copied as written.
 * Returns { ok: true } or { ok: false, status: "invalid_edit" }.
 */
export function applyLiteralEdit(copyRoot, file, find, replace) {
  assertRelativePath(file, "file");
  const target = resolve(copyRoot, file);
  if (!isInside(resolve(copyRoot), target)) {
    return { ok: false, status: "invalid_edit" };
  }
  if (!existsSync(target) || !lstatSync(target).isFile()) {
    return { ok: false, status: "invalid_edit" };
  }
  const original = readFileSync(target, "utf8");
  const first = original.indexOf(find);
  if (first === -1) {
    return { ok: false, status: "invalid_edit" };
  }
  const second = original.indexOf(find, first + 1);
  if (second !== -1) {
    return { ok: false, status: "invalid_edit" };
  }
  const next = original.slice(0, first) + replace + original.slice(first + find.length);
  writeFileSync(target, next);
  return { ok: true };
}
