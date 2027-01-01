import { spawnSync } from "node:child_process";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 1_048_576;

/**
 * Run one command from an argument array. Never uses a shell.
 * Returns a classification without stdout or stderr.
 */
export function runCommand(argv, options = {}) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new TypeError("command must be a non-empty argument array");
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const started = Date.now();
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: options.cwd,
    env: options.env ?? process.env,
    shell: false,
    timeout: timeoutMs,
    maxBuffer: maxOutputBytes,
    encoding: "buffer",
    windowsHide: true,
  });
  const durationMs = Date.now() - started;

  if (result.error) {
    const code = result.error.code;
    if (code === "ETIMEDOUT") {
      return { outcome: "timeout", status: result.status, signal: result.signal, durationMs };
    }
    if (code === "ENOENT") {
      return { outcome: "missing", status: result.status, signal: result.signal, durationMs };
    }
    if (code === "ENOBUFS") {
      return { outcome: "output_limit", status: result.status, signal: result.signal, durationMs };
    }
    return { outcome: "spawn_failed", status: result.status, signal: result.signal, durationMs };
  }

  if (result.signal) {
    return { outcome: "signal", status: result.status, signal: result.signal, durationMs };
  }

  if (result.status === 0) {
    return { outcome: "ok", status: 0, signal: null, durationMs };
  }

  return { outcome: "exit", status: result.status, signal: null, durationMs };
}

export function isInfrastructureFailure(outcome) {
  return (
    outcome === "timeout" ||
    outcome === "missing" ||
    outcome === "output_limit" ||
    outcome === "spawn_failed" ||
    outcome === "signal"
  );
}

export function infrastructureStatus(outcome) {
  if (outcome === "timeout") return "timeout";
  return "runner_error";
}
