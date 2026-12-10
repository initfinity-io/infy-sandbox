# @initfinity/runtime

The Initfinity flow runtime: compiles an `initfinity.flow/1` flow into a plan, runs it with a pure scheduler and a driver that performs the side effects, and records traces.

```sh
npm install @initfinity/runtime
```

`compile(flow, registry, host)` returns a `plan` and `diagnostics`. Running a plan needs a host; on Node use `@initfinity/host-node`, whose README has a complete example. To only run flows, install the command line instead: `npm install -g initfinity`.

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

FSL-1.1-ALv2 (Functional Source License), which is source-available rather than open source. Each version becomes Apache-2.0 two years after it is released. See `LICENSE` and `NOTICE`.

Initfinity is a trademark of Magos Holdings, LLC.
