// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** Strings for `run`, keyed so a locale table can replace them. English is the source. */
const EN = {
  'run.notFlow': 'Expected a flow in the initfinity.flow/1 format (JSON, or FDL 1).',
  'run.noTrigger': 'The flow has no trigger named {id} (triggers: {have}).',
  'run.badInputs': 'The run inputs do not fit the flow: {problems}.',
  'run.badJson': 'The file is not valid JSON.',
  'run.permission': 'This flow needs permissions that were not granted: {codes}. Re-run with the matching --allow flag, or review the declaration first.',
  'run.invalid': 'The flow did not compile: {codes}.',
  'run.noRunToResume': 'No stored run named {id} in {dir}.',
  'run.resumeNeedsId': '--resume needs --run-id.',
  'run.suspended': 'The run is waiting on {awaiting}. Answer it with: infy run {file} --resume --run-id {id} --answer {first} --answer-value <json>',
  'eval.badJson': 'An eval file is JSON ({"format": "initfinity.eval/1", ...}); the flow it names can be FDL, JSON or FLOB.',
  'eval.notEval': 'Expected an eval file: {"format": "initfinity.eval/1", "flow": path, "cases": [...]}.',
  'eval.needsLive': 'Some cases have no recording for the current flow. Run once with --live to record them.',
  'eval.needsJudge': 'The judge scorer needs a model. Set INFY_LLM_MODEL and INFY_LLM_KEY, plus INFY_LLM_BASE_URL for an OpenAI-compatible server, or INFY_LLM_PROVIDER=anthropic.',
  'llm.needsAccount': 'The platform model needs your Initfinity account or a model server. Sign in with `infy login` (approve the ai:use scope), or set INFY_LLM_BASE_URL and INFY_LLM_MODEL.',
  'llm.needsScope': 'Your saved sign-in does not include the ai:use scope, which model calls on your account need. Run `infy login --scope ai:use` to add it.',
  'llm.partial': '{set} is set but {missing} is not. A model server needs both (INFY_LLM_PROVIDER=anthropic needs only INFY_LLM_MODEL and INFY_LLM_KEY).',
  'llm.noCredential': 'The credential "{name}" is not set. Set the environment variable {variable} to its value.',
  'bundle.written': 'Wrote {file} ({hash}).',
  'build.drift': 'The output was edited by hand or the builder changed without a rebuild. Re-run with --force to overwrite.',
  'build.noSource': 'No builder source at {file}.',
  'test.noTest': 'No test recorded at {file}. Record one with --record.',
  'test.exists': 'A test already exists at {file}. Use --update to re-record it.',
  'test.review': 'The flow changed since this test was recorded. Review the difference and run with --update.',
  'test.updateDeclined': 'The recording was not changed.',
} as const;

export type MessageKey = keyof typeof EN;

export function msg(key: MessageKey, params: Record<string, string | number> = {}): string {
  return EN[key].replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));
}
