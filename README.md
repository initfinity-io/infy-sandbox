# Initfinity CLI

The command line for [Initfinity](https://initfinity.io): run, test, check, format, diff and plan FDL flow files, search the node catalog, and give coding agents the same tools over MCP.

```sh
npx initfinity --help
npm install -g initfinity      # installs `initfinity` and the short alias `infy`
```

Start with the [command-line guide](docs/command-line.md): install, first flow, commands and permissions.

On npm, `initfinity` is the command and the `@initfinity/*` packages are libraries for people who build on the flow format or write node packs. You do not need the libraries to use the command.

The command sends no telemetry. It makes a network request only when you ask for one: signing in, a hosted command, a node reaching an address you allowed, `infy doctor` checking for a newer version (skip with `--offline`), or a project that sets `"catalog": "latest"`.

Report problems and ideas in an issue, or send a pull request. See [CONTRIBUTING.md](CONTRIBUTING.md), [CLA.md](CLA.md), [SECURITY.md](SECURITY.md), and the [Code of Conduct](CODE_OF_CONDUCT.md).

| Path | npm | License | What it is |
| --- | --- | --- | --- |
| `packages/cli` | `initfinity` | see below | The CLI, language server and MCP server |
| `packages/fdl` | `@initfinity/fdl` | Apache-2.0 | FDL and FLOB reader and writer |
| `packages/flow-schema` | `@initfinity/flow-schema` | Apache-2.0 | The flow format, its types and validation |
| `packages/node-api` | `@initfinity/node-api` | Apache-2.0 | Node and pack definitions |
| `packages/catalog` | `@initfinity/catalog` | Apache-2.0 (data: see below) | The node catalog (metadata only, no node code) |
| `packages/plugin-sdk` | `@initfinity/plugin-sdk` | Apache-2.0 | Types and helpers for plugins |
| `packages/sdk` | `@initfinity/sdk` | Apache-2.0 | Flow builder |
| `packages/client` | `@initfinity/client` | Apache-2.0 | Typed client for the cloud API |
| `packages/vscode` | | Apache-2.0 | VS Code extension for `.fdl` files |
| `packages/runtime` | `@initfinity/runtime` | FSL-1.1-ALv2 | Compiler and flow runtime |
| `packages/host-node` | `@initfinity/host-node` | FSL-1.1-ALv2 | Runs flows on Node |
| `packages/nodes-std` | `@initfinity/nodes-std` | FSL-1.1-ALv2 | The standard nodes |
| `packages/toolchain` | `@initfinity/toolchain` | FSL-1.1-ALv2 | Testing, diffing, and build tools |
| `examples` | | Apache-2.0 | Example flows |
| `scripts/release` | | Apache-2.0 | Build, signing and publishing scripts used by the release workflow |

## Releases

Every release is built here from this source by `.github/workflows/release.yml`. npm packages published by it carry a provenance attestation. Binaries are listed in `checksums.txt`, which is signed with minisign; `initfinity self-update` verifies that signature before replacing itself. The public key is in `packages/cli/src/release-keys.ts`.

## Licenses

Each package carries its own `LICENSE` and `NOTICE`. Most are Apache-2.0. The runtime, Node host, standard nodes and toolchain are under the Functional Source License (FSL-1.1-ALv2), which is source-available rather than open source; each version becomes Apache-2.0 two years after it is released. The `initfinity` package and binaries contain both, so their license is `Apache-2.0 AND FSL-1.1-ALv2`. The generated catalog data is licensed under the Initfinity Catalog Data License (`packages/catalog/DATA-LICENSE`). No license here covers the Initfinity name or logo; see [TRADEMARK.md](TRADEMARK.md).
