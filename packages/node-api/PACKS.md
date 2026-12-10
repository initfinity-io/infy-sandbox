# Pack format and registry protocol (v1)

Status: draft for the public RFC process. Keywords MUST, SHOULD and MAY are used as in RFC 2119. This document is Apache-2.0 with `@initfinity/node-api` and changes through the public RFC process with a deprecation window.

A **pack** is a set of node types distributed as one file. This document defines the pack manifest and the registry protocol, so third parties can host public or private registries.

## 1. Pack artifact

A pack is exactly two files:

- `pack.js`: one pre-bundled ES module. Its default export is an array of `defineNode` definitions. It MUST NOT import anything at run time (all dependencies are bundled), MUST NOT rely on install scripts or native addons, and MUST NOT hold module-level mutable state.
- `pack.json`: the manifest.

## 2. Manifest (`pack.json`)

```jsonc
{
  "format": "initfinity.pack/1",
  "name": "@scope/name",          // globally unique, scoped, lowercase [a-z0-9-]
  "version": "1.2.0",             // semver
  "license": "MIT",               // SPDX identifier or expression
  "description": "…",
  "homepage": "https://…",        // optional
  "repository": "https://…",      // optional
  "engines": { "flow": "1" },      // flow format major versions supported
  "nodes": [
    {
      "type": "name.node",         // unique within the pack, namespaced by pack name at use
      "version": 2,
      "needs": ["net", "secrets"],
      "sinks": ["net"],
      "hosts": ["api.example.com"], // hostnames the node may call when `net` is needed
      "credentials": ["example-api"],// credential names the node may request
      "stream": false,
      "suspends": false,
      "cacheable": { "effects": "none" },
      "executor": "untrusted"      // "untrusted" (default) or "inline" (first-party signed packs only)
    }
  ],
  "hash": "sha256:…",             // SHA-256 of pack.js
  "signature": { "bundle": "…" }  // optional sigstore bundle (section 4)
}
```

1. `nodes` MUST list every node `defineNode` exports, with the same `type`, `version` and `needs`. A host MUST reject a pack whose manifest and module disagree.
2. The union of `needs`, `hosts`, `credentials` and `sinks` is the pack's **declaration**. A host shows it before install and pins it in the project lock file.
3. `hash` is SHA-256 over the exact bytes of `pack.js`, prefixed `sha256:`. A host MUST verify it on download and before every load.
4. A patch or minor release MUST NOT add to the declaration (new `needs`, `hosts`, `credentials`, `sinks` or executors). Such a publish requires a new major version. Registries MUST reject a violating publish.
5. Packs never carry secrets. Credentials are named, and users supply them to the host.

## 3. Registry protocol

A registry is a static-friendly HTTPS service. All responses are JSON unless noted; all paths are relative to the registry base URL.

### 3.1 Discovery

`GET /.well-known/initfinity-registry.json`

```json
{ "format": "initfinity.registry/1", "name": "Example registry", "packs": "/v1/packs", "countersignKeys": "/v1/keys", "policy": "https://example.com/policy" }
```

### 3.2 List versions

`GET {packs}/{scope}/{name}/versions` returns:

```json
{ "name": "@scope/name", "versions": [ { "version": "1.2.0", "hash": "sha256:…", "published": "2026-11-26T00:00:00Z", "deprecated": null, "banned": false, "declarationHash": "sha256:…" } ] }
```

A host MUST NOT install a version with `banned: true`, and SHOULD warn on `deprecated`.

### 3.3 Download

- `GET {packs}/{scope}/{name}/{version}/pack.json`
- `GET {packs}/{scope}/{name}/{version}/pack.js`
- `GET {packs}/{scope}/{name}/{version}/signature.json` (author bundle and registry countersignature; optional)

Responses SHOULD be immutable and cacheable for a published version. A registry MUST NOT change the bytes served for a version; a bad version is banned, never replaced.

### 3.4 Publish

`PUT {packs}/{scope}/{name}/{version}` with a multipart body of `pack.json`, `pack.js` and the optional author signature bundle, authenticated by a bearer token. Registries run their own validation (manifest agreement, hash, declaration rule in section 2.4). A registry MAY hold a version for review before it becomes listable.

### 3.5 Ban and deprecate

Registries expose `banned` and `deprecated` through section 3.2. Hosts SHOULD refresh the listing before an install or upgrade, and `check` commands SHOULD report pins that are banned or deprecated.

## 4. Signatures and trust

1. Authors MAY sign a pack with a keyless sigstore bundle over `hash`. A registry MAY countersign versions it has reviewed; `GET {countersignKeys}` lists the public keys.
2. A host's install policy decides what it trusts: for example, "countersigned only", "author-signed or countersigned", or "any, with an explicit flag". Provenance or an author signature alone does not make a pack safe to run, and hosts MUST NOT treat it as review.
3. Verification MUST work offline once a pack, its signature and the trusted keys are local.

## 5. Project lock

A host records, per installed pack, `{ name, version, hash, declarationHash, registry }` in a lock file. Flows record the exact node type version and pack hash used (`plan` records them at compile time), so a flow reproduces later. A lock entry changes only when the user asks, and any change to a declaration re-prompts.

## 6. Registries and discovery of packs

A host uses its default registry and any registries the user adds explicitly. A pack name is unique per registry; the same name on two registries is two packs, and the lock records which one was installed.

## 7. Versioning of this document

`format` fields carry a major version. A host reads format N and N-1 for twelve months after N ships. Additive fields are minor changes.
