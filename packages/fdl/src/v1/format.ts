// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic } from '../types.js';
import { parseFlowFdl, type FlowParseOptions, type FlowParseResult } from './parse.js';
import { writeFlowFdl, type FlowWriteOptions } from './write.js';

export interface FlowFormatResult {
  text: string;
  changed: boolean;
  diagnostics: Diagnostic[];
  /** False when the input has errors; `text` is then the input unchanged. */
  ok: boolean;
  parsed: FlowParseResult;
}

export interface FlowFormatOptions extends Pick<FlowWriteOptions, 'fieldOrder'> {
  parse?: FlowParseOptions;
  /** Drop the layout block so moves do not show up in diffs. */
  stripLayout?: boolean;
}

/** Rewrites FDL into canonical form. Comments stay attached to the node or edge that follows them. */
export function formatFlowFdl(source: string, options: FlowFormatOptions = {}): FlowFormatResult {
  const parsed = parseFlowFdl(source, options.parse);
  if (!parsed.ok) return { text: source, changed: false, diagnostics: parsed.diagnostics, ok: false, parsed };
  const flow = options.stripLayout ? { ...parsed.flow, layout: undefined } : parsed.flow;
  const w = writeFlowFdl(flow, { canonical: true, fieldOrder: options.fieldOrder, meta: parsed.meta });
  return { text: w.text, changed: w.text !== source, diagnostics: [...parsed.diagnostics, ...w.diagnostics], ok: true, parsed };
}
