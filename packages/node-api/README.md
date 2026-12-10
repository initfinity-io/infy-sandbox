# @initfinity/node-api

What a node author imports: `defineNode`, the `port` and `field` builders, `NodeError` and the `ctx` types.

```sh
npm install @initfinity/node-api
```

```js
import { defineNode, port, field } from '@initfinity/node-api';

export default defineNode({
  type: 'double',
  version: 1,
  inputs: { value: port.number() },
  outputs: { out: port.number() },
  config: { times: field.number({ default: 2 }) },
  run: ({ value }, ctx) => ({ out: value * ctx.config.times }),
});
```

A node reaches the network, files or credentials only through `ctx`, and only when it declares them in `needs`. The pack format and registry protocol are in `PACKS.md`, which ships with this package.

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

Apache-2.0; see `LICENSE` and `NOTICE`.

Initfinity is a trademark of Magos Holdings, LLC.
