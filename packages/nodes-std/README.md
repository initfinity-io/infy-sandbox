# @initfinity/nodes-std

The standard `std.*` nodes for the Initfinity flow runtime: data and text handling, logic, math, HTTP, time, cryptography, model calls and more. None of them needs a user interface.

```sh
npm install @initfinity/nodes-std
```

`stdRegistry()` gives the compiler the node types and `stdImpls()` gives a host their implementations; `@initfinity/host-node` has a complete example. To browse the nodes, run `infy nodes list` with the command line installed.

The API is unstable until 1.0. Source and issues: <https://github.com/initfinity-io/infy>.

## License

FSL-1.1-ALv2 (Functional Source License), which is source-available rather than open source. Each version becomes Apache-2.0 two years after it is released. See `LICENSE` and `NOTICE`.

Initfinity is a trademark of Magos Holdings, LLC.
