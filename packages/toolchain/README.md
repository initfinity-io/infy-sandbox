# @initfinity/toolchain

Build, check, test, and bundle tools for Initfinity flow projects. The `initfinity` command line is built on it.

```sh
npm install @initfinity/toolchain @initfinity/nodes-std
```

```js
import { createBundle } from '@initfinity/toolchain';
import { stdRegistry } from '@initfinity/nodes-std';

const flow = {
  format: 'initfinity.flow/1',
  id: 'hello',
  name: 'Hello',
  nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 'hello' } }],
  edges: [],
};

const { bundle, hash, diagnostics } = createBundle(flow, stdRegistry());
console.log(hash, bundle?.declaration, diagnostics);
```

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

FSL-1.1-ALv2 (Functional Source License), which is source-available rather than open source. Each version becomes Apache-2.0 two years after it is released. See `LICENSE` and `NOTICE`.

Initfinity is a trademark of Magos Holdings, LLC.
