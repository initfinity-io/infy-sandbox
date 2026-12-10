# @initfinity/flow-schema

TypeScript types, JSON Schema and structural validation for the `initfinity.flow/1` format. No runtime dependency.

```sh
npm install @initfinity/flow-schema
```

```js
import { validateFlow } from '@initfinity/flow-schema';

const { flow, diagnostics } = validateFlow({
  format: 'initfinity.flow/1',
  id: 'hello',
  name: 'Hello',
  nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 'hello' } }],
  edges: [],
});
```

The JSON Schema is exported as `@initfinity/flow-schema/flow.schema.json` for editors and other languages.

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

Apache-2.0; see `LICENSE` and `NOTICE`.

Initfinity is a trademark of Magos Holdings, LLC.
