// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createNodeHost, pinTools, runFlow, type McpClient } from '@initfinity/host-node';
import { compile, type Permissions } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const perms: Permissions = { net: {}, fs: false, env: false, exec: false, code: true, secrets: false, caps: ['llm'] };
const recipe = (name: string) => JSON.parse(readFileSync(new URL(`../recipes/${name}.json`, import.meta.url), 'utf8')) as object;

describe('recipe: refine loop', () => {
  it('loops until the model says DONE, feeding each draft back', async () => {
    const prompts: string[] = [];
    const replies = ['first draft', 'better draft', 'final draft DONE'];
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, llm: { complete: async (req) => { prompts.push(req.messages.at(-1)!.content); return { text: replies[prompts.length - 1]! }; } } });
    const c = compile(recipe('refine-loop') as never, stdRegistry(), nh.info);
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const r = await (await runFlow(c.plan!, nh, { inputs: { task: 'Write a haiku' } })).done;
    nh.dispose();
    expect(r.status).toBe('succeeded');
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toBe('Write a haiku');
    expect(prompts[2]).toContain('better draft');
    expect(r.state.outputs['stop.then']).toBe('final draft');
  });

  it('stops with loop-limit when the model never finishes', async () => {
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, llm: { complete: async () => ({ text: 'still going' }) } });
    const c = compile(recipe('refine-loop') as never, stdRegistry(), nh.info);
    const r = await (await runFlow(c.plan!, nh, { inputs: { task: 'x' }, limits: { loopIterations: 4 } })).done;
    nh.dispose();
    expect(r.status).toBe('failed');
    expect(r.error?.slug).toBe('loop-limit');
  });
});

describe('recipe: tool loop', () => {
  const mcpPerms: Permissions = { ...perms, net: {}, secrets: true, caps: ['llm', 'mcp'], mcp: ['tools'] } as Permissions;
  const setup = () => {
    const searched: unknown[] = [];
    const connect = async (): Promise<McpClient> => ({
      async listTools() { return [{ name: 'search', description: 'Search the docs.', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } as never }]; },
      async callTool(_name, args) { searched.push(args); return { content: [{ type: 'text', text: 'found: ' + String((args as { q: string }).q) }], isError: false } as never; },
    });
    return { searched, connect };
  };
  it('lets the model call the tool with its own arguments, then answers', async () => {
    const { searched, connect } = setup();
    const turns: Array<{ messages: Array<{ role: string }>; tools?: unknown[] }> = [];
    const llm = { complete: async (req: never) => {
      turns.push(req);
      return turns.length === 1 ? { text: '', toolCalls: [{ id: 'c1', name: 'search', args: { q: 'loops' } }] } : { text: 'Loops use a loop edge.' };
    } };
    const c = compile(recipe('tool-loop') as never, stdRegistry(), createNodeHost({ nodes: stdImpls(), permissions: mcpPerms, llm, mcp: { connect } }).info);
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const pins = await pinTools(c.plan!, connect);
    const nh = createNodeHost({ nodes: stdImpls(), permissions: mcpPerms, llm, mcp: { connect, pins } });
    const r = await (await runFlow(c.plan!, nh, { inputs: { task: 'How do loops work?' } })).done;
    nh.dispose();
    expect(r.status).toBe('succeeded');
    expect(searched).toEqual([{ q: 'loops' }]);
    expect(turns).toHaveLength(2);
    expect(turns[0]!.tools).toHaveLength(1);
    expect(turns[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(r.state.outputs['done.then']).toBe('Loops use a loop edge.');
  });
  it('runs every call in a turn before asking the model again, and answers an unknown tool with an error message', async () => {
    const { searched, connect } = setup();
    const turns: Array<{ messages: Array<{ role: string; toolCallId?: string; content?: string }> }> = [];
    const llm = { complete: async (req: never) => {
      turns.push(req);
      return turns.length === 1
        ? { text: '', toolCalls: [{ id: 'a', name: 'search', args: { q: 'one' } }, { id: 'b', name: 'nope', args: {} }, { id: 'c', name: 'search', args: { q: 'two' } }] }
        : { text: 'Done.' };
    } };
    const c = compile(recipe('tool-loop') as never, stdRegistry(), createNodeHost({ nodes: stdImpls(), permissions: mcpPerms, llm, mcp: { connect } }).info);
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const pins = await pinTools(c.plan!, connect);
    const nh = createNodeHost({ nodes: stdImpls(), permissions: mcpPerms, llm, mcp: { connect, pins } });
    const r = await (await runFlow(c.plan!, nh, { inputs: { task: 'go' } })).done;
    nh.dispose();
    expect(r.status).toBe('succeeded');
    expect(searched).toEqual([{ q: 'one' }, { q: 'two' }]);
    expect(turns).toHaveLength(2);
    expect(turns[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'tool', 'tool']);
    expect(turns[1]!.messages.slice(2).map((m) => m.toolCallId)).toEqual(['a', 'b', 'c']);
    expect(turns[1]!.messages[3]!.content).toBe('No tool named nope is available.');
    expect(r.state.outputs['done.then']).toBe('Done.');
  });
  it('answers straight away when the model makes no tool call, and runs the tool zero times', async () => {
    const { searched, connect } = setup();
    const llm = { complete: async () => ({ text: 'No tool needed.' }) };
    const c = compile(recipe('tool-loop') as never, stdRegistry(), createNodeHost({ nodes: stdImpls(), permissions: mcpPerms, llm, mcp: { connect } }).info);
    const pins = await pinTools(c.plan!, connect);
    const nh = createNodeHost({ nodes: stdImpls(), permissions: mcpPerms, llm, mcp: { connect, pins } });
    const r = await (await runFlow(c.plan!, nh, { inputs: { task: 'hi' } })).done;
    nh.dispose();
    expect(r.status).toBe('succeeded');
    expect(searched).toEqual([]);
    expect(r.state.outputs['done.then']).toBe('No tool needed.');
  });
});
