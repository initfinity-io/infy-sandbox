// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { sha256Hex, type Plan, type TraceRecord } from '@initfinity/runtime';

/** Trace to OpenTelemetry spans. Pure: the mapping and the OTLP/HTTP JSON body; sending takes an injected fetch. */
export type AttrValue = string | number | boolean;
export interface Span { traceId: string; spanId: string; parentSpanId?: string; name: string; kind: 'internal' | 'client'; startMs: number; endMs: number; attributes: { [k: string]: AttrValue }; events: Array<{ name: string; atMs: number }>; links: Array<{ traceId: string; spanId: string }>; error?: string }

/** Pinned attribute names. GenAI and MCP conventions follow the OpenTelemetry registry; both are still in development, so only these are used. */
export const ATTR = {
  runId: 'infy.run.id', nodeId: 'infy.node.id', wave: 'infy.wave', iteration: 'infy.iteration', status: 'infy.status', packHash: 'infy.pack.hash', cached: 'infy.cached', errorCode: 'infy.error.code',
  genAiOperation: 'gen_ai.operation.name', genAiModel: 'gen_ai.request.model', genAiInputTokens: 'gen_ai.usage.input_tokens', genAiOutputTokens: 'gen_ai.usage.output_tokens', genAiToolName: 'gen_ai.tool.name', mcpMethod: 'mcp.method.name',
} as const;

export interface SpanOptions {
  runId: string;
  /** Finds the model and token counts for an `llm` record; content is never read from the trace. */
  llm?: (r: TraceRecord) => { model?: string; inputTokens?: number; outputTokens?: number } | undefined;
  /** Finds the tool an `mcp.call` record called. */
  mcpTool?: (r: TraceRecord) => string | undefined;
  /** A resumed run links to the span of the run it continues. */
  resumedFrom?: { traceId: string; spanId: string };
}

const hex = (s: string, n: number): string => sha256Hex(s).slice('sha256:'.length, 'sha256:'.length + n);
export const traceIdOf = (runId: string): string => hex(`trace:${runId}`, 32);
const spanId = (runId: string, key: string): string => hex(`span:${runId}:${key}`, 16);

export function toSpans(records: readonly TraceRecord[], o: SpanOptions): Span[] {
  const traceId = traceIdOf(o.runId);
  const rootId = spanId(o.runId, 'run');
  const start = records.length ? Math.min(...records.map((r) => r.startedAt)) : 0;
  const end = records.length ? Math.max(...records.map((r) => r.startedAt + r.durationMs)) : 0;
  const failed = records.some((r) => r.status === 'failed');
  const spans: Span[] = [{ traceId, spanId: rootId, name: 'infy.run', kind: 'internal', startMs: start, endMs: end, attributes: { [ATTR.runId]: o.runId }, events: [], links: o.resumedFrom ? [o.resumedFrom] : [], ...(failed ? { error: 'run failed' } : {}) }];
  for (const r of records) {
    const id = spanId(o.runId, r.activation);
    const attributes: Span['attributes'] = { [ATTR.nodeId]: r.nodeId, [ATTR.wave]: r.wave, [ATTR.iteration]: r.iteration.join('.'), [ATTR.status]: r.status, [ATTR.packHash]: r.hash, ...(r.cached ? { [ATTR.cached]: true } : {}), ...(r.error ? { [ATTR.errorCode]: r.error.code } : {}) };
    spans.push({
      traceId, spanId: id, parentSpanId: r.parent ? spanId(o.runId, r.parent) : rootId, name: `infy.node ${r.type}`, kind: 'internal', startMs: r.startedAt, endMs: r.startedAt + r.durationMs, attributes,
      events: r.status === 'suspended' ? [{ name: 'infy.suspended', atMs: r.startedAt + r.durationMs }] : [], links: [], ...(r.status === 'failed' ? { error: r.error?.message ?? 'failed' } : {}),
    });
    const base = { traceId, parentSpanId: id, kind: 'client' as const, startMs: r.startedAt, endMs: r.startedAt + r.durationMs, events: [], links: [] };
    if (r.type === 'std.llm') {
      const d = o.llm?.(r);
      spans.push({ ...base, spanId: spanId(o.runId, `${r.activation}#genai`), name: d?.model ? `chat ${d.model}` : 'chat', attributes: {
        [ATTR.genAiOperation]: 'chat', ...(d?.model ? { [ATTR.genAiModel]: d.model } : {}),
        ...(d?.inputTokens !== undefined ? { [ATTR.genAiInputTokens]: d.inputTokens } : {}), ...(d?.outputTokens !== undefined ? { [ATTR.genAiOutputTokens]: d.outputTokens } : {}) } });
    } else if (r.type === 'std.mcp.call') {
      const tool = o.mcpTool?.(r);
      spans.push({ ...base, spanId: spanId(o.runId, `${r.activation}#mcp`), name: tool ? `tools/call ${tool}` : 'tools/call', attributes: { [ATTR.mcpMethod]: 'tools/call', [ATTR.genAiOperation]: 'execute_tool', ...(tool ? { [ATTR.genAiToolName]: tool } : {}) } });
    }
  }
  return spans;
}

const nano = (ms: number): string => `${Math.round(ms)}000000`;
const attr = (k: string, v: AttrValue) => ({ key: k, value: typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { boolValue: v } : Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v } });

/** The OTLP/HTTP JSON body for `POST /v1/traces`. */
export function otlpBody(spans: readonly Span[], service = 'initfinity'): unknown {
  return { resourceSpans: [{ resource: { attributes: [attr('service.name', service)] }, scopeSpans: [{ scope: { name: '@initfinity/host-node' }, spans: spans.map((s) => ({
    traceId: s.traceId, spanId: s.spanId, ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}), name: s.name, kind: s.kind === 'client' ? 3 : 1,
    startTimeUnixNano: nano(s.startMs), endTimeUnixNano: nano(s.endMs), attributes: Object.entries(s.attributes).map(([k, v]) => attr(k, v)),
    events: s.events.map((e) => ({ name: e.name, timeUnixNano: nano(e.atMs) })), links: s.links, status: s.error ? { code: 2, message: s.error } : { code: 1 },
  })) }] }] };
}

/** Sends spans to the endpoint named by the standard variables (`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, then `OTEL_EXPORTER_OTLP_ENDPOINT` + `/v1/traces`). Returns false when none is set. */
export async function exportOtlp(spans: readonly Span[], o: { env: { [k: string]: string | undefined }; fetch: (url: string, init: { method: string; headers: { [k: string]: string }; body: string }) => Promise<{ ok: boolean }> }): Promise<boolean> {
  const base = o.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const url = o.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? (base ? `${base.replace(/\/$/, '')}/v1/traces` : undefined);
  if (!url) return false;
  const headers: { [k: string]: string } = { 'content-type': 'application/json' };
  for (const pair of (o.env.OTEL_EXPORTER_OTLP_HEADERS ?? '').split(',').filter(Boolean)) { const i = pair.indexOf('='); if (i > 0) headers[pair.slice(0, i).trim().toLowerCase()] = pair.slice(i + 1).trim(); }
  return (await o.fetch(url, { method: 'POST', headers, body: JSON.stringify(otlpBody(spans, o.env.OTEL_SERVICE_NAME)) })).ok;
}

/** Lookups for `toSpans` read from the plan: the configured model and MCP tool of the node a record came from. Token counts are not in the trace, so none are reported. */
export function planLookups(plan: Plan): Pick<SpanOptions, 'llm' | 'mcpTool'> {
  const config = (r: TraceRecord) => plan.nodes.find((n) => n.id === r.nodeId)?.config as { model?: unknown; tool?: unknown } | undefined;
  return {
    llm: (r) => (typeof config(r)?.model === 'string' ? { model: config(r)!.model as string } : undefined),
    mcpTool: (r) => (typeof config(r)?.tool === 'string' ? (config(r)!.tool as string) : undefined),
  };
}
