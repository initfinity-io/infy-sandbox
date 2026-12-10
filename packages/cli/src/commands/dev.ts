// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod/v4';
import { checkV1, type V1Diagnostic } from '../check-v1.js';
import { defineCommand } from '../define.js';
import { armCron } from '../dev/cron.js';
import { startDevServer } from '../dev/server.js';
import { loadFlowV1, readFlowText } from '../v1-flow.js';
import { withModules } from '../modules-v1.js';
import { localHostOptions } from '../local-host.js';

const output = z.object({ url: z.string(), runs: z.number(), reloads: z.number() });

interface RunView { id: string; trigger: string; status: string; outputs: unknown; awaiting?: string[]; error?: unknown; trace?: unknown[] }

export default defineCommand({
  path: ['dev'],
  summary: 'Watch a flow, re-check it on every save and serve a local page to fire its triggers',
  description: 'Checks the flow now and after every change, and serves a page on 127.0.0.1 (token in the printed URL) to fire its triggers, see each run with its trace and answer approvals. Triggers use the same concurrency and idempotency rules as hosted runs. Cron triggers fire on their schedule in their time zone while this runs, and can also be fired from the page. Runs are stored under .infy/runs. Model nodes follow the same rules as `run` (--allow-llm, INFY_LLM_*, INFY_CRED_*, the signed-in account). Stop with Ctrl+C.',
  keywords: ['watch', 'serve', 'local', 'trigger', 'simulate', 'ui', 'debug'],
  examples: [{ cmd: 'initfinity dev flows/hello.json --once', why: 'Check the flow and print the page address, then stop' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file (initfinity.flow/1 as JSON, or FDL 1)' }),
    port: z.number().int().min(0).max(65535).default(0).meta({ description: 'Port on 127.0.0.1 (0 picks a free one)' }),
    once: z.boolean().default(false).meta({ description: 'Check once, print the page address and stop' }),
    debounce: z.number().int().min(0).default(150).meta({ description: 'Milliseconds to wait after a change before re-checking' }),
    allowNet: z.array(z.string()).default([]).meta({ description: 'Host the flow may reach (repeatable)' }),
    allowFs: z.array(z.string()).default([]).meta({ description: 'Path the flow may read and write (repeatable)' }),
    allowMcp: z.array(z.string()).default([]).meta({ description: 'MCP server the flow may call, by its name in mcpServers (repeatable; a stdio server runs as a program on this machine)' }),
    allowLlm: z.boolean().default(false).meta({ description: 'Let model nodes without their own key call the platform model: the server named by INFY_LLM_BASE_URL and INFY_LLM_MODEL, else your signed-in account (needs the ai:use scope)' }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'write',
  idempotent: false,
  silent: true,
  untrusted: [],
  async handler(input, ctx) {
    const [rt, std, hostPkg] = await Promise.all([import('@initfinity/runtime'), import('@initfinity/nodes-std'), import('@initfinity/host-node')]);
    const write = ctx.stdio?.write ?? ctx.log;
    const nodes = std.stdImpls() as Record<string, unknown>;
    const nh = hostPkg.createNodeHost({
      nodes: nodes as never,
      ...localHostOptions(input, ctx as never, hostPkg),
    });
    const store = (ctx.runStore as ReturnType<typeof hostPkg.fileRunStore> | undefined) ?? hostPkg.fileRunStore(path.join(ctx.cwd, '.infy', 'runs'));
    const abs = path.resolve(ctx.cwd, input.file);
    const runs = new Map<string, RunView>();
    let seq = 0;
    let reloads = 0;
    let diagnostics: V1Diagnostic[] = [];
    let current: { flow: Awaited<ReturnType<typeof loadFlowV1>>['flow']; plan: NonNullable<ReturnType<typeof rt.compile>['plan']>; dispatcher: ReturnType<typeof rt.createDispatcher> } | undefined;
    const live = new Map<string, { cancel(): void }>();
    let stopCron: () => void = () => undefined;

    const finishView = (view: RunView, r: { status: string; state: { outputs: unknown }; awaiting?: string[]; error?: unknown; trace: unknown[] }) => {
      view.status = r.status; view.outputs = r.state.outputs; view.awaiting = r.awaiting; view.error = r.error; view.trace = r.trace;
    };
    const launch = async (runId: string, trigger: string, plan: NonNullable<typeof current>['plan'], inputs: Record<string, never>, extra: object = {}) => {
      const view: RunView = runs.get(runId) ?? { id: runId, trigger, status: 'running', outputs: {} };
      view.status = 'running';
      runs.set(runId, view);
      const handle = await hostPkg.runFlow(plan, nh, { runId, store, ...(Object.keys(inputs).length ? { inputs } : {}), ...extra });
      live.set(runId, handle);
      const done = handle.done.then((r) => { finishView(view, r); live.delete(runId); }, () => { view.status = 'failed'; live.delete(runId); });
      return { cancel: () => handle.cancel(), done };
    };

    const reload = async (): Promise<void> => {
      reloads++;
      try {
        const loaded = await loadFlowV1(ctx, input.file);
        const flowText = await readFlowText(ctx, abs);
        const checked = await checkV1(flowText.text, flowText.ext, false);
        diagnostics = checked.diagnostics;
        const modules = withModules(rt, loaded.flow as never, std.stdRegistry(), nodes);
        const compiled = rt.compile(loaded.flow, modules.registry, nh.info);
        diagnostics = [...diagnostics, ...modules.diagnostics.map((d) => ({ severity: 'error' as const, code: d.code, message: d.message, line: 1, column: 1 }))];
        if (!compiled.plan) { current = undefined; diagnostics = [...diagnostics, ...compiled.diagnostics.filter((d) => d.severity === 'error').map((d) => ({ severity: 'error' as const, code: d.code, message: d.message, line: 1, column: 1 }))]; return; }
        const plan = compiled.plan;
        const dispatcher = rt.createDispatcher({
          triggers: (loaded.flow.triggers ?? []) as never, now: () => ctx.now?.() ?? Date.now(),
          start: (t, payload) => {
            const id = `dev-${++seq}`;
            const inputs = rt.mapTriggerInput(t, payload) as Record<string, never>;
            let cancel = () => undefined as void;
            const started = launch(id, t.id, plan, inputs).then((h) => { cancel = h.cancel; return h.done; });
            return { cancel: () => cancel(), done: started };
          },
        });
        current = { flow: loaded.flow, plan, dispatcher };
        stopCron();
        stopCron = armCron((loaded.flow.triggers ?? []) as never, { now: () => ctx.now?.() ?? Date.now(), fire: (id, p) => void dispatcher.fire(id, p as never), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>), warn: write });
        diagnostics = [...diagnostics, ...dispatcher.diagnostics.map((d) => ({ severity: 'warning' as const, code: d.code, message: d.message, line: 1, column: 1 }))];
        write(diagnostics.some((d) => d.severity === 'error') ? `dev: ${diagnostics.filter((d) => d.severity === 'error').length} error(s); fix them and save` : 'dev: checked, no errors');
      } catch (e) {
        stopCron();
        current = undefined;
        diagnostics = [{ severity: 'error', code: 'load', message: e instanceof Error ? e.message : String(e), line: 1, column: 1 }];
        write(`dev: ${diagnostics[0]!.message}`);
      }
    };
    await reload();

    const token = randomBytes(18).toString('base64url');
    const server = await startDevServer({
      state: () => ({ file: input.file, diagnostics, triggers: (current?.flow.triggers ?? []).map((t) => ({ id: t.id, kind: t.kind })), runs: [...runs.values()].map(({ trace: _t, ...v }) => v) }),
      run: (id) => runs.get(id),
      fire: (id, payload) => {
        if (!current) return { status: 409, body: { error: 'The flow has errors; fix them and save.' } };
        if (!current.flow.triggers?.some((t) => t.id === id)) return { status: 404, body: { error: `No trigger named ${id}` } };
        return { status: 200, body: current.dispatcher.fire(id, (payload ?? {}) as never) };
      },
      answer: async (runId, activation, value) => {
        const view = runs.get(runId);
        if (!current || !view) return { status: 404, body: { error: 'No such run' } };
        if (view.status !== 'suspended') return { status: 409, body: { error: 'The run is not waiting' } };
        const h = await launch(runId, view.trigger, current.plan, {}, { resume: true, answer: { activation, answer: value } });
        await h.done;
        return { status: 200, body: runs.get(runId) };
      },
    }, { port: input.port, token });
    write(`dev: ${server.url}`);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = ctx.fs.watch?.(path.dirname(abs), (file) => {
      if (file !== abs) return;
      clearTimeout(timer);
      timer = setTimeout(() => void reload(), input.debounce);
    });
    if (!input.once) await new Promise<void>((resolve) => {
      if (ctx.signal?.aborted) resolve();
      ctx.signal?.addEventListener('abort', () => resolve(), { once: true });
    });
    clearTimeout(timer);
    stopCron();
    stop?.();
    for (const h of live.values()) h.cancel();
    await server.close();
    nh.dispose();
    return { url: server.url, runs: runs.size, reloads };
  },
  render: (d) => `dev stopped after ${d.runs} run(s), ${d.reloads} check(s)`,
});
