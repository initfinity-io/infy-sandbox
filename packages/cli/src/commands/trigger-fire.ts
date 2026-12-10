// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import run from './run.js';

/** `trigger fire` is `run --on`: the same dispatcher mapping the hosted runtime uses, on this machine. */
export default defineCommand({
  path: ['trigger', 'fire'],
  summary: 'Fire one of a flow\'s triggers with a payload and run it locally',
  description: 'Maps the payload through the trigger\'s input mapping, exactly as the dispatcher does, and runs the flow. Output and exit codes match `run`.',
  keywords: ['webhook', 'cron', 'payload', 'simulate', 'event'],
  examples: [{ cmd: 'initfinity trigger fire flows/hooked.json hook --payload {}', why: 'Fire a trigger as the dispatcher would, then see the run' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file' }),
    trigger: z.string().meta({ positional: true, description: 'Trigger id' }),
    payload: z.string().optional().meta({ description: 'Trigger payload: JSON, or @file' }),
    runId: z.string().optional().meta({ description: 'Name of the run in .infy/runs' }),
    allowNet: z.array(z.string()).default([]).meta({ description: 'Host the flow may reach (repeatable)' }),
    allowFs: z.array(z.string()).default([]).meta({ description: 'Path the flow may read and write (repeatable)' }),
  }),
  output: run.output,
  errors: run.errors,
  scopes: [],
  effect: 'write',
  idempotent: false,
  untrusted: run.untrusted,
  exitCode: run.exitCode,
  handler: (input, ctx) => run.handler({ file: input.file, on: input.trigger, payload: input.payload, runId: input.runId, resume: false, allowNet: input.allowNet, allowFs: input.allowFs } as never, ctx),
  render: run.render,
});
