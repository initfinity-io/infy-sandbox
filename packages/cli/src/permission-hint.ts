// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** How the command line grants each permission the runtime can ask for. The runtime names the permission; each host says how to grant it. */
const FLAGS: { [grant: string]: string } = {
  net: '--allow-net <host>', fs: '--allow-fs <path>', env: '--allow-env', exec: '--allow-mcp <server> (for a stdio MCP server)', code: '--allow-code', 'cap:llm': '--allow-llm', 'cap:mcp': '--allow-mcp <server>', secrets: 'an INFY_CRED_<NAME> environment variable per credential',
};

/** The message with the flag that would allow it, when the CLI has one. */
export function withGrantHint(message: string, grant: unknown): string {
  const flag = typeof grant === 'string' ? FLAGS[grant] : undefined;
  return flag ? `${message} Allow it with ${flag}.` : message;
}
