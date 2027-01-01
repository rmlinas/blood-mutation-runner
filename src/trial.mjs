import { existsSync, lstatSync } from "node:fs";
import { resolve } from "node:path";
import { validateManifest } from "./manifest.mjs";
import { infrastructureStatus, isInfrastructureFailure, runCommand } from "./process.mjs";
import { applyLiteralEdit, withIsolatedCopy } from "./workspace.mjs";

function resolveTargetRoot(manifestDir, root) {
  return resolve(manifestDir, root);
}

function runPhase(argv, copyRoot, limits) {
  return runCommand(argv, {
    cwd: copyRoot,
    timeoutMs: limits.timeoutMs,
    maxOutputBytes: limits.maxOutputBytes,
  });
}

function runBaseline(target, sourceRoot, limits) {
  const started = Date.now();
  if (!existsSync(sourceRoot) || !lstatSync(sourceRoot).isDirectory()) {
    return {
      status: "runner_error",
      durationMs: Date.now() - started,
      checkRan: false,
      testRan: false,
    };
  }

  return withIsolatedCopy(sourceRoot, (copyRoot) => {
    const check = runPhase(target.check, copyRoot, limits);
    if (isInfrastructureFailure(check.outcome)) {
      return {
        status: infrastructureStatus(check.outcome),
        durationMs: Date.now() - started,
        checkRan: true,
        testRan: false,
      };
    }
    if (check.outcome !== "ok") {
      return {
        status: "baseline_failed",
        durationMs: Date.now() - started,
        checkRan: true,
        testRan: false,
      };
    }

    const testRun = runPhase(target.test, copyRoot, limits);
    if (isInfrastructureFailure(testRun.outcome)) {
      return {
        status: infrastructureStatus(testRun.outcome),
        durationMs: Date.now() - started,
        checkRan: true,
        testRan: true,
      };
    }
    if (testRun.outcome !== "ok") {
      return {
        status: "baseline_failed",
        durationMs: Date.now() - started,
        checkRan: true,
        testRan: true,
      };
    }
    return {
      status: "passed",
      durationMs: Date.now() - started,
      checkRan: true,
      testRan: true,
    };
  });
}

function runMutation(target, mutation, sourceRoot, limits) {
  const started = Date.now();
  return withIsolatedCopy(sourceRoot, (copyRoot) => {
    const edit = applyLiteralEdit(copyRoot, mutation.file, mutation.find, mutation.replace);
    if (!edit.ok) {
      return {
        target: target.id,
        mutationId: mutation.id,
        status: "invalid_edit",
        durationMs: Date.now() - started,
      };
    }

    const check = runPhase(target.check, copyRoot, limits);
    if (isInfrastructureFailure(check.outcome)) {
      return {
        target: target.id,
        mutationId: mutation.id,
        status: infrastructureStatus(check.outcome),
        durationMs: Date.now() - started,
      };
    }
    if (check.outcome !== "ok") {
      return {
        target: target.id,
        mutationId: mutation.id,
        status: "compile_rejected",
        durationMs: Date.now() - started,
      };
    }

    const testRun = runPhase(target.test, copyRoot, limits);
    if (isInfrastructureFailure(testRun.outcome)) {
      return {
        target: target.id,
        mutationId: mutation.id,
        status: infrastructureStatus(testRun.outcome),
        durationMs: Date.now() - started,
      };
    }
    if (testRun.outcome !== "ok") {
      return {
        target: target.id,
        mutationId: mutation.id,
        status: "killed",
        durationMs: Date.now() - started,
      };
    }
    return {
      target: target.id,
      mutationId: mutation.id,
      status: "survived",
      durationMs: Date.now() - started,
    };
  });
}

/**
 * Run baseline and mutation trials for a validated manifest.
 * An invalid manifest throws before any process starts.
 */
export function runTrials(rawManifest, options = {}) {
  const manifest = validateManifest(rawManifest);
  const manifestDir = resolve(options.manifestDir ?? process.cwd());
  const limits = {
    timeoutMs: options.timeoutMs ?? manifest.timeoutMs,
    maxOutputBytes: options.maxOutputBytes ?? manifest.maxOutputBytes,
  };

  const targets = [];
  const results = [];

  for (const target of manifest.targets) {
    const sourceRoot = resolveTargetRoot(manifestDir, target.root);
    const mutations = manifest.mutations.filter((mutation) => mutation.target === target.id);
    const baseline = runBaseline(target, sourceRoot, limits);
    const targetRecord = {
      id: target.id,
      baseline: {
        status: baseline.status,
        durationMs: baseline.durationMs,
      },
      mutations: [],
    };

    if (baseline.status !== "passed") {
      targets.push(targetRecord);
      continue;
    }

    for (const mutation of mutations) {
      const result = runMutation(target, mutation, sourceRoot, limits);
      targetRecord.mutations.push(result);
      results.push(result);
    }
    targets.push(targetRecord);
  }

  return { manifest, targets, results };
}
