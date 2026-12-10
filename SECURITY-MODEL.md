# Security model

This document describes what the Initfinity flow runtime protects, who it defends against and what it does not claim. Report vulnerabilities as described in `SECURITY.md`. We acknowledge within 3 business days and disclose after 90 days or on release of a fix, whichever is first. We credit reporters and do not run a cash bounty at this time.

## Assets

- **Secrets:** credentials a flow uses (API tokens, keys). They must not reach logs, traces, bundles, caches or node code.
- **The host machine:** files, environment variables, processes and network position of whoever runs a flow.
- **Flow integrity:** what a flow was approved to do must match what it does.
- **Run records:** event logs and traces, which can contain user data.

## Trust boundaries

1. **Host and runtime** are trusted. The reducer is pure; the driver and capability providers hold every side effect.
2. **Node packs** are untrusted by default. Third-party code runs in an isolated executor with memory, stack and CPU limits. Only signed first-party packs may request inline execution.
3. **Flow files** are data. A flow from another author is untrusted until its permission declaration has been shown and approved.
4. **Effect results** (model output, tool results, remote jobs, HTTP bodies) are untrusted input to later nodes.

## Attacker classes

| Attacker | Goal | Main controls |
|---|---|---|
| Malicious pack author | Run code on the host, read secrets or files | Isolated executor, deny-by-default permissions, declaration pinned to content hashes, signing and review gates in the registry, minor releases cannot add capabilities |
| Malicious flow author | Make a victim's run do more than shown | Declaration shown before first run, approval re-prompts on any change, flow and node hashes pinned |
| Injected content (prompt injection) | Steer a model or tool output into a side effect | Taint tracking on effect results, gated sinks (`exec`, `fs.write`, undeclared network hosts) need approval or an explicit sanitizer, static lint for tainted paths |
| Network attacker or hostile server | Reach internal services, exfiltrate data | Private, loopback, link-local and metadata ranges blocked after DNS and on every redirect; hosts declared up front |
| Hostile MCP server | Change tool behavior after approval | Tool schemas pinned by hash; drift fails the call until re-approved |
| Local unprivileged user | Read run data or credentials | Credentials resolved late and never persisted in logs; run files created with user-only permissions |

## In scope

Escapes from the executor; secrets appearing in any recorded artifact; permission or egress guard bypasses; taint laundering; replay or cache returning data across a permission boundary; supply-chain issues in the packs, bundles and update channel; denial of service through limits that fail to hold.

## Out of scope

Vulnerabilities that need an already-approved capability used as intended (an approved `exec` node running a command); social engineering of the person approving a declaration; flows that the user deliberately granted broad access; denial of service by running very large flows on your own machine; issues in third-party services a flow calls.

## Residual risks

- The interpreter sandbox is a WebAssembly boundary. A bug in the interpreter or in the WebAssembly engine could allow an escape. The Node host adds a worker thread per run with resource limits and a watchdog that hard-kills on CPU, memory or wall-time breach; a separate-process tier is the planned hardening.
- Taint is a guard against injected instructions steering side effects. It does not inspect values and is not a data-loss control.
- Redaction removes known secret values and common shapes. A node that transforms a secret before logging it can defeat pattern redaction; secrets are opaque handles for this reason.
- Approval depends on a person reading a declaration.

## Design rules that carry the model

1. Deny by default; every grant is explicit and named.
2. Node code never receives secret strings; the host injects credentials by handle for allowed hosts only.
3. The event log is the source of truth; effects are recorded, so replay performs no network or credential access.
4. Any change to a flow's declaration or pinned hashes re-prompts. Approval never widens implicitly.
5. Limits are enforced by the runtime, not by node cooperation; a host cap always wins.
