import { isAbsolute, normalize, posix, sep } from "node:path";

export class ManifestError extends Error {
  constructor(message) {
    super(message);
    this.name = "ManifestError";
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_OUTPUT_BYTES = 1_048_576;

function fail(message) {
  throw new ManifestError(message);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireNonEmptyString(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    fail(`${label} must be a non-empty string`);
  }
  return value;
}

function looksAbsolute(value) {
  if (isAbsolute(value)) return true;
  if (value.startsWith("/") || value.startsWith("\\")) return true;
  if (/^[a-zA-Z]:[\\/]/.test(value)) return true;
  return false;
}

function escapesRoot(value) {
  const unix = value.replaceAll("\\", "/");
  const normalized = posix.normalize(unix);
  if (normalized === ".." || normalized.startsWith("../")) return true;
  if (posix.isAbsolute(normalized)) return true;
  const parts = unix.split("/");
  let depth = 0;
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      depth -= 1;
      if (depth < 0) return true;
      continue;
    }
    depth += 1;
  }
  return false;
}

export function assertRelativePath(value, label) {
  const pathValue = requireNonEmptyString(value, label);
  if (pathValue.includes("\0")) {
    fail(`${label} must not contain NUL`);
  }
  if (looksAbsolute(pathValue)) {
    fail(`${label} must be a relative path`);
  }
  if (escapesRoot(pathValue)) {
    fail(`${label} must stay inside the root`);
  }
  const cleaned = normalize(pathValue);
  if (cleaned === ".." || cleaned.startsWith(`..${sep}`)) {
    fail(`${label} must stay inside the root`);
  }
  return pathValue;
}

function requireArgv(value, label) {
  if (!Array.isArray(value) || value.length === 0) {
    fail(`${label} must be a non-empty argument array`);
  }
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] !== "string" || value[i].length === 0) {
      fail(`${label}[${i}] must be a non-empty string`);
    }
  }
  return [...value];
}

function optionalPositiveInt(value, label, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0) {
    fail(`${label} must be a positive integer`);
  }
  return value;
}

/**
 * Validate a mutation-run manifest.
 * Throws ManifestError and never starts a process.
 */
export function validateManifest(input) {
  if (!isPlainObject(input)) {
    fail("manifest must be an object");
  }

  if (!Array.isArray(input.targets) || input.targets.length === 0) {
    fail("targets must be a non-empty array");
  }
  if (!Array.isArray(input.mutations) || input.mutations.length === 0) {
    fail("mutations must be a non-empty array");
  }

  const timeoutMs = optionalPositiveInt(input.timeoutMs, "timeoutMs", DEFAULT_TIMEOUT_MS);
  const maxOutputBytes = optionalPositiveInt(
    input.maxOutputBytes,
    "maxOutputBytes",
    DEFAULT_MAX_OUTPUT_BYTES,
  );

  const targetIds = new Set();
  const targets = input.targets.map((target, index) => {
    if (!isPlainObject(target)) fail(`targets[${index}] must be an object`);
    const id = requireNonEmptyString(target.id, `targets[${index}].id`);
    if (targetIds.has(id)) fail(`duplicate target id: ${id}`);
    targetIds.add(id);
    return {
      id,
      root: assertRelativePath(target.root, `targets[${index}].root`),
      check: requireArgv(target.check, `targets[${index}].check`),
      test: requireArgv(target.test, `targets[${index}].test`),
    };
  });

  const mutationIds = new Set();
  const mutations = input.mutations.map((mutation, index) => {
    if (!isPlainObject(mutation)) fail(`mutations[${index}] must be an object`);
    const id = requireNonEmptyString(mutation.id, `mutations[${index}].id`);
    if (mutationIds.has(id)) fail(`duplicate mutation id: ${id}`);
    mutationIds.add(id);
    const target = requireNonEmptyString(mutation.target, `mutations[${index}].target`);
    if (!targetIds.has(target)) fail(`unknown target: ${target}`);
    const file = assertRelativePath(mutation.file, `mutations[${index}].file`);
    if (typeof mutation.find !== "string") fail(`mutations[${index}].find must be a string`);
    if (mutation.find.length === 0) fail(`mutations[${index}].find must not be empty`);
    if (typeof mutation.replace !== "string") {
      fail(`mutations[${index}].replace must be a string`);
    }
    if (mutation.find === mutation.replace) {
      fail(`mutations[${index}] find and replace must differ`);
    }
    return {
      id,
      target,
      file,
      find: mutation.find,
      replace: mutation.replace,
    };
  });

  return { timeoutMs, maxOutputBytes, targets, mutations };
}
