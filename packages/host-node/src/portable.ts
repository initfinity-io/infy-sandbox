// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
// The parts of the host that run anywhere (Node, browsers, workers): nothing here imports `node:*`.
// Hosts for other places build on this entry.
export { systemClock } from './clock.js';
export { memoryCache } from './cache.js';
export { runQuickJs, runQuickJsCore, hostCallFor, type HostCall, type QuickJsJob, type QuickJsOptions } from './quickjs.js';
export { base64ToBytes, bytesToBase64, bytesToHex, hexToBytes } from './bytes.js';
export { McpError, pinTools, pinnedDeclaration, schemaHash, type McpClient, type McpOptions, type McpResult, type McpServerSpec, type McpTool } from './mcp.js';
export { pollJob, RemoteError, type RemoteAdapter, type RemoteOptions, type RemoteRequest, type RemoteStatus } from './remote.js';
export type { LlmMessage, LlmProvider, LlmRequest, LlmResult, LlmTool, LlmToolCall } from './llm.js';
export type { RunStore } from './store.js';
export { createHost, runFlow, type HostCoreOptions, type NodeHost, type NodeImpl, type RunFlowOptions } from './core.js';
