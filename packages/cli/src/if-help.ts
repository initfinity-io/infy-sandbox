// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Generated from the diagnostics reference. Do not edit.
export interface IfHelp { codes: string; first: string; last: string; meaning: string; cause?: string; fix?: string; example?: string }

export const IF_HELP: IfHelp[] = [
  {
    "codes": "IF1001 to IF1006",
    "first": "IF1001",
    "last": "IF1006",
    "meaning": "unknown-type, unknown-port, config-schema, scalar-fan-in, blob-mime, kind-mismatch",
    "cause": "A node names a type or a port the registry does not have, a config value does not fit its schema, a scalar input has more than one writer, a blob input gets the wrong MIME type, or a port is wired to a port of a different kind. Most often a typo.",
    "fix": "Run `infy nodes search <word>` for the type, `infy nodes describe <type>` for its ports and config.",
    "example": "a(std.cnst) value=1   ->   a(std.const) value=1"
  },
  {
    "codes": "IF1101 to IF1103",
    "first": "IF1101",
    "last": "IF1103",
    "meaning": "cycle-without-loop-edge, loop-edge-closes-no-cycle, loop-nesting (more than one loop edge in a cycle, a shared loop target or improper nesting)",
    "cause": "A cycle has no loop edge, a loop edge closes no cycle, or loop edges are nested wrongly. Cycles are only legal when one edge is marked as the loop edge.",
    "fix": "Mark exactly one edge of the cycle as the loop edge, or remove the edge that closes the cycle.",
    "example": "a.out -> b.in\nb.out -> a.in   (no loop edge)"
  },
  {
    "codes": "IF1201 to IF1203",
    "first": "IF1201",
    "last": "IF1203",
    "meaning": "needs-not-granted, executor-unavailable, MCP transport unsupported on this host",
    "cause": "The flow needs a host permission (network, files, secrets) that this run was not granted, or the node runs on an executor this host does not have.",
    "fix": "Grant it on the command line, for example `--allow-net api.example.com`, or run on a host that has the executor.",
    "example": "infy run flow.json --allow-net api.example.com"
  },
  {
    "codes": "IF1301 to IF1303",
    "first": "IF1301",
    "last": "IF1303",
    "meaning": "duplicate-node-id, edge-missing-node, unknown-format",
    "cause": "Two nodes share an id, an edge points at a node that does not exist, or the file has an unknown `format`.",
    "fix": "Make ids unique, correct the edge endpoint, and keep `format: \"initfinity.flow/1\"` (or `#fdl 1`).",
    "example": "a.out -> sum.a   ->   a.out -> s.a"
  },
  {
    "codes": "IF1304 to IF1309",
    "first": "IF1304",
    "last": "IF1309",
    "meaning": "unknown-trigger-kind, duplicate-trigger-id, invalid-trigger-config, MCP server undeclared, subflow wiring, subflow depth",
    "cause": "A trigger has an unknown kind, a duplicate id, or a config that does not fit its kind. A cron trigger needs a 5-field expression and an explicit IANA time zone.",
    "fix": "Use `manual`, `cron`, `webhook` or `event`, give each trigger its own id, and fill in its config.",
    "example": "{ \"id\": \"nightly\", \"kind\": \"cron\", \"config\": { \"expression\": \"0 2 * * *\", \"timezone\": \"America/Chicago\" } }"
  },
  {
    "codes": "IF1310 to IF1314",
    "first": "IF1310",
    "last": "IF1314",
    "meaning": "invalid retry or cache setting, subflow range not locked, concurrency cap above host cap (warning), overlapping streams, $output edge at top level (warning)",
    "cause": "A `retry` or `cache` setting is invalid, a subflow range is not locked, the concurrency cap is above the host cap, two streams overlap, or a top-level flow has an edge to `$output` (a warning).",
    "fix": "Read the message: it names the setting. Retry counts and delays are whole numbers; cache needs a key.",
    "example": "retry: { \"max\": 3, \"delayMs\": 500 }"
  },
  {
    "codes": "IF1401, IF1402",
    "first": "IF1401",
    "last": "IF1402",
    "meaning": "builder drift, breaking flow change without major",
    "cause": "The builder source changed since the last build, the generated flow file changed since the lock was written, or the flow file exists with no lock. `infy check` compares hashes and never runs the builder.",
    "fix": "Run `infy build` to regenerate the flow. If you edited the generated file by hand and want to keep the builder output instead, run `infy build --force`.",
    "example": "infy build flows/flow.ts --out flows/flow.json"
  },
  {
    "codes": "IF1403",
    "first": "IF1403",
    "last": "IF1403",
    "meaning": "tainted value reaches a gated sink (lint, warning)",
    "cause": "A value from an untrusted source, such as a model output, can reach a node that executes code, writes files or calls an undeclared host, with no approval or sanitizing node on the path. This is a warning that names the path.",
    "fix": "Put a `std.approve` node on the path, or mark a node that really cleans the value with `sanitize: true`. Adding either changes the flow, so it asks for approval again.",
    "example": "llm.out -> approve.in; approve.out -> exec.cmd"
  },
  {
    "codes": "IF1404",
    "first": "IF1404",
    "last": "IF1404",
    "meaning": "module-level mutable state in an inline-eligible node (pack lint, error)",
    "cause": "A node module keeps mutable state at module level (`let`, `var`, an empty array or object, a `new Map` or `new Set`) or uses a removed global such as `new Date()` with no argument. Nodes can run inline and in parallel, so shared state is unsafe.",
    "fix": "Move the state into `ctx.state`, or build it inside `run`. Non-empty constant tables and functions are fine. Check with `infy pack lint <file>`.",
    "example": "let cache = [];   ->   use ctx.state inside run()"
  },
  {
    "codes": "IF1405",
    "first": "IF1405",
    "last": "IF1405",
    "meaning": "mcp.call output wired to an llm system port (lint, warning)",
    "cause": "The output of an `mcp.call` node is wired straight into the `system` port of an `llm` node. Tool results are data from a third party, so they should not become instructions.",
    "fix": "Send the tool result to a `user` or data port instead, or pass it through an approval or sanitizing step first.",
    "example": "mcp.out -> llm.system   ->   mcp.out -> llm.context"
  },
  {
    "codes": "IF1406",
    "first": "IF1406",
    "last": "IF1406",
    "meaning": "builder-unstable-ids: two builder runs produced different flows (error)",
    "cause": "Running the builder twice produced two different flows, usually because it uses a random id, the clock or an unordered loop.",
    "fix": "Give nodes fixed ids and remove anything that changes between runs, then run `infy build` again.",
    "example": "id: `n-${Math.random()}`   ->   id: \"fetch\""
  },
  {
    "codes": "IF1407",
    "first": "IF1407",
    "last": "IF1407",
    "meaning": "flow-untyped: a flow with no declared inputs or outputs served as an MCP tool (error)",
    "cause": "A flow with no declared inputs or outputs was served as an MCP tool. A tool needs a typed shape so a model knows how to call it.",
    "fix": "Declare `inputs` and `outputs` (a JSON Schema per named port) on the flow.",
    "example": "\"inputs\": { \"city\": { \"type\": \"string\" } }"
  },
  {
    "codes": "IF1408",
    "first": "IF1408",
    "last": "IF1408",
    "meaning": "pack-deprecated: the flow pins a deprecated pack version (lint, warning)",
    "cause": "The flow pins a pack version that its publisher has deprecated.",
    "fix": "Run `infy upgrade <flow>` to see what the newer version changes, then confirm the move.",
    "example": "infy upgrade flows/flow.json"
  },
  {
    "codes": "IF2001 to IF2004",
    "first": "IF2001",
    "last": "IF2004",
    "meaning": "node-error, non-serializable-output, approval-timeout, subflow-failed",
    "cause": "A node threw, or returned a value that cannot be stored (a function, a cycle). The run records the failure on that activation.",
    "fix": "Open the trace (`infy run`, or the page from `infy dev`) to see the node and its message, then fix the node or its inputs.",
    "example": "infy run flow.json   # exit 10 when a node fails"
  },
  {
    "codes": "IF2005, IF2006",
    "first": "IF2005",
    "last": "IF2006",
    "meaning": "net-error (transport failure of ctx.fetch), mcp-tool-error (isError: true)",
    "cause": "A network call failed before a response arrived, or the server answered 429, 5xx or 529. These are retried by default.",
    "fix": "Check the host and your connection. Add a `retry` setting on the node if the service is flaky.",
    "example": "retry: { \"max\": 3, \"delayMs\": 500 }"
  },
  {
    "codes": "IF2301, IF2302",
    "first": "IF2301",
    "last": "IF2302",
    "meaning": "remote job failed, remote timeout",
    "cause": "A job sent to remote compute failed, or timed out (IF2302). Retries submit a new job.",
    "fix": "Open the node in the trace for the remote message, then check the endpoint and the request. Raise `timeoutSec` if the job is just slow.",
    "example": "\"timeoutSec\": 300"
  },
  {
    "codes": "IF3001 to IF3006",
    "first": "IF3001",
    "last": "IF3006",
    "meaning": "activation-limit, loop-limit, output-limit, blob-limit, timeout, run-timeout",
    "cause": "The run hit a limit: too many activations, too many loop iterations, an output or blob over its size, a node timeout, or the whole-run timeout.",
    "fix": "Find the loop or fan-out that grows without bound. Raise the limit only if the size is intended.",
    "example": "a loop whose exit condition is never true"
  },
  {
    "codes": "IF3007",
    "first": "IF3007",
    "last": "IF3007",
    "meaning": "output-truncated (warning)",
    "cause": "A node returned a value over the per-port size limit, so the run kept a marker instead of the value. This is a warning.",
    "fix": "Return a blob for large data, or return less. Blobs keep bytes out of the run log.",
    "example": "{ \"_truncated\": true, \"bytes\": 3145728 }"
  },
  {
    "codes": "IF3101",
    "first": "IF3101",
    "last": "IF3101",
    "meaning": "permission-denied",
    "cause": "A node tried something the run was not allowed to do, such as reaching a host or a path outside the grants.",
    "fix": "Add the grant (`--allow-net`, `--allow-fs`) if you trust the flow, otherwise change the flow.",
    "example": "infy run flow.json --allow-fs ./data"
  },
  {
    "codes": "IF3102",
    "first": "IF3102",
    "last": "IF3102",
    "meaning": "egress-blocked (private, link-local or metadata address)",
    "cause": "A request went to a private, link-local or metadata address. These are always blocked, even when a host is allowed.",
    "fix": "Use a public address. A local test server needs the explicit private-network setting of the host, never a flow change.",
    "example": "http://169.254.169.254/ is blocked"
  },
  {
    "codes": "IF3201",
    "first": "IF3201",
    "last": "IF3201",
    "meaning": "MCP server not approved",
    "cause": "An `mcp.call` node tried to use an MCP server that the owner has not approved.",
    "fix": "Approve the server in the host, which pins it to the flow, and run again.",
    "example": "infy run flow.json   # exit 13"
  },
  {
    "codes": "IF3301",
    "first": "IF3301",
    "last": "IF3301",
    "meaning": "remote host not granted",
    "cause": "A `remote.call` node points at a host that the run was not granted.",
    "fix": "Grant the endpoint host, for example `--allow-net compute.example.com`, if you trust it.",
    "example": "infy run flow.json --allow-net compute.example.com"
  },
  {
    "codes": "IF3401",
    "first": "IF3401",
    "last": "IF3401",
    "meaning": "credential-unavailable",
    "cause": "The flow uses a credential that is not available on this host.",
    "fix": "Provide it through the host environment, or on the hosted service with `infy credentials create`. Secrets are never printed.",
    "example": "infy credentials create --name api-key"
  },
  {
    "codes": "IF3501",
    "first": "IF3501",
    "last": "IF3501",
    "meaning": "taint-blocked (tainted input at a gated sink, not cleared)",
    "cause": "A value from an untrusted source reached a node that executes code, writes files or calls an undeclared host, and nobody was there to approve it. Interactive runs ask instead.",
    "fix": "Run where someone can approve, or add a `std.approve` or `sanitize: true` step on the path (see IF1403).",
    "example": "infy run flow.json   # exit 13"
  },
  {
    "codes": "IF4001",
    "first": "IF4001",
    "last": "IF4001",
    "meaning": "test plan changed",
    "cause": "A recorded test was made for an earlier version of the flow, and the flow has changed since.",
    "fix": "Review the diff `infy test` prints. If the new behavior is right, run `infy test <flow> --update --yes` to record again.",
    "example": "infy test flows/f.json --update --yes"
  },
  {
    "codes": "IF4101",
    "first": "IF4101",
    "last": "IF4101",
    "meaning": "replay-divergence",
    "cause": "Replaying a recorded run needed to do something different from what the log says happened, so the flow or a node no longer matches the log.",
    "fix": "Replay against the flow version that made the log, or record the run again after a deliberate change.",
    "example": "infy test flows/f.json --record"
  },
  {
    "codes": "IF4201",
    "first": "IF4201",
    "last": "IF4201",
    "meaning": "plan-mismatch",
    "cause": "A run is being resumed against a plan that is not the plan it started with.",
    "fix": "Resume with the same flow and pack versions as the original run, or start a new run.",
    "example": "infy run flow.json --resume --run-id r1"
  },
  {
    "codes": "IF4301, IF4302",
    "first": "IF4301",
    "last": "IF4302",
    "meaning": "answer rejected, activation not awaiting an answer",
    "cause": "An answer was sent for an approval that does not exist, or one that is not waiting.",
    "fix": "Use the activation id from the run output (`awaiting`), and answer a run only once while it is suspended.",
    "example": "infy run flow.json --resume --run-id r1 --answer ok@0.0 --answer-value '\"approve\"'"
  },
  {
    "codes": "IF5201",
    "first": "IF5201",
    "last": "IF5201",
    "meaning": "mcp-schema-drift",
    "cause": "An MCP tool changed its name, description or schema since you approved it, so the call was stopped before it ran.",
    "fix": "Look at what changed, then approve the new schema in the host. Never approve a change you did not review.",
    "example": "infy run flow.json   # exit 13 until approved"
  },
  {
    "codes": "IF5301",
    "first": "IF5301",
    "last": "IF5301",
    "meaning": "deploy hash mismatch",
    "cause": "A bundle sent to be deployed did not match its recorded hashes or a pack countersignature.",
    "fix": "Rebuild the bundle from clean sources and deploy it again, unchanged. Do not edit bundle files.",
    "example": "infy bundle flows/flow.json --out dist/bundle.json"
  },
  {
    "codes": "IF5302",
    "first": "IF5302",
    "last": "IF5302",
    "meaning": "inline-dev-refused: deploy refuses a pack opted into inline with --inline (error)",
    "cause": "The bundle contains a pack that was opted into inline running for local development.",
    "fix": "Rebuild without `--inline` before deploying.",
    "example": "infy bundle flows/flow.json"
  },
  {
    "codes": "IF5401",
    "first": "IF5401",
    "last": "IF5401",
    "meaning": "registry rejects a patch or minor that adds needs, hosts, executors, credentials or sinks",
    "cause": "A patch or minor release added a permission, host, executor, credential or sink. Those need a major version, so users are asked again.",
    "fix": "Publish it as a new major version.",
    "example": "1.4.2 adds needs: [\"net\"]   ->   publish 2.0.0"
  },
  {
    "codes": "IF9001",
    "first": "IF9001",
    "last": "IF9001",
    "meaning": "run-stalled (unresolved activations, no pending work)",
    "cause": "The run stopped with activations still unresolved and nothing left to wait on, so it can never finish.",
    "fix": "Look for an input that nothing feeds, or a join that waits on a branch that was skipped.",
    "example": "infy plan flow.json   # lists nodes with no connection"
  },
  {
    "codes": "IF9002",
    "first": "IF9002",
    "last": "IF9002",
    "meaning": "scheduler-fault (reducer exception)",
    "cause": "The scheduler itself raised an error, which is a bug in the engine or a host, not in your flow. The run ends as failed.",
    "fix": "Report it with the run log (`.infy/runs/<id>`). It never means the flow is wrong.",
    "example": "infy run flow.json   # exit 10 with IF9002"
  }
];
