# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Report it privately in one of these ways:

- Use GitHub's **private vulnerability reporting** on this repository (Security tab, "Report a vulnerability"), or
- Email **security@initfinity.io**.

Include what you found, the affected version or endpoint, steps to reproduce, and the impact as you see it. Proof-of-concept code is welcome. Please do not include other people's personal data.

We aim to acknowledge a report within **3 business days**, and to tell you what we plan to do about it after we have confirmed it. We will credit you in the release notes if you would like that.

## What is in scope

- The code in this repository: the `initfinity` CLI, the language server and MCP server, `@initfinity/sdk`, the FDL reader and writer, `@initfinity/flow-schema`, `@initfinity/node-api`, the engine (`runtime`, `nodes-std`, `host-node`, `toolchain`) including the sandbox and permission checks (see also `SECURITY-MODEL.md`), the node catalog, `@initfinity/plugin-sdk`, `@initfinity/client` and the VS Code extension.
- The release pipeline and its artifacts: npm packages, binaries, `checksums.txt` and its signature.
- The hosted service at initfinity.io and its API, as used through the CLI and SDK.

Out of scope: social engineering of our staff or users, physical attacks, denial-of-service or load testing, spam, and findings that depend on an already-compromised device or account.

## Good-faith research

If you make a good-faith effort to follow this policy, we will not pursue legal action against you for your research, and we will work with you to understand and fix the issue. Please:

- test only against accounts and data you own, and stop as soon as you confirm the issue;
- do not read, change or delete other users' data, and do not degrade the service for others;
- give us 90 days, or until we release a fix if that is sooner, before you disclose the issue publicly.

This policy does not authorize anything that is illegal or that violates the [Terms of Service](https://initfinity.io/terms) beyond what is needed for good-faith testing. We do not currently run a paid bug bounty.

## Supported versions

Security fixes are released for the **latest published version**. Please update with `initfinity self-update` (or your package manager) before reporting, to confirm the issue still exists.

## Verifying releases

Release binaries are listed in `checksums.txt`, signed with minisign. `initfinity self-update` verifies that signature before it replaces the running program, and npm packages published by the release workflow carry a provenance attestation. If you find a mismatch, treat it as a security report.
