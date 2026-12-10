# Runtime corpus

The conformance corpus for the flow runtime.

These are hand-written cases that pin the format and the core semantics.

## Layout

```
corpus/<area>/<case>/
  flow.json     initfinity.flow/1 flow
  case.json     title, host options, inputs, expectations
```

`expect` holds the normative observable behavior: status, activation order, outputs, diagnostics and exit code. A runtime passes a case when its observable behavior matches `expect`.

## `case.json`

| Field | Meaning |
|---|---|
| `host` | Host options: `approval` (`pinnedFlowHash`), `credentials` are under `permissions`, `credentialsAfterResume`, `clock` (`virtual` advances on `Sleep`), `cancel` (`after`: `node@w.i event`, `graceMs`), `cancelAfterSuspend`, `runs` (repeat the run with a shared cache), `secondRunPatch` (JSON Patch to the flow for run 2), `injectFault` (runner throws inside the reducer), `executor`, `limits`, `interactive` (default true), `permissions`, `dns` (name to address), `redirects` (url to url), `fire` (trigger fires: `trigger`, `payload`, `payloadBytes`, `at`, `afterMs`), `advanceMsAfterSuspend`, `mcp` (server to tools with `description`, `inputSchema`, `result`), `mcpDriftAfterPin`, `remote` (`jobId`, `states`, `result`, `neverFinishes`, `failSubmitOnce`, `resultBlobBytes`), `crashAfterEffect`, `replayServerReachable`, `replayProgressDiffers`, `hostKind`, `command` (the CLI command under test), `packs`, `previous`, `patch`, `flowPatch`, `mocks`, `assertions`, `confirm`, `update`, `tamper` (`flow`, `countersignature`, `declaration`), `localApproved`, `source`, `edit`, `force`, `layoutFile`, `packSigned`, `requestInline`, `packInlineDev`, `over`, `patchBeforeResume` (JSON Patch applied before resume), `firstRunPatch`, `permissionsRun2`, `corruptCacheBetweenRuns`, `crashAfterEvent`, `processExitsAfterSuspend`, `replayNetwork`, `netFails`, `allowPrivate`, `lock` (project lock entries). `dns` values MAY be a list: successive answers, for rebinding cases. `mcp` tools MAY set `outputSchema` and `hangs` |
| `inputs` | Flow inputs |
| `expect.status` | `succeeded`, `failed`, `canceled`, `suspended`, or `not-runnable` (compile reported an error diagnostic) |
| `expect.order` | Activations in start order as `node@wave.iteration status` |
| `expect.outputs` | Map of `node.port` to the value of its last delivery. Skips are absent |
| `expect.diagnostics` | Diagnostics that MUST be present, matched on the listed fields only |
| `expect.error` | `{ node, slug, code }`: the failing node, stable slug and IF code (any may be omitted) |
| `expect.exit` | CLI exit code when run through `infy run` |
| `expect.declaration` | Fields of `plan.declaration` that MUST hold |
| `expect.invariant` | Properties across host settings, such as identical logs at concurrency 1 and 4 |
| `resume` | Answers fed after the first run suspends: `{activation, answer}` |
| `expect.awaiting` | Activations a suspended run is waiting on |
| `expect.afterResume` | `status`, `exit`, `outputs` or `error` once `resume` has been applied |
| `expect.attempts`, `retryDelaysMs` | Attempt count per activation and recorded backoff delays |
| `expect.canceled`, `forced` | Activations ending `NodeCanceled` and whether they were force-stopped |
| `expect.executions`, `secondRun` | Node execution counts across runs; cache hits and outputs of run 2 |
| `expect.credentialUsed` | Credential value each name resolved to in the final effects |
| `expect.fires`, `decisions`, `runsStarted` | Trigger outcomes per fire (`started`, `queued`, `dropped`, `deduped`, `canceledOldest`) and how many runs began |
| `expect.runStarted` | Fields `RunStarted` MUST carry (trigger id, kind, `firedAt`, `payloadHash`) |
| `expect.prompt` | Fields of the `NodeSuspended` prompt; `promptContains`, `promptExcludes` check redaction |
| `expect.toolCalls`, `submits`, `remoteCancelCalled` | Counts and calls observed at the fake MCP or remote server |
| `expect.upgrade`, `publish`, `check` | Results of `infy upgrade`, a registry publish and `infy check --against` (`host.packs`, `host.previous`, `host.patch`) |
| `expect.testResult` | `pass`, `fail` or `review` for `infy test`; `firstDifference` names the first mismatch |
| `expect.checkFix` | Result of `infy check --fix` on the flow |
| `expect.mcpCancelSent`, `afterResume.resumeError` | MCP cancellation observed; the diagnostic a resume call returned |

## Fixture nodes

Cases use a small built-in fixture pack (`t.*`), provided by the corpus runner, so they do not depend on `nodes-std`.

| Type | Ports | Behavior |
|---|---|---|
| `t.const` | out | Emits `config.value` |
| `t.add` | in, out | `out = in + config.by` |
| `t.sum` | items (array), out | Sum of items; skipped items omitted |
| `t.merge` | items (array), out | Array of items; skipped items omitted |
| `t.if` | in, then, else | `then` with `in` if `in` passes `config.test` against `config.than` (`gt`), else `else`; the other port is absent (skip) |
| `t.lt` | in, again, done | `again` with `in` if `in < config.n`, else `done` with `in` |
| `t.step` | init, loop, out | `out = (loop ?? init) + 1` |
| `t.inc` | in, out | `out = in + 1` (one port fed by forward and loop edges) |
| `t.stream` | out | `ctx.emit` of each value in `config.items`, one wave per emit; `hold` keeps the stream open until canceled; `failAfter` n throws after n emits; `maxConcurrentWaves` |
| `t.ask` | in, out | Suspends for an answer (`std.ask` shape); returns the answer |
| `t.now` | out | Returns `ctx.now()`, recorded as a `now` effect |
| `t.flaky` | in, out | Returns a different value on each execution (replay-divergence fixture) |
| `t.warn` | out, error | `error` is a data port: emits `error: "just data"` and `out: 1` |
| `t.tick` | out | Increments run-scoped state `n` and returns it |
| `t.escape` | out | Tries `constructor.constructor('return process')()`; returns `contained` if it throws or gets nothing |
| `t.hang` | in, out | Never completes; honors `ctx.signal` unless `config.ignoreSignal`. `releaseAfterMs`, `completeAfterMs` and `completeOnAttempt` make it finish |
| `t.failn` | out | Throws `NodeError(config.code)` for the first `config.times` attempts, then returns 1 |
| `t.cacheable` | in, out | `out = in + (config.by ?? 1)`, manifest `cacheable: { effects: 'none' }`; the runner counts executions |
| `t.secretfetch` | in, out | `ctx.fetch(config.url)` with credential handle `config.credential`; needs `net` and `secrets` |
| `t.blob` | out | Puts `config.bytes` bytes of `config.fill` as a blob with `config.mime` |
| `t.blobuse` | in, out | Takes a blob on a port that accepts `config.accepts`; returns its size |
| `t.approve` | in, approved, rejected, timeout | `std.approve` shape: `config.title`, `options`, `timeoutSec`; suspends, then emits on the port named by the answer |
| `t.mcpcall` | in, out, error | `mcp.call` shape: `config.server`, `tool`, `args`; the host's `mcp` option supplies the servers |
| `t.remote` | in, out | `remote.call` shape: adapter, endpoint, request, timeoutSec; the host's `remote` option scripts the job |
| `t.progress` | in, out | Calls `ctx.progress` `config.calls` times over `overMs` ms and `ctx.preview` `config.previews` times; returns `in` |
| `t.clock`, `t.rand` | out | Return `Date.now()` or `Math.random()`, else `unavailable` if absent |
| `t.date` | out | `new Date(config.ms).toISOString()`, or `new Date()` when `ms` is absent; `config.method` calls that method instead; `unavailable` if the call is absent |
| `t.timer`, `t.globals` | out | Probe `setTimeout` and `fetch` or `XMLHttpRequest`; `unavailable` if absent |
| `t.leak` | out | Returns a value that is not JSON: `config.kind` is `function` or `bigint`; `negzero-undefined` returns `{ z: -0, u: undefined }` |
| `t.modstate` | out | Keeps a module-level counter (lint fixture) |
| `t.sub` | per callee | Subflow node: `config.flow` (embedded) or `config.ref` (`self` = this flow); ports are the callee's `inputs` and `outputs` |
| `t.fail` | in, out, error | Throws `NodeError(config.code, config.message)`, or a plain `Error` when `config.throwPlain` |
| `t.pass` | in, out | Forwards `in` |
| `t.llm` | prompt, text | Records an `llm` effect, returns fixed text, output tainted `llm` |
| `t.exec` | cmd, out | Declares `needs.exec` and sink `exec`; returns `ok` |
| `t.big` | out | Returns a string of `config.bytes` bytes (non-blob; limit fixture) |
| `t.random` | out | Returns `ctx.random()`, recorded as a `random` effect |
| `t.setstate`, `t.getstate` | in or after, out | Write `in` to run state `config.key`; read it back |
| `t.fetch` | out | `ctx.fetch(config.url)` through the egress guard, using the case's `dns` and `redirects` |

## Coverage

| Area | Cases |
|---|---|
| Activations | diamond, linear, reversed-declaration-order, wide-fan-out |
| Approval | answer-after-deadline-loses, answer-and-identity-recorded, answer-outside-options-rejected, approved-port, non-interactive-exits-with-prompt, prompt-has-no-credentials, rejected-port, timeout-edge, timeout-without-edge-fails |
| Blobs | blob-limit, dedupe, mime-mismatch, resume-moves-no-bytes |
| Builder | build-refuses-overwrite, check-warns-builder-changed, check-warns-json-changed, force-overwrites, layout-never-written, lock-written, random-id-refused, stable-ids |
| Bundle | canonical-json-number-format, countersignature-mismatch-rejected, credentials-never-in-bundle, declaration-recomputed-hosted, deploy-uploads-unchanged, hash-mismatch-rejected, local-approvals-do-not-carry-over, packs-ship-by-hash, plan-hash-same-local-and-hosted, reproducible-no-timestamps, subflow-hash-recorded, triggers-attach-after-approval |
| Cache | config-change-misses, fetch-requires-ttl, hash-mismatch-is-miss, hit-keeps-current-input-taint, not-cacheable-node, now-not-cacheable, permission-boundary, second-run-hits |
| Cancel | grace-then-force, honors-signal, mcp-call-canceled, pending-retry-dropped, subflow-propagation, suspended-cancel-withdraws-prompt |
| Contracts | added-optional-input-is-compatible, added-output-is-compatible, breaking-with-major-bump-passes, narrowed-input-is-breaking, new-required-input-is-breaking, one-schema-three-uses, range-resolves-at-build, removed-input-is-breaking, removed-output-is-breaking, retyped-output-is-breaking, run-never-resolves-range, untyped-not-an-mcp-tool, widened-output-is-breaking |
| Determinism | date-from-ms-allowed, date-now-absent, inline-dev-refused-by-deploy, math-random-absent, module-state-lint, negative-zero-normalized, network-globals-absent, no-arg-date-absent, non-json-values-rejected, non-serializable-output, object-order-caught-by-replay, prototype-escape-contained, timers-absent, timezone-and-locale-fixed, unsigned-pack-runs-untrusted |
| Diagnostics | config-schema-violation, duplicate-node-id, edge-to-missing-node, executor-unavailable, loop-edge-no-cycle-safe-fix, range-without-lock, unknown-format, unknown-port-unsafe-fix, unknown-type |
| DPE | all-skip-cascade, array-port-skipped-item, if-else-join, nested-if, scalar-fan-in |
| Effects | fetch-recorded-for-replay, fetch-transport-failure, now-recorded-for-replay, random-recorded-for-replay, replay-divergence |
| Egress | allow-private-local-only, dns-rebinding, metadata-address-blocked, private-range-blocked, redirect-into-private, undeclared-host-non-interactive |
| Errors | error-edge, error-port-is-data, failure-and-suspend-precedence, non-node-error-wrapped, scheduler-fault-ends-failed, unhandled-independent-branch |
| Flow tests | assertions-add-path-checks, divergence-shows-first-activation, eval-is-test-with-scoring, mock-node-by-id, output-change-fails, plan-change-prompts-review, replays-from-log-without-secrets, timing-and-identity-ignored, trace-shape-change-fails, update-needs-confirmation, update-never-reexecutes |
| Limits | activation-limit-not-silent, concurrent-activations-queued, node-timeout, port-output-truncated, run-output-limit, run-timeout-fails-run, timeout-late-result-discarded |
| Loops | counted, cycle-check-order-independent, early-exit, exit-delivers-final-iteration, improper-nesting, inner-limit-per-outer-iteration, limit-breach, missing-loop-edge, nested-activation-limit-total, nested-loops, one-port-feed, two-loop-edges-in-cycle |
| MCP | declaration-pins-schema, is-error-reaches-error-edge, is-error-throws, output-schema-in-pin, output-to-system-port-warns, replay-needs-no-server, schema-drift-blocks-call, stdio-refused-on-browser-host, stdio-requires-exec-and-prompts, unapproved-server-at-run-time, undeclared-server |
| Permissions | changed-hash-reprompts, declaration-contents, denied-net-compile |
| Progress | coalesced-to-ten-per-second, previews-keep-last-three, progress-does-not-change-output, replay-ignores-progress |
| Remote | declaration-lists-host, job-failure, output-over-blob-limit, replay-uses-recorded-result, resume-polls-recorded-job, retry-after-job-failure-new-key, run-cancel-calls-adapter, submit-idempotency-key, timeout, ungranted-host |
| Retries | ask-never-retried, exponential-backoff, flow-default-inherited, limit-code-never-retried, max-over-cap, non-retryable-code, replay-does-not-sleep, resume-mid-attempt, timeout-is-retryable |
| Secrets | replay-needs-no-secret, revoked-credential, rotation-on-resume, value-absent-everywhere |
| State | resume-restores-state, shared-run-state |
| Streams | backpressure-max-waves, emit-then-throw, final-return-after-last-emit, outside-input-shared, overlapping-slices-refused, stream-inside-slice-refused, two-streams-cancel-together, wave-join-same-wave |
| Subflows | child-failure-error-edge, child-suspend-resume, depth-limit, nested-trace, retry-refused, shared-limits, wiring-mismatch |
| Suspend | answer-to-unknown-activation, ask-then-resume, plan-mismatch |
| Taint | approval-clears-one-activation, lint-reports-path, llm-to-exec-blocked, replay-restores-taint, sanitize-clears, state-carries-taint |
| Templates | every-template-compiles, template-declares-needs |
| Trigger concurrency | cancel-oldest, drop-discards, full-queue-drops, idempotency-before-concurrency, queue-fifo, raised-cap-ignored |
| Triggers | cron-five-fields, cron-requires-timezone, duplicate-id, idempotency-key-expires, idempotent-fire-dedupes, large-payload-is-blob, replay-needs-no-scheduler, run-started-records-trigger, trigger-changes-flow-hash-not-plan-hash, unknown-kind |
| Upgrades | check-reports-deprecated-pin, confirmed-upgrade-reprompts, deployed-flow-keeps-pins, diff-lists-changes, major-adding-needs-accepted, minor-adding-needs-rejected, minor-adding-sink-rejected, never-automatic-in-range, patch-adding-host-rejected |

Subflow boundary: callee `inputs`/`outputs` and `$input.<name>` / `$output.<name>` edge endpoints.
