# Initfinity CLI

Command line for Initfinity (`initfinity`, alias `infy`). Check, run, test and ship flows on your own machine, with no account and no telemetry. It makes a network request only when you ask for one: signing in, a hosted command, a node reaching an address you allowed, `infy doctor` checking for a newer version (skip with `--offline`), or a project that sets `"catalog": "latest"`.

```text
npm install -g initfinity
infy new "My flow"
infy check flows/my-flow.fdl
infy run flows/my-flow.fdl
```

Start with `infy --help`, `infy cli search "<what you want to do>"` and `infy docs search <word>`. Every error code has a page: `infy explain IF1001`.

## Running model nodes

`infy run` and `infy dev` call a model from a `std.llm` node in one of three ways:

- **Your own key.** Name the credential in the node, set `INFY_CRED_<NAME>` to the key, and allow the endpoint: `infy run flow.fdl --allow-net api.openai.com`.
- **A model server you run.** `INFY_LLM_BASE_URL=http://localhost:11434/v1 INFY_LLM_MODEL=llama3 infy run flow.fdl --allow-llm` (Ollama, LM Studio, vLLM or any OpenAI-compatible server; `INFY_LLM_KEY` if it wants one).
- **Your Initfinity account.** `infy login`, approving the `ai:use` scope, then `infy run flow.fdl --allow-llm`. The call uses your plan's AI allowance.

## Licenses

The CLI's own code is open source under Apache-2.0, as are the FDL parser, flow schema, node API, catalog code, plugin SDK, SDK and client. The `initfinity` npm package and the binaries also contain the engine (runtime, standard nodes, local host, toolchain), which is source-available under FSL-1.1-ALv2 and becomes Apache-2.0 two years after each release, so their license is `Apache-2.0 AND FSL-1.1-ALv2`. The node catalog data is under the Initfinity Catalog Data License.

The hosted Initfinity service it talks to is not: use of the hosted API, tokens and flows through the CLI is governed by the [Terms of Service](https://initfinity.io/terms), and these licenses do not grant rights to the service.

Initfinity is a trademark of Magos Holdings, LLC.
