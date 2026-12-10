// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/**
 * One source for the FDL 1 teaching material (the `initfinity.flow/1` text form). The in-app AI prompts and the
 * agent skill draw on this; tests parse every example in strict mode so it cannot drift from the parser.
 */

/** The syntax section of an AI system prompt (markdown). */
export const FLOW_FDL_PROMPT_SYNTAX = `## FDL 1 Syntax
- First line: \`#fdl 1\` (the format version; always include it)
- Header: \`flow "Flow Name"\`
- Node: \`node_id(type) field=value ...\`, for example \`add(std.math) op=add\`
  - Node IDs: letters, digits, hyphens, underscores only
  - \`type\` is the full node type id from the node list, such as \`std.math\` or \`app.text\`. Never shorten it
  - Bare values: letters, digits and \`- _ . / : +\`. Bare \`42\` is a number, bare \`true\`/\`false\` are booleans
  - A string that looks like a number or boolean MUST be quoted to stay a string: \`prefix="42"\`
  - Quoted strings: \`"double-quoted"\`. Escapes: \`\\"\` quote, \`\\\\\` backslash, \`\\n\` newline, \`\\t\` tab
  - Objects, arrays and multi-line code: backtick-fenced JSON or text, e.g. \`value=\\\`{"key":"val"}\\\`\`. Write a backtick inside as \`\\u0060\`
  - Do not write \`$title\`, \`$layout\` or positions; the editor places nodes
- Edge: \`from_node.port -> to_node.port\` (ports are always explicit; an input port takes one edge)
  - Loop edge: \`a.out -loop-> b.in\`. Error edge: \`a.error -error-> b.in\`
- Comment: a line starting with \`#\``;

export interface FlowFdlExample {
  id: string;
  title: string;
  fdl: string;
}

/** Verified examples. Every one must parse cleanly in strict mode, and the app's tests compile each against the node registry. */
export const FLOW_FDL_EXAMPLES: readonly FlowFdlExample[] = [
  {
    id: 'branch',
    title: 'Branching on a comparison',
    fdl: `#fdl 1
flow "Compare Numbers"
a(std.const) value=10
b(std.const) value=5
cmp(std.compare) operator=">"
branch(std.if)
yes(app.text) text="A is greater"
no(app.text) text="Not greater"

a.out -> cmp.a
b.out -> cmp.b
cmp.result -> branch.in
branch.then -> yes.in
branch.else -> no.in`,
  },
  {
    id: 'http',
    title: 'HTTP fetch with error handling',
    fdl: `#fdl 1
flow "Fetch API"
fetch(std.http) url="https://jsonplaceholder.typicode.com/todos/1" method=GET
title(std.json.path) path=title
shown(app.text)
failed(app.text) text="Request failed"

fetch.json -> title.in
title.out -> shown.in
fetch.error -error-> failed.in`,
  },
  {
    id: 'code',
    title: 'A code node with typed ports',
    fdl: `#fdl 1
flow "Double It"
n(std.const) value=21
double(std.code) inputs=\`["x:number"]\` outputs=\`["y:number"]\` source=\`return { y: inputs.x * 2 };\`
shown(app.number)

n.out -> double.x
double.y -> shown.in`,
  },
  {
    id: 'interval',
    title: 'A timer that ticks',
    fdl: `#fdl 1
flow "Ticker"
tick(std.interval) interval=1000 count=3
log(std.log) prefix="tick"

tick.index -> log.in`,
  },
];

/** The verified examples with the given ids (all of them when none are given), as markdown-free text for a prompt. */
export function flowFdlExamplesForPrompt(ids?: readonly string[]): string {
  return FLOW_FDL_EXAMPLES.filter((e) => !ids || ids.includes(e.id))
    .map((e) => `### ${e.title}\n<fdl>\n${e.fdl}\n</fdl>`)
    .join('\n\n');
}
