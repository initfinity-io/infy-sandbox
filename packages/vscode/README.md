# Initfinity for VS Code

Support for Initfinity flow files (`.fdl`): syntax highlighting, diagnostics with quick-fixes, completion for node types, fields, options and ports, node snippets, hover documentation, go to node, find references, rename node, outline, formatting, a graph view ("Initfinity: Show Graph"; click a node to jump to it), a read-only viewer for `.flob` files, and CodeLens (open in Initfinity, plan summary, reference counts; turn off with `initfinity.codeLens`).

The language features come from `initfinity lsp`, so install the CLI first:

```sh
npm install -g initfinity
```

The extension uses `node_modules/.bin/initfinity` from the workspace when it exists, otherwise `initfinity` on your PATH. Set `initfinity.path` to use another binary.

`initfinity.json` is validated and completed against the published schema. `.flow` JSON files get the same once your editor treats them as JSON: VS Code does not claim the `.flow` extension (Flow.js uses `.js.flow`), so add `"files.associations": { "*.flow": "json" }` to your settings.

Project settings live in `initfinity.json` (`rules`, `extraCatalogs`, ...). The language server restarts by itself when `initfinity.json` or the `initfinity.path` setting changes. Plugin catalogs listed under `extraCatalogs` are read at that point; if you edit a catalog file itself, run "Initfinity: Restart Language Server".

## Building and testing

```sh
pnpm --filter initfinity-vscode build      # bundles the extension and its client into dist/extension.js
pnpm --filter initfinity-vscode package    # writes initfinity.vsix
pnpm --filter initfinity-vscode test:e2e   # starts a real VS Code against the built CLI (needs a display; xvfb-run on CI)
```

Set `VSCODE_PATH` to the VS Code executable (the Electron binary, not the `code` launcher script) to skip the download.

## Other editors

Any editor with a generic language server client can run `initfinity lsp` over stdio for `.fdl` files.
