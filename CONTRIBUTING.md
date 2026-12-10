# Contributing to the Initfinity CLI

Thanks for using the Initfinity command line, flow engine, libraries, and VS Code extension.

## What helps most today

- **Bug reports.** Open an issue with the version (`initfinity --version`), your OS, the command you ran and the output. A minimal `.fdl` file that reproduces the problem is ideal.
- **Feature requests.** Tell us the problem you are trying to solve before the solution you have in mind.
- **Questions and ideas.** Use the issue tracker; label the issue as a question.
- **Security issues.** Do not open a public issue. See [SECURITY.md](SECURITY.md).

## Pull requests

Pull requests are welcome. For anything larger than a small fix, open an issue first so we can agree on the approach before you write the code.

1. Fork the repository and branch from `main`.
2. Make the change, with tests.
3. Run the checks under [Building locally](#building-locally), plus `pnpm guard:public`.
4. Sign off your commits (`git commit -s`) and open the pull request.

### Contributor license agreement

Every contributor must agree to the [CLA](CLA.md) once. A bot comments on your first pull request; reply with "I have read the CLA Document and I hereby sign the CLA" and the check turns green. You keep the copyright in your work. The CLA gives Initfinity the right to distribute it, including under other licenses, and grants a patent license for it. Signatures are recorded on the `cla-signatures` branch.

## Licensing of what is here

Each package carries its own `LICENSE` and `NOTICE`. Most are under the [Apache License 2.0](LICENSE); the runtime, Node host, standard nodes and toolchain are under the Functional Source License (FSL-1.1-ALv2), and the catalog data under the Initfinity Catalog Data License. Those licenses cover the code and data in this repository only. They do not cover the hosted Initfinity service, which is governed by the [Terms of Service](https://initfinity.io/terms), and they do not grant any right to the Initfinity name or logo (see below).

## Names and logos

"Initfinity" is a trademark of Magos Holdings, LLC. You may refer to the project by name to describe it factually. Please do not use the names or logos in a way that suggests your project or product is made, endorsed or sponsored by Initfinity. The full rules are in [TRADEMARK.md](TRADEMARK.md).

## Building locally

You need Node.js and pnpm. From a clone of this repository:

```sh
pnpm install
pnpm build
pnpm check-types
pnpm test
```

## Conduct

Be kind and assume good faith. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Developer Certificate of Origin

Everyone signs the CLA above, whichever package they change. Commits to the Apache-2.0 packages also carry a `Signed-off-by` line (`git commit -s`) under the [DCO](DCO.md). Changes to public contracts follow the [RFC process](RFC-PROCESS.md). See also the [license pledge](LICENSE-PLEDGE.md) and [abuse policy](ABUSE-POLICY.md).
