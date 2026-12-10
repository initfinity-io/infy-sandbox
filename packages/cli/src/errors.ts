// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/**
 * One table of error codes. It feeds exit codes, `explain`, the docs error page and the registry's `errors`
 * lists, so a code cannot be used without being documented.
 */
export interface ErrorInfo {
  /** Process exit code: 1 generic, 2 usage, 3 validation found problems, 4 auth, 5 not found, 6 conflict, 7 rate limited, 8 network. */
  exit: number;
  summary: string;
  /** What the user can do next. Shown as the hint when the thrower gives none. */
  hint: string;
}

export const ERROR_TABLE = {
  USAGE_UNKNOWN_COMMAND: { exit: 2, summary: 'Unknown command', hint: 'Run `initfinity --help` to list commands.' },
  USAGE_UNKNOWN_FLAG: { exit: 2, summary: 'Unknown option', hint: 'Run the command with --help to list its options.' },
  USAGE_MISSING_VALUE: { exit: 2, summary: 'Option needs a value', hint: 'Pass the value after the option, for example --format json.' },
  USAGE_INVALID_VALUE: { exit: 2, summary: 'Invalid option value', hint: 'Run the command with --help to see the allowed values.' },
  USAGE_MISSING_ARGUMENT: { exit: 2, summary: 'Missing required argument', hint: 'Run the command with --help to see required arguments.' },
  USAGE_TOO_MANY_ARGUMENTS: { exit: 2, summary: 'Too many positional arguments', hint: 'Run the command with --help to see its arguments.' },
  FDL_PARSE: { exit: 3, summary: 'A flow file could not be parsed', hint: 'Run `initfinity check <file>` for line and column details.' },
  FDL_UNKNOWN_NODE_TYPE: { exit: 3, summary: 'Unknown node type', hint: 'Run `initfinity nodes search <word>` to find the right type.' },
  CONFIG_INVALID: { exit: 1, summary: 'A configuration file is invalid', hint: 'Fix the file named in the message; `initfinity docs get config` lists the keys.' },
  CATALOG_MISSING: { exit: 1, summary: 'The node catalog is not available', hint: 'Run `initfinity doctor` to check the installation.' },
  CONFIRMATION_REQUIRED: { exit: 2, summary: 'This command needs confirmation', hint: 'Re-run with --yes to confirm, or run it in a terminal.' },
  AUTH_REQUIRED: { exit: 4, summary: 'Sign in required or scope missing', hint: 'Run `initfinity login`, or create a token with the needed scope.' },
  NOT_FOUND: { exit: 5, summary: 'Not found', hint: 'Check the name or id and try again.' },
  CONFLICT: { exit: 6, summary: 'The remote copy changed', hint: 'Pull the latest version, merge, and push again.' },
  DEPLOY_BLOCKED: { exit: 3, summary: 'The flow cannot go live yet', hint: 'Fix what the message names (a missing credential, an unsafe code node, a plan limit) and enable it again.' },
  PUBLISH_BLOCKED: { exit: 3, summary: 'It cannot be published as it is', hint: 'Fix what the message names (a plaintext secret, a missing subdomain, the page limit, or what the plugin scan found) and publish again.' },
  FLOW_NOT_LIVE: { exit: 6, summary: 'The flow is switched off', hint: 'Switch it on with `initfinity flows enable <flow>`, or try it first with `--draft`.' },
  RUN_FAILED: { exit: 1, summary: 'The run finished with an error', hint: 'Read the error in the output, or the run history with `initfinity flows runs <flow>`.' },
  RUN_TIMEOUT: { exit: 1, summary: 'The run did not finish in time', hint: 'It may still be running. Check `initfinity flows runs <flow>`, or wait longer with --timeout.' },
  RATE_LIMITED: { exit: 7, summary: 'Rate limit or quota reached', hint: 'Wait and retry, or check `initfinity usage`.' },
  NETWORK: { exit: 8, summary: 'The network request failed', hint: 'Check your connection and try again.' },
  INTEGRITY_FAILED: { exit: 1, summary: 'A download did not match its signed checksum', hint: 'Nothing was installed. Retry, and report it if it keeps happening.' },
  UPGRADE_FAILED: { exit: 1, summary: 'The update could not be installed', hint: 'Update with the tool that installed the CLI, or download the release again.' },
  INTERNAL: { exit: 1, summary: 'Unexpected internal error', hint: 'Re-run with --debug and report the output.' },
} as const satisfies Record<string, ErrorInfo>;

export type ErrorCode = keyof typeof ERROR_TABLE;

export interface CliErrorOptions {
  hint?: string;
  /** Overrides the exit code from the table. */
  exit?: number;
  /** Where the problem is, for example `--format` or `flows/a.fdl:3:5`. */
  pointer?: string;
  cause?: unknown;
}

export function errorDocsUrl(code: string): string {
  return `https://initfinity.io/docs/cli/errors#${code}`;
}

export class CliError extends Error {
  readonly code: ErrorCode;
  readonly hint: string;
  readonly exit: number;
  readonly pointer?: string;

  constructor(code: ErrorCode, message: string, options: CliErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'CliError';
    this.code = code;
    this.hint = options.hint ?? ERROR_TABLE[code].hint;
    this.exit = options.exit ?? ERROR_TABLE[code].exit;
    this.pointer = options.pointer;
  }

  /** The error envelope printed by `--json` and returned to MCP clients. */
  toJSON(): { code: ErrorCode; message: string; hint: string; pointer?: string; docs: string } {
    const out: { code: ErrorCode; message: string; hint: string; pointer?: string; docs: string } = {
      code: this.code,
      message: this.message,
      hint: this.hint,
      docs: errorDocsUrl(this.code),
    };
    if (this.pointer) out.pointer = this.pointer;
    return out;
  }
}
