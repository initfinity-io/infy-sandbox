// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { CLI_VERSION } from './commands/version.js';
import type { FileSystem } from './fs.js';
import { createV1Language, isFdl1, type Position, type V1Language } from './lsp-v1.js';

type Json = Record<string, unknown>;
interface Message {
  jsonrpc?: '2.0';
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

/** The request parameters this server reads; a client may send more, and what it sends is trusted no further than the fields below. */
interface Params {
  textDocument: { uri: string; text: string };
  contentChanges: Array<{ text?: unknown }>;
  position: Position;
  context?: { includeDeclaration?: boolean; diagnostics?: Array<{ range: { start: { line: number; character: number }; end: { line: number; character: number } }; code?: string; data?: unknown }> };
  newName: string;
}

export interface LspOptions {
  fs: FileSystem;
  cwd: string;
  send: (message: Json) => void;
}

/** Wire framing: `Content-Length` headers around UTF-8 JSON. */
export function frame(message: Json): string {
  const body = JSON.stringify(message);
  return `Content-Length: ${new TextEncoder().encode(body).length}\r\n\r\n${body}`;
}

/** Accumulates bytes and yields complete messages. */
export function createDeframer(onMessage: (m: Message) => void): (chunk: Uint8Array) => void {
  let buf = new Uint8Array(0);
  const dec = new TextDecoder();
  return (chunk) => {
    const next = new Uint8Array(buf.length + chunk.length);
    next.set(buf);
    next.set(chunk, buf.length);
    buf = next;
    for (;;) {
      const headerEnd = indexOfSeq(buf, [13, 10, 13, 10]);
      if (headerEnd === -1) return;
      const header = dec.decode(buf.subarray(0, headerEnd));
      const len = /content-length:\s*(\d+)/i.exec(header);
      if (!len) {
        buf = buf.subarray(headerEnd + 4);
        continue;
      }
      const start = headerEnd + 4;
      const end = start + Number(len[1]);
      if (buf.length < end) return;
      const body = dec.decode(buf.subarray(start, end));
      buf = buf.subarray(end);
      try {
        onMessage(JSON.parse(body));
      } catch {
        // A malformed message cannot be answered without an id; skip it.
      }
    }
  };
}

function indexOfSeq(buf: Uint8Array, seq: number[]): number {
  outer: for (let i = 0; i <= buf.length - seq.length; i++) {
    for (let j = 0; j < seq.length; j++) if (buf[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}

export function createLspServer(opts: LspOptions) {
  const docs = new Map<string, string>();
  let shuttingDown = false;
  let exited = false;
  let v1: V1Language | undefined;
  const lang = async () => (v1 ??= await createV1Language());

  const reply = (id: Message['id'], result: unknown) => opts.send({ jsonrpc: '2.0', id: id ?? null, result });
  const fail = (id: Message['id'], code: number, message: string) => opts.send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

  /** The text of an open FDL 1 document; any other text gets one error saying so. */
  const textOf = (uri: string): string | undefined => { const t = docs.get(uri); return t !== undefined && isFdl1(t) ? t : undefined; };

  async function diagnose(uri: string, text: string) {
    if (isFdl1(text)) return lang().then((l) => l.diagnose(text));
    void uri;
    return [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 1, code: 'flow-format-old', source: 'initfinity', message: 'This is not FDL 1 (it needs a "#fdl 1" first line). If it came from the Initfinity web app, open it there and save it again.' }];
  }

  async function publish(uri: string) {
    const text = docs.get(uri);
    if (text === undefined) return;
    opts.send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: await diagnose(uri, text) } });
  }

  /** Handles one incoming message. Resolves once any reply or notification has been sent. */
  async function handle(msg: Message): Promise<void> {
    const { method, id } = msg;
    const params = (msg.params ?? {}) as Params;
    if (!method) return;
    try {
      switch (method) {
        case 'initialize':
          reply(id, {
            capabilities: {
              textDocumentSync: { openClose: true, change: 1, save: { includeText: false } },
              completionProvider: { triggerCharacters: ['(', '.', '=', ' '] },
              hoverProvider: true,
              definitionProvider: true,
              documentSymbolProvider: true,
              documentFormattingProvider: true,
              codeLensProvider: { resolveProvider: false },
              referencesProvider: true,
              renameProvider: { prepareProvider: true },
              codeActionProvider: { codeActionKinds: ['quickfix', 'source.fixAll'] },
            },
            serverInfo: { name: 'initfinity', version: CLI_VERSION },
          });
          return;
        case 'initialized':
          return;
        case 'shutdown':
          shuttingDown = true;
          reply(id, null);
          return;
        case 'exit':
          exited = true;
          return;
        case 'textDocument/didOpen':
          docs.set(params.textDocument.uri, params.textDocument.text);
          await publish(params.textDocument.uri);
          return;
        case 'textDocument/didChange': {
          const last = params.contentChanges[params.contentChanges.length - 1];
          if (last && typeof last.text === 'string') docs.set(params.textDocument.uri, last.text);
          await publish(params.textDocument.uri);
          return;
        }
        case 'textDocument/didSave':
          await publish(params.textDocument.uri);
          return;
        case 'textDocument/didClose':
          docs.delete(params.textDocument.uri);
          opts.send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: params.textDocument.uri, diagnostics: [] } });
          return;
        case 'textDocument/completion': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? null : await (await lang()).completion(t, params.position));
        }
        case 'textDocument/hover': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? null : await (await lang()).hover(t, params.position));
        }
        case 'textDocument/documentSymbol': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? [] : (await lang()).symbols(t));
        }
        case 'textDocument/definition': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? null : (await lang()).definition(t, params.position, params.textDocument.uri));
        }
        case 'textDocument/codeLens': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? [] : await (await lang()).codeLenses(t, params.textDocument.uri));
        }
        case 'initfinity/graph': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? null : (await lang()).graph(t));
        }
        case 'textDocument/codeAction': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? [] : (await lang()).codeActions(t, params.textDocument.uri, params.context?.diagnostics ?? []));
        }
        case 'textDocument/references': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? [] : (await lang()).references(t, params.position, params.context?.includeDeclaration !== false).map((range) => ({ uri: params.textDocument.uri, range })));
        }
        case 'textDocument/prepareRename': {
          const t = textOf(params.textDocument.uri);
          const h = t === undefined ? undefined : (await lang()).idAt(t, params.position);
          return reply(id, h ? { range: h.range, placeholder: h.id } : null);
        }
        case 'textDocument/rename': {
          const uri = params.textDocument.uri;
          const t = textOf(uri);
          if (t === undefined) return reply(id, null);
          const l = await lang();
          const h = l.idAt(t, params.position);
          if (!h) return reply(id, null);
          const name = String(params.newName ?? '');
          if (!/^[A-Za-z0-9_-]+$/.test(name)) return fail(id, -32602, 'A node id uses letters, digits, hyphens and underscores');
          if (name !== h.id && (l.symbols(t) as Array<{ name: string }>).some((x) => x.name === name)) return fail(id, -32602, `A node named "${name}" already exists`);
          return reply(id, { changes: { [uri]: l.references(t, params.position, true).map((range) => ({ range, newText: name })) } });
        }
        case 'textDocument/formatting': {
          const t = textOf(params.textDocument.uri);
          return reply(id, t === undefined ? [] : (await lang()).formatting(t));
        }
        default:
          if (id !== undefined && !method.startsWith('$/')) fail(id, -32601, `Method not found: ${method}`);
      }
    } catch (err) {
      if (id !== undefined) fail(id, -32603, err instanceof Error ? err.message : String(err));
    }
  }

  return {
    handle,
    /** True after `exit`; `shutdown` first means a clean exit (code 0), otherwise 1. */
    get exited() {
      return exited;
    },
    get exitCode() {
      return shuttingDown ? 0 : 1;
    },
  };
}
