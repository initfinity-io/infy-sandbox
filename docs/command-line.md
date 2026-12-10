# Command line and open engine

The `initfinity` command (short name `infy`) checks, runs and tests flows on your own machine, with no account and no network unless a flow asks for it. It is built on an open flow engine, so a flow that runs here behaves the same way when it is hosted.

## Install

```text
npm install -g initfinity
infy version
```

Downloadable binaries and checksums are on the [releases page](https://github.com/initfinity-io/infy/releases).

## Your first flow

Save this as `sum.fdl`. It adds two constants.

```fdl
#fdl 1
flow "Sum" id=sum
a(std.const) value=2
b(std.const) value=3
s(std.math) op=add

a.out -> s.a
b.out -> s.b
```

Then check it and run it:

```text
infy check sum.fdl
infy run sum.fdl
```

`check` reports problems with a code such as `IF1001`; `infy explain IF1001` says what the code means and how to fix it. `run` prints the outputs and exits 0 when the flow succeeds.

## What it can do

- **Check and run:** `infy check`, `infy run`, `infy plan` (the order nodes will run in).
- **Develop:** `infy dev` re-checks a flow on every save and serves a local page to fire its triggers, including cron triggers, and answer approvals.
- **Test:** `infy test` records a run and replays it; `infy eval` scores a flow against a file of cases.
- **Run in the cloud:** `infy flows push` uploads a flow, and `infy flows enable` or `disable` switches it on or off.
- **Move flows between formats:** `infy convert` converts a flow between FDL (text), JSON, and FLOB (binary).
- **Edit visually:** `infy open` opens a flow in the web editor.
- **Ship:** `infy bundle` packs a flow with its permission declaration, and `infy deploy` sends it to a hosted endpoint. The owner approves what the flow may do before its triggers start.

## Permissions

A flow runs with nothing granted. If a node needs the network or files, the run stops with exit code 13 and says what is missing. Grant it on purpose with options such as `--allow-net api.example.com` or `--allow-fs ./data`.

## What is open

The command line's own code, the FDL parser, the flow schema, the node API, the catalog code, the plugin SDK, the SDK, the client and the VS Code extension are under Apache-2.0. The engine packages (runtime, standard nodes, local host and toolchain) use the Functional Source License and turn into Apache-2.0 two years after each release. The installed `initfinity` package and the binaries contain both. The hosted Initfinity service is not open source.

## Privacy

The command line sends nothing anywhere on its own: no usage statistics, no crash reports. It makes a network request only when you ask for one:

- signing in, and commands that work with your hosted account;
- `infy deploy`, `infy catalog update` and `infy self-update`;
- a node that calls an address or server you allowed, and model calls you set up (`--allow-llm`, or `infy eval` with a model judge);
- `infy doctor`, which checks for a newer version unless you pass `--offline`;
- a project that sets `"catalog": "latest"` in `initfinity.json`, which refreshes the node catalog at most once a day.
