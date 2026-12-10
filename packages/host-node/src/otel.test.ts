// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import type { TraceRecord } from '@initfinity/runtime';
import { ATTR, exportOtlp, otlpBody, toSpans, traceIdOf, planLookups } from './otel.js';

const rec = (over: Partial<TraceRecord>): TraceRecord => ({ activation: 'a@0.0', nodeId: 'a', type: 'std.const', version: 1, hash: 'sha256:h', wave: 0, iteration: [0], status: 'succeeded', inputs: { bytes: 0 }, outputs: { bytes: 0 }, logs: [], startedAt: 1000, durationMs: 5, executor: 'inline', ...over });

describe('otel mapping', () => {
  it('one root span per run and one child per activation with the pinned attributes', () => {
    const s = toSpans([rec({}), rec({ activation: 'b@0.0', nodeId: 'b', startedAt: 1010, durationMs: 20, wave: 1, cached: true })], { runId: 'r1' });
    expect(s.map((x) => x.name)).toEqual(['infy.run', 'infy.node std.const', 'infy.node std.const']);
    expect(s[0]).toMatchObject({ startMs: 1000, endMs: 1030, attributes: { [ATTR.runId]: 'r1' } });
    expect(s[2]).toMatchObject({ parentSpanId: s[0]!.spanId, attributes: { [ATTR.nodeId]: 'b', [ATTR.wave]: 1, [ATTR.iteration]: '0', [ATTR.status]: 'succeeded', [ATTR.packHash]: 'sha256:h', [ATTR.cached]: true } });
    expect(new Set(s.map((x) => x.traceId))).toEqual(new Set([traceIdOf('r1')]));
  });
  it('is deterministic, and a subflow child hangs under its parent activation', () => {
    const rs = [rec({ activation: 's@0.0', nodeId: 's' }), rec({ activation: 's@0.0/c@0.0', nodeId: 'c', parent: 's@0.0' })];
    expect(toSpans(rs, { runId: 'r' })).toEqual(toSpans(rs, { runId: 'r' }));
    const s = toSpans(rs, { runId: 'r' });
    expect(s[2]!.parentSpanId).toBe(s[1]!.spanId);
  });
  it('llm and mcp activations get a client span following the GenAI and MCP names; content is not read', () => {
    const s = toSpans([rec({ type: 'std.llm' }), rec({ activation: 'm@0.0', nodeId: 'm', type: 'std.mcp.call' })], { runId: 'r', llm: () => ({ model: 'm1', inputTokens: 10, outputTokens: 4 }), mcpTool: () => 'echo' });
    const g = s.find((x) => x.name === 'chat m1')!;
    expect(g).toMatchObject({ kind: 'client', attributes: { 'gen_ai.operation.name': 'chat', 'gen_ai.request.model': 'm1', 'gen_ai.usage.input_tokens': 10, 'gen_ai.usage.output_tokens': 4 } });
    expect(s.find((x) => x.name === 'tools/call echo')).toMatchObject({ kind: 'client', attributes: { 'mcp.method.name': 'tools/call', 'gen_ai.tool.name': 'echo', 'gen_ai.operation.name': 'execute_tool' } });
    expect(JSON.stringify(s)).not.toContain('inputs');
  });
  it('failed runs mark error status, suspension is an event, a resume links to the original', () => {
    const s = toSpans([rec({ status: 'failed', error: { code: 'IF2001', message: 'boom' } }), rec({ activation: 'q@0.0', nodeId: 'q', status: 'suspended' })], { runId: 'r', resumedFrom: { traceId: 't', spanId: 'p' } });
    expect(s[0]).toMatchObject({ error: 'run failed', links: [{ traceId: 't', spanId: 'p' }] });
    expect(s[1]).toMatchObject({ error: 'boom', attributes: { [ATTR.errorCode]: 'IF2001' } });
    expect(s[2]!.events.map((e) => e.name)).toEqual(['infy.suspended']);
  });
  it('encodes OTLP JSON and honors the standard variables', async () => {
    const spans = toSpans([rec({})], { runId: 'r' });
    const body = otlpBody(spans) as { resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<{ kind: number; status: { code: number } }> }> }> };
    expect(body.resourceSpans[0]!.scopeSpans[0]!.spans[0]).toMatchObject({ kind: 1, status: { code: 1 } });
    const sent: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetch = async (url: string, init: { headers: Record<string, string> }) => { sent.push({ url, headers: init.headers }); return { ok: true }; };
    expect(await exportOtlp(spans, { env: {}, fetch })).toBe(false);
    expect(await exportOtlp(spans, { env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.example.test/', OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Bearer x' }, fetch })).toBe(true);
    expect(sent[0]).toMatchObject({ url: 'https://otel.example.test/v1/traces', headers: { authorization: 'Bearer x' } });
    await exportOtlp(spans, { env: { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://t.example.test/x', OTEL_EXPORTER_OTLP_ENDPOINT: 'https://ignored' }, fetch });
    expect(sent[1]!.url).toBe('https://t.example.test/x');
  });
});

describe('planLookups', () => {
  it('reads model and tool from the plan node config', () => {
    const plan = { nodes: [{ id: 'l', config: { model: 'm9' } }, { id: 'm', config: { tool: 'echo' } }] } as never;
    const { llm, mcpTool } = planLookups(plan);
    expect(llm!({ nodeId: 'l' } as never)).toEqual({ model: 'm9' });
    expect(mcpTool!({ nodeId: 'm' } as never)).toBe('echo');
    expect(llm!({ nodeId: 'x' } as never)).toBeUndefined();
  });
});
