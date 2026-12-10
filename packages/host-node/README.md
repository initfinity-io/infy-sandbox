# @initfinity/host-node

Runs Initfinity flows on Node.js: permissions, sandboxed code nodes, run storage, credentials, model providers and MCP.

```sh
npm install @initfinity/host-node @initfinity/runtime @initfinity/nodes-std @initfinity/fdl
```

```js
import { parseFlowFdl } from '@initfinity/fdl';
import { compile } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from '@initfinity/nodes-std';
import { createNodeHost, runFlow } from '@initfinity/host-node';

const { flow } = parseFlowFdl(`#fdl 1
flow "Sum" id=sum
a(std.const) value=2
b(std.const) value=3
s(std.math) op=add

a.out -> s.a
b.out -> s.b
`);

const host = createNodeHost({
  nodes: stdImpls(),
  permissions: { net: false, fs: false, env: false, exec: false, code: true, secrets: false, caps: [] },
});
const { plan } = compile(flow, stdRegistry(), host.info);
const result = await (await runFlow(plan, host)).done;
host.dispose();

console.log(result.status, result.state.outputs['s.out']); // succeeded 5
```

Nothing is granted unless `permissions` says so.

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

FSL-1.1-ALv2 (Functional Source License), which is source-available rather than open source. Each version becomes Apache-2.0 two years after it is released. See `LICENSE` and `NOTICE`.

Initfinity is a trademark of Magos Holdings, LLC.
