# blood-mutation-runner

Measure whether tests catch a specific edit. Each trial copies a trusted local project, applies one literal mutation, then classifies the result as a compile rejection, a killed mutant, a surviving mutant, or a runner failure.

This tool does not compare two programs' output. It measures test strength against named edits.

## Screenshot

![Blood Mutation Runner demo report with killed, survived and rejected mutations](docs/screenshots/blood-mutation-runner.png)

Captured from the included demo.

## Requirements

- Node.js 22 or newer
- Trusted local projects only. The runner launches the `check` and `test` commands from the manifest. It does not sandbox those commands.
- A compiler on `PATH` for the targets you actually run. Missing tools are reported as `runner_error`, not as killed mutants.

## Limits

- One mutation ID names one edit in one target.
- Paths in the manifest are relative to the manifest file and the target root. Absolute paths and paths that escape the root are rejected.
- `find` must match exactly once. Zero or two matches become `invalid_edit`. Replacement text is literal; `$` sequences are not expanded.
- Each trial uses a fresh temporary copy. The copy skips `.git`, `target`, `.env`, dependency directories, and symlinks. Only that copy is removed afterwards.
- Commands run as argument arrays without a shell. Time and output limits apply to every `check` and `test` process.
- Default limits: `timeoutMs` 30000 and `maxOutputBytes` 1048576, unless the manifest overrides them.
- Baseline `check` and `test` run on an unmodified copy first. Mutations run only after that baseline passes. A failed baseline `check` does not start tests.
- The JSON report contains target IDs, mutation IDs, statuses, and durations. It does not include source code or raw process logs.

## Manifest

```json
{
  "timeoutMs": 120000,
  "targets": [
    {
      "id": "rust-clamp",
      "root": "rust",
      "check": ["cargo", "test", "--offline", "--no-run"],
      "test": ["cargo", "test", "--offline"]
    }
  ],
  "mutations": [
    {
      "id": "rust-caught-logic",
      "target": "rust-clamp",
      "file": "src/lib.rs",
      "find": "    if value < min {",
      "replace": "    if value > min {"
    }
  ]
}
```

The paired Blood target uses `blood check` and `blood test --engine vm` so it does not require Clang for the test runner. For native-specific projects, supply the appropriate native test command and toolchain. Rust targets use `cargo test --offline --no-run` and `cargo test --offline`.

## CLI

```sh
blood-mutation-runner MANIFEST
```

From a source checkout:

```sh
node bin/run.mjs examples/paired.json
```

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Every completed mutation was killed or compile-rejected, and no trial was unfinished |
| 1 | At least one mutation survived |
| 2 | The manifest was invalid, or a trial was unfinished (`baseline_failed`, `timeout`, `runner_error`, `invalid_edit`) |

## Report format

Standard output is one JSON object:

- `results`: array of `{ target, mutationId, status, durationMs }`
- `targets`: baseline status and duration for each target, plus the same mutation rows
- `score`: `killed / (killed + survived)`, or `null` when that denominator is empty
- `testStrengthMeasured`: `true` only when at least one mutation was killed or survived
- `note`: present when test strength was not measured, including the case where every mutation was compile-rejected

Statuses: `compile_rejected`, `killed`, `survived`, `timeout`, `runner_error`, `invalid_edit`. Baseline failure is reported on the target as `baseline_failed`.

## Demos

`examples/demo.json` is a Node-only manifest. It mutates `examples/demo-node` and expects one `compile_rejected`, one `killed`, and one `survived` result, so the command exits `1`.

```sh
node bin/run.mjs examples/demo.json
```

`examples/paired.json` runs two fictional integer clamp projects:

- `examples/blood`: Blood `check` and `test --engine vm`
- `examples/rust`: Cargo test commands

Each target has three mutations: a compile error, a logic change the tests catch, and a logic change the tests miss (`min == max` is outside the demo tests).

## Tested compiler versions

These versions were used for release verification:

| Tool | Version | Result |
| --- | --- | --- |
| Node.js | 22.24.0, 24.24.0 | Node tests and the CLI |
| rustc | 1.101.0 | Rust demo baseline and mutations |
| cargo | 1.101.0 | Rust demo baseline and mutations |
| Blood | 0.0.30 | Real compiler check and VM test trials |

Blood 0.0.30 was downloaded from the official release and verified against its SHA-256 digest. The paired demo uses the VM engine; native Blood test execution was not verified because Clang is not available in the release-verification environment.

## Result table

Fictional clamp demos, tested with both actual compilers.

| Target | Version | Status |
| --- | --- | --- |
| rust-clamp | baseline | passed |
| rust-clamp | rust-compile-error | compile_rejected |
| rust-clamp | rust-caught-logic | killed |
| rust-clamp | rust-missed-logic | survived |
| blood-clamp | baseline | passed |
| blood-clamp | blood-compile-error | compile_rejected |
| blood-clamp | blood-caught-logic | killed |
| blood-clamp | blood-missed-logic | survived |

Both demo targets have one surviving mutation each. A full paired run with both compilers exits `1` with score 0.5. If either compiler is missing, the unfinished target causes exit `2`.

## Install from a packed archive

```sh
npm pack
mkdir demo-install
cd demo-install
npm install ../blood-mutation-runner-0.1.0.tgz
cp -R node_modules/blood-mutation-runner/examples .
```

Then run the packed command from that clean directory. Rust must be on `PATH` for the Rust target. If Blood is missing, expect exit `2` rather than a fabricated Blood score.

```sh
./node_modules/.bin/blood-mutation-runner examples/paired.json
```

## Tests

```sh
npm test
```

Node tests use local fake processes. Compiler trials live in `test/adapters.test.mjs` and skip a target when its compiler is absent.

## License

MIT. See [LICENSE](LICENSE).
