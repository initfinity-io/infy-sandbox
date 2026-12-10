# @initfinity/client

A typed client for the Initfinity cloud API (`/api/cli/v1`). The types are generated from the API's OpenAPI document (`openapi.json`, also served at `/api/cli/v1/openapi.json`), so a wrong path, a missing `If-Match` header or a misspelled body field is a compile error.

```ts
import { createClient, ApiError } from '@initfinity/client';

const api = createClient({ baseUrl: 'https://initfinity.io', token: process.env.INITFINITY_TOKEN });

const { data } = await api.request('get', '/flows', { params: { query: { limit: 10 } } });
for (const flow of data.flows) console.log(flow.id, flow.name);

try {
  await api.request('put', '/flows/{id}', {
    params: { path: { id }, header: { 'If-Match': etag } },
    body: { name: 'Renamed' },
  });
} catch (err) {
  if (err instanceof ApiError && err.code === 'precondition_failed') console.log('Someone else changed it');
}
```

- Failures throw `ApiError` (`kind`, `status`, `code`, `message`, `requestId`). Pass `lenient: true` to get error answers back instead.
- `idempotencyKey` sends `Idempotency-Key` and retries a lost connection or a 5xx up to two more times with the same key.
- Redirects are refused, so a token is only ever sent to the address you chose. The token is never logged.
- Works anywhere with `fetch` (Node 22+, browsers, Workers); pass your own with the `fetch` option.

`openapi.json` and `src/schema.ts` are generated from the server's API description; do not edit them by hand. Tests fail if either file is stale.
