// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
export interface DiagnosticDoc {
  summary: string;
  why: string;
  fix: string;
  example?: string;
}

/** Long-form text for `explain`. A test checks every code the parser and linter can emit has an entry. */
export const DIAGNOSTIC_DOCS: Record<string, DiagnosticDoc> = {
  'duplicate-node-id': {
    summary: 'Two nodes share an id',
    why: 'Edges refer to nodes by id, so ids must be unique in a flow.',
    fix: 'Rename one of the nodes and update its edges.',
  },
  'duplicate-edge': { summary: 'The same edge is written twice', why: 'Duplicate edges add nothing and are ignored.', fix: 'Delete one of them.' },
  'duplicate-field': { summary: 'A field is set twice on one node', why: 'The last value wins, which is easy to miss.', fix: 'Keep one assignment.' },
  'duplicate-header': { summary: 'The flow header appears more than once', why: 'A file describes one flow.', fix: 'Keep a single `flow "Name"` line.' },
  'edge-missing-node': {
    summary: 'An edge points at a node that does not exist',
    why: 'Both ends of an edge must be nodes declared in the same file.',
    fix: 'Declare the missing node or fix the id in the edge.',
  },
  'invalid-edge': { summary: 'An edge could not be read', why: 'Edges look like `source.port -> target.port`.', fix: 'Write both ports explicitly.' },
  'invalid-header': { summary: 'The flow header is malformed', why: 'The header is `flow "Name"`.', fix: 'Quote the name and escape inner quotes with a backslash.' },
  'invalid-json': {
    summary: 'A backtick value looks like JSON but is not valid',
    why: 'Backtick values are parsed as JSON and kept as text when that fails.',
    fix: 'Fix the JSON, or use plain text on purpose and ignore the warning.',
  },
  'invalid-node-id': { summary: 'A node id has characters FDL cannot hold', why: 'Ids use letters, digits, hyphens and underscores.', fix: 'Rename the node.' },
  'unsupported-version': {
    summary: 'The file needs a newer FDL reader',
    why: 'The file declares an FDL major version this tool does not read.',
    fix: 'Update the CLI (`npm i -g initfinity`).',
  },
  'limit-exceeded': { summary: 'The file is larger than the reader limits', why: 'Limits protect against huge or hostile files.', fix: 'Split the flow.' },
  'missing-flow-header': { summary: 'The file has no `flow "Name"` line', why: 'Without a header the flow is called "Untitled Flow".', fix: 'Add the header after `#fdl 0`.' },
  'missing-value': { summary: 'A field has no value', why: '`key=` with nothing after it is read as an empty string.', fix: 'Add a value or remove the field.' },
  'forbidden-key': { summary: 'A key is not allowed', why: 'Keys such as `__proto__` are rejected for safety.', fix: 'Rename the key.' },
  'unexpected-token': { summary: 'Text the reader could not understand', why: 'Fields must be `key=value`.', fix: 'Quote values with spaces: `text="hello world"`.' },
  'unknown-header-field': { summary: 'The header has an unknown attribute', why: 'Only known attributes are read.', fix: 'Remove it.' },
  'unknown-reserved-key': { summary: 'An unknown `$` key', why: '`$title` and `$description` are the only reserved keys.', fix: 'Remove the `$` or rename.' },
  'unknown-statement': { summary: 'A line is not a node, edge, header or comment', why: 'The reader skipped it.', fix: 'Fix or delete the line; comments start with `#`.' },
  'unterminated-string': { summary: 'A quote or backtick was not closed', why: 'Strings run to the closing quote and may span lines.', fix: 'Add the closing quote.' },
  'invalid-flow': { summary: 'A JSON flow file has the wrong shape', why: 'A flow is an object with `nodes` and `edges` arrays.', fix: 'Convert from FDL with `initfinity convert`.' },
  'invalid-module': { summary: 'A module line is missing its manifest or code', why: 'A `module <type>` line carries `manifest=` JSON and `code="..."` for a code node the flow defines itself.', fix: 'Give both, for example `module my.node manifest=\\`{...}\\` code="..."`.' },
  'unknown-module-field': { summary: 'A module line has a field the reader does not know', why: 'Only `manifest` and `code` are read on a module line.', fix: 'Remove the field.' },
  'invalid-trigger-kind': { summary: 'A trigger has a kind the runtime does not offer', why: 'The kind must be one of the values listed in the message.', fix: 'Use one of the listed kinds.' },
  'unknown-trigger-field': { summary: 'A trigger line has a field the reader does not know', why: 'Only the trigger id, `kind` and its settings are read.', fix: 'Remove the field.' },
  'invalid-trigger-id': { summary: 'A trigger id has characters FDL cannot hold', why: 'The writer cannot write this id so the reader would not read it back.', fix: 'Rename the trigger with letters, digits, hyphens and underscores.' },
  'invalid-type': { summary: 'A node type has characters FDL cannot hold', why: 'The writer cannot write this type so the reader would not read it back.', fix: 'Use a type key such as `std.http`.' },
  'unrepresentable-name': { summary: 'A name cannot be written in FDL', why: 'It was left out when writing the file.', fix: 'Keep the JSON or FLOB 1 copy.' },
  'missing-version': { summary: 'The file has no `#fdl 1` line', why: 'It is read as version 1, but the first line should name the version.', fix: 'Add `#fdl 1` as the first line.' },
  'legacy-version': { summary: 'The file version is not supported', why: 'This tool reads FDL 1 and FLOB 1.', fix: 'If it came from the Initfinity web app, open it there and save it again.' },
  'flow-format-old': { summary: 'Not an initfinity.flow/1 file', why: 'This tool reads initfinity.flow/1 as JSON, FDL 1, or FLOB 1.', fix: 'If it came from the Initfinity web app, open it there and save it again.' },
  'invalid-flob': { summary: 'A .flob file could not be decoded', why: 'The file is truncated, corrupt or not a FLOB.', fix: 'Re-export it from the app.' },
};
