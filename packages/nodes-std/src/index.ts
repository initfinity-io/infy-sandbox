// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { NodeDefinition } from '@initfinity/node-api';
import { hashJson, subflowPorts, type Registry, type ResolvedType } from '@initfinity/runtime';
import { subflow, fsNode, kv, currencyRates, dnsLookup, timeSun, timeZone, arrayItem, gate, jwtDecode, jwtSign, jwtVerify, validate, mathExpr, timeElapsed, dfCast, dfConcat, dfDerive, dfDescribe, dfFillNull, dfFilter, dfFromJson, dfGroupby, dfJoin, dfPivot, dfRename, dfSelect, dfSlice, dfSort, dfToCsv, dfUnique, dfUnpivot, aesDecrypt, aesEncrypt, hmacSign, hmacVerify, choose, counter, dateFormat, log, random, variable, interval, arrayEdit, arrayFilter, arrayJoin, compare, csvParse, jsonPath, logic, objectEntries, objectMerge, objectWrap, regexMatch, regexReplace, textTransform, urlParse, CODE_SOURCE, codeNode, codePorts, linkPreview, rss, delay, llm, llmCheck, llmNeeds, cryptoHash, cryptoUuid, timeNow, remoteCall, mcpCall, approve, ask, constant, first, http, ifNode, json, math, merge, stateGet, stateSet, template } from './nodes/index.js';

export const PACKAGE = '@initfinity/nodes-std';
export { chatRequestBody, readChatReply, type ChatReply, type ChatRequest, codePorts, declaredPorts, FIXED_HOSTS, readPath, type LlmCapability, type McpCallResult, type McpCapability, type RemoteCapability } from './nodes/index.js';

/** The headless standard nodes, namespaced `std.<type>`. */
export const stdNodes: NodeDefinition[] = [constant, ifNode, first, merge, math, json, template, stateGet, stateSet, http, approve, ask, mcpCall, remoteCall, timeNow, cryptoHash, cryptoUuid, llm, delay, codeNode, interval, arrayEdit, arrayFilter, arrayJoin, compare, csvParse, jsonPath, logic, objectEntries, objectMerge, objectWrap, regexMatch, regexReplace, textTransform, urlParse, rss, linkPreview, log, random, dateFormat, counter, variable, choose, hmacSign, hmacVerify, aesEncrypt, aesDecrypt, subflow, kv, fsNode, currencyRates, dnsLookup, timeZone, timeSun, jwtDecode, jwtSign, jwtVerify, validate, gate, arrayItem, mathExpr, timeElapsed, dfCast, dfConcat, dfDerive, dfDescribe, dfFillNull, dfFilter, dfFromJson, dfGroupby, dfJoin, dfPivot, dfRename, dfSelect, dfSlice, dfSort, dfToCsv, dfUnique, dfUnpivot] as unknown as NodeDefinition[];

const typeId = (d: NodeDefinition): string => `std.${d.type}`;

/** Implementations keyed by type id, ready for `createNodeHost({ nodes })`. */
export function stdImpls(): { [type: string]: { executor: 'inline'; def: NodeDefinition } | { executor: 'quickjs'; code: string } } {
  return Object.fromEntries(stdNodes.map((d) => [typeId(d), d === (codeNode as unknown as NodeDefinition) ? { executor: 'quickjs' as const, code: CODE_SOURCE } : { executor: 'inline' as const, def: { ...d, type: typeId(d) } }]));
}

/** Registry over the std nodes for `compile`. Type hashes cover the manifest. */
export function stdRegistry(): Registry {
  const byType = new Map<string, ResolvedType>();
  for (const d of stdNodes) {
    const { run: _run, ...manifest } = { ...d, type: typeId(d) };
    const sandboxed = d === (codeNode as unknown as NodeDefinition);
    const isSubflow = d === (subflow as unknown as NodeDefinition);
    byType.set(typeId(d), { manifest, hash: hashJson((sandboxed ? { manifest, code: CODE_SOURCE } : manifest) as never), executor: sandboxed ? 'quickjs' : 'inline', ...(sandboxed ? { ports: codePorts as never } : {}), ...(isSubflow ? { subflow: true, ports: subflowPorts as never } : {}), ...(d === (llm as unknown as NodeDefinition) ? { check: llmCheck as never, needsFor: llmNeeds as never, effects: ['http', 'llm'] } : {}) });
  }
  return { resolve: (t) => byType.get(t), keys: () => [...byType.keys()] };
}
export { stdLooks, type NodeLook } from './looks.js';
