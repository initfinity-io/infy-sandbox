# @initfinity/catalog

The Initfinity node catalog: names, descriptions, fields and ports of node types, with the schema to validate it. Metadata only; it contains no node code.

```sh
npm install @initfinity/catalog
```

```js
import { parseCatalog } from '@initfinity/catalog';
import data from '@initfinity/catalog/data/catalog.json' with { type: 'json' };

const result = parseCatalog(data);
if (result.ok) console.log(result.catalog.nodes.map((n) => n.typeKey));
```

`data/catalog.de.json` has the German text.

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

The code is Apache-2.0 (`LICENSE`, `NOTICE`). The files in `data/` are under the Initfinity Catalog Data License (`DATA-LICENSE`).

Initfinity is a trademark of Magos Holdings, LLC.
