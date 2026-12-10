# @initfinity/fdl

Reader, writer and formatter for FDL 1 (text) and FLOB 1 (binary), the two compact forms of an `initfinity.flow/1` flow. It has no engine dependency.

```sh
npm install @initfinity/fdl
```

```js
import { parseFlowFdl, writeFlowFdl, encodeFlowFlob, decodeFlowFlob } from '@initfinity/fdl';

const source = `#fdl 1
flow "Sum" id=sum
a(std.const) value=2
b(std.const) value=3
s(std.math) op=add

a.out -> s.a
b.out -> s.b
`;

const { ok, flow, diagnostics } = parseFlowFdl(source);
if (!ok) throw new Error(diagnostics.map((d) => d.message).join('\n'));

const text = writeFlowFdl(flow).text;                          // back to FDL
const same = await decodeFlowFlob(await encodeFlowFlob(flow)); // through the binary form
```

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

Apache-2.0; see `LICENSE` and `NOTICE`.

Initfinity is a trademark of Magos Holdings, LLC.
