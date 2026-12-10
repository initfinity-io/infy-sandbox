# RFC process

The public contracts change through requests for comments (RFCs): `@initfinity/node-api`, `@initfinity/flow-schema`, the pack format and registry protocol, the flow format, the diagnostic code registry and this process itself. The runtime's internals do not need an RFC.

## When an RFC is required

- Any breaking change to a contract above.
- Any new public API, port type, capability, diagnostic range, event type or manifest field.
- Any change to the license pledge.

Bug fixes, documentation and additive diagnostics inside an existing range do not need one.

## Steps

1. **Draft.** Open a pull request adding `rfcs/NNNN-short-title.md` with: summary, motivation, the design, alternatives considered, compatibility and migration, security impact, and unresolved questions.
2. **Comment period.** At least 14 days open. Anyone may comment. A change to the license pledge or a breaking change has a 30 day minimum.
3. **Decision.** The maintainers accept, reject or ask for changes, and record the reason in the pull request. We aim to decide within 14 days after the comment period closes.
4. **Final comment.** A maintainer posts a "final comment period" notice for 7 days before merging an accepted RFC.
5. **Implement.** Accepted RFCs are implemented behind the normal review. The RFC is updated if the design changes.

## Compatibility rules

- Contracts use semantic versioning. A breaking change needs a major version and a deprecation window of two minor releases or six months, whichever is longer.
- Format fields carry a major version; hosts read the current and previous major for 12 months.
- A deprecated item keeps working and reports a diagnostic until removal.

## Security-sensitive changes

An RFC that changes isolation, permissions, signing or the registry trust model is reviewed in private first if it describes an unfixed weakness; see `SECURITY.md`. It becomes public once the fix ships.

## Contributing to RFCs

Contributions follow `CONTRIBUTING.md`. Write in plain language, with examples.
