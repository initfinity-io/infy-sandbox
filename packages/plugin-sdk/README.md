# @initfinity/plugin-sdk

Types and helpers for writing Initfinity plugins. It has no dependency on the app or on React.

```ts
import { definePlugin } from '@initfinity/plugin-sdk';

const plugin = definePlugin({
  manifest: { name: 'acme-hello', version: '0.1.0', capabilities: ['commands', 'notifications'] },
  async register(api) {
    await api.commands.register('acme-hello', () => api.notifications.toast('hello'), 'Say hello');
  },
});

export const { manifest, register } = plugin;
```

The plugin loader reads the named exports `manifest`, `register` and optional `dispose`. Scaffold a plugin with `infy plugin new <name>` and check it with `infy plugin check`.


Plugins run in an isolated frame: every `api` call returns a promise, UI is described as data (`api.ui.add*Item`, `api.ui.registerView`) and nodes are defined with `api.nodes.define`. `PLUGIN_API_METHODS` and `PLUGIN_HOOK_NAMES` list what the host serves; the host's tests check them against its own list.
