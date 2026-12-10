import { readFileSync } from 'node:fs';
import openapiTS, { astToString } from 'openapi-typescript';

const HEADER = '// Generated from openapi.json by `pnpm --filter @initfinity/client generate`. Do not edit by hand.\n';

/** The text of src/schema.ts for the current openapi.json. */
export async function render() {
  const spec = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
  const ast = await openapiTS(spec, { alphabetize: true });
  return HEADER + astToString(ast);
}
