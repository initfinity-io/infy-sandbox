# Examples

Small flows to try the `initfinity` CLI on. Each flow in `flows/` comes in three forms that hold the same flow: `.fdl` (text, the one to read and edit), `.json` and `.flob` (binary). The FDL file is the source; a test keeps the other two in step with it.

Run these from the repository root (the regenerate step at the end is the one exception: it runs inside `packages/cli`). Build first (`pnpm install && pnpm build`) and use `node packages/cli/bin/initfinity.js` where the commands below say `infy`.

| Flow | What it shows | `run` result |
|---|---|---|
| `hello` | one constant | exit 0, `greeting.out` is `"hello"` |
| `sum` | two constants into `std.math` | exit 0, `total.out` is 5 |
| `greeting` | `std.text.template` over an object | exit 0, `say.out` is `"Hello, Ada!"` |
| `branch` | `std.if` sends the value down one branch; the other branch is skipped | exit 0, only `high.out` is set |
| `double` | a `std.code` node with typed ports, run in the sandbox | exit 0, `twice.result` is 42 |
| `approval` | `std.approve` pauses the run for a person | exit 11, waiting on `gate@0.0` |
| `fetch` | an HTTP call that needs a host the run was not granted | exit 13, `permission-needed` |

`invalid/` holds files that should fail, so you can see the findings.

| File | Finding |
|---|---|
| `type-mismatch.fdl` | `IF1006`, a string wired into a number port |
| `unknown-node.fdl` | `IF1001`, a node type no pack provides |
| `syntax.fdl` | `unterminated-string`, a syntax error with a line and column |

## Things to try

```sh
infy check examples/flows/sum.fdl            # also works on sum.json and sum.flob
infy check examples/invalid/                  # every file in a folder
infy explain IF1006                                # why it is an error and how to fix it
infy plan examples/flows/branch.fdl           # groups, order, what the flow needs
infy run examples/flows/sum.flob              # run any of the three forms
infy run examples/flows/approval.fdl          # exits 11; the output says how to resume
infy run examples/flows/fetch.fdl --allow-net api.example.test   # passes the permission check, then fails: the host does not exist
infy format examples/flows/sum.fdl --check    # exit 0 when already canonical
infy convert examples/flows/sum.fdl --to json # print JSON
infy convert examples/flows/sum.fdl --out /tmp/sum.flob
infy convert examples/flows/sum.flob --out /tmp/sum.fdl
```

`merge` and `git setup` work on all three forms: `infy merge base.fdl ours.fdl theirs.fdl -o merged.fdl` merges by node id and edge, and after `infy git setup` a `git diff` of a `.flob` shows canonical FDL.

`infy open examples/flows/sum.fdl` opens a flow in the web editor.

A FLOB is binary, so `convert` needs `--out` to write one. The same flow always gives the same bytes: `convert` it twice and compare.

## Keeping the three forms in step

After editing a `.fdl` file, regenerate the other two from the repository root:

```sh
(cd packages/cli && UPDATE_EXAMPLES=1 npx vitest run src/examples.test.ts)
```

Without `UPDATE_EXAMPLES`, the same test fails when a `.json` or `.flob` no longer matches its `.fdl`, when a flow stops checking clean, or when an invalid file stops giving its finding.
