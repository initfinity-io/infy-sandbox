// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC

export type PluginCapability =
  | 'ui'
  | 'engine'
  | 'commands'
  | 'settings'
  | 'hotkeys'
  | 'fs'
  | 'events'
  | 'clipboard'
  | 'credentials'
  | 'notifications'
  /** Node inputs and outputs through the node hooks and `afterFlowExecute`. These can hold user data; users see a warning. */
  | 'outputs'
  /** Read the canvas you are looking at: node ids, types, titles (clipped), positions, edges, selection and viewport. Never field values or outputs. */
  | 'canvas'
  | 'rooms'
  | 'assistant';

/** `'code'` (default) runs a plugin frame. `'data'` carries starter flows only: no code, no capabilities, no network. */
export type PluginKind = 'code' | 'data';

/** Text a person reads, in English and optionally German and Spanish. English is required. */
export interface LocalizedText {
  en: string;
  de?: string;
  es?: string;
}

/** One starter flow a data package adds to the template gallery. */
export interface TemplateEntry {
  /** Lowercase letters, digits, dash and underscore, up to 40. The gallery shows it as `<plugin>/<id>`. */
  id: string;
  /** Path inside the package, `flows/<name>.fdl`. */
  file: string;
  category: 'monitoring' | 'reporting' | 'integration' | 'ai' | 'data' | 'utilities';
  trigger: 'cron' | 'http' | 'manual';
  /** Credential kinds the user must provide; each shows as a checklist entry. */
  credentials: Array<'webhookUrl' | 'openaiKey'>;
  schedule?: 'every_5_min' | 'every_10_min' | 'every_15_min' | 'daily_9am' | 'weekly_monday' | 'weekdays_9am';
  /** Runs on the user's device only. */
  local?: boolean;
  /** Up to 60 characters. */
  title: LocalizedText;
  /** Up to 300 characters. */
  description: LocalizedText;
}

export interface PluginManifest {
  /** Unique plugin identifier: lowercase letters, digits and hyphens, starting with a letter. */
  name: string;
  /** `'data'` for a package of starter flows with no code (see `templates`). Default `'code'`. */
  kind?: PluginKind;
  /** The starter flows of a `kind: 'data'` package, up to 20. */
  templates?: TemplateEntry[];
  /** Semver version. */
  version: string;
  description?: string;
  /** Plugin API version this plugin was written against. */
  apiVersion?: string;
  author?: string;
  /** The license users get for this plugin: an SPDX id such as `MIT`, or `LicenseRef-...`. Required to publish to the catalog. */
  license?: string;
  /** Where to report a security problem: an email address or an https address. Required to publish to the catalog. */
  security?: string;
  /** Capabilities the plugin uses; the user approves them when enabling the plugin. */
  capabilities?: PluginCapability[];
  /**
   * Exact hostnames the plugin may reach (for example `api.example.com`). Enforced by the sandbox frame's
   * content security policy; no wildcards, IP addresses, ports or paths. Empty or missing means no network.
   */
  network?: string[];
  /**
   * Hooks that run for every node and so cost a round trip each time. A sandboxed plugin must list
   * `'beforeNodeExecute'` here to tap it.
   */
  hooks?: Array<'beforeNodeExecute'>;
  /** Options the user can set, drawn by the host as a form (up to 24 fields). Read them with `api.options`. */
  settings?: PluginSettingField[];
}

// ---------------------------------------------------------------------------
// Shapes plugins receive or send
// ---------------------------------------------------------------------------

/** A node on the canvas, as hooks see it. */
export interface FlowNodeSnapshot {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: { typeKey: string; title?: string; description?: string; [key: string]: unknown };
}

export interface FlowEdgeSnapshot {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
  [key: string]: unknown;
}

/** A flow as the host hands it to hooks. A copy: changing it has no effect. */
export interface FlowSnapshot {
  id: string;
  name: string;
  nodes: FlowNodeSnapshot[];
  edges: FlowEdgeSnapshot[];
}

export interface ExecutionStateSnapshot {
  nodeOutputs: Record<string, Record<string, unknown>>;
  activeNodes: Set<string>;
  status: 'idle' | 'running' | 'paused' | 'finished' | 'stopped';
  error?: string;
  nodeErrors?: Record<string, string>;
  warnings?: string[];
}

export type FieldType = 'string' | 'number' | 'boolean' | 'select' | 'json' | 'code' | 'color' | 'credential';
export type FieldControl =
  | 'input' | 'textarea' | 'toggle' | 'dropdown' | 'multiselect' | 'code' | 'json' | 'color' | 'credential' | 'emoji';

export interface NodeFieldDefinition {
  key: string;
  label: string;
  type: FieldType;
  control?: FieldControl;
  defaultValue?: unknown;
  options?: Array<{ value: string; label: string }>;
  placeholder?: string;
  description?: string;
  validation?: { required?: boolean; min?: number; max?: number; pattern?: string };
  group?: string;
  hideFromCanvas?: boolean;
  showIf?: { field: string; value: string | string[] };
}

export type PortDataType = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'any' | 'trigger';

export interface NodePortDefinition {
  id: string;
  label?: string;
  direction: 'input' | 'output';
  kind?: 'default' | 'trigger' | 'data';
  dataType?: PortDataType;
}

export interface NodeDisplay {
  label: string;
  description?: string;
  icon?: string;
  backgroundColor?: string;
  borderColor?: string;
  textColor?: string;
  width?: number;
  height?: number;
  minimalDisplay?: boolean;
  primaryField?: string;
}

/** Cancels or removes what a registration added. Every API call is asynchronous, so this is too. */
export type Cleanup = () => Promise<void>;

// ---------------------------------------------------------------------------
// Hooks (tapped with `api.hooks.<name>.tap(name, fn)`)
// ---------------------------------------------------------------------------

export interface PluginHooks {
  /** A run starts. */
  beforeFlowExecute: HookTap<(flow: FlowSnapshot) => void | Promise<void>>;
  /** A run ends. */
  afterFlowExecute: HookTap<(state: ExecutionStateSnapshot) => void | Promise<void>>;
  /** Return a message to block the run; return nothing to allow it. Waits up to 2 s. */
  onFlowValidate: HookTap<(flow: FlowSnapshot) => string | void | Promise<string | void>>;
  /**
   * Just before a node runs; may return `{ inputs }` to replace its inputs. Waits up to 250 ms for every node,
   * so the manifest must list `'beforeNodeExecute'` under `hooks`.
   */
  beforeNodeExecute: HookTap<(ctx: { nodeId: string; inputs: Record<string, unknown> }) => { inputs?: Record<string, unknown> } | void | Promise<{ inputs?: Record<string, unknown> } | void>>;
  /** After a node ran. Observe only. */
  afterNodeExecute: HookTap<(ctx: { nodeId: string; outputs: Record<string, unknown> }) => void | Promise<void>>;
  /** The settings you may read changed. Receives only those settings. */
  onSettingsChange: HookTap<(settings: SafeSettings) => void | Promise<void>>;
  onThemeChange: HookTap<(theme: ThemeInfo) => void | Promise<void>>;
}

export interface HookTap<Fn> {
  tap(name: string, fn: Fn): Promise<void>;
  untap(name: string): Promise<void>;
}

/** Progress of a run. Node outputs are never included; errors are clipped to 500 characters. */
export interface ExecutionProgress {
  status: 'idle' | 'running' | 'paused' | 'finished' | 'stopped';
  /** Ids of nodes running now. */
  activeNodes: string[];
  /** Ids of nodes that have produced output so far. */
  completedNodes: string[];
  error?: string;
  nodeErrors?: Record<string, string>;
  warnings?: string[];
}

export interface ThemeInfo {
  theme: string;
  mode: string;
}

/** The settings a plugin can read. Secrets, tokens and account ids are never included. */
export interface SafeSettings {
  backgroundVariant?: string;
  backgroundGap?: number;
  snapToGrid?: boolean;
  snapGrid?: unknown;
  zoomOnScroll?: boolean;
  panOnScroll?: boolean;
  showMinimap?: boolean;
  animateEdges?: boolean;
  colorMode?: string;
  minZoom?: number;
  maxZoom?: number;
  constrainCanvas?: boolean;
  inspectorSide?: string;
  hapticFeedback?: boolean;
}

/** The settings a plugin can change, with the values the host accepts. */
export interface WritableSettings {
  snapToGrid?: boolean;
  zoomOnScroll?: boolean;
  panOnScroll?: boolean;
  showMinimap?: boolean;
  animateEdges?: boolean;
  constrainCanvas?: boolean;
  hapticFeedback?: boolean;
  /** 4 to 200. */
  backgroundGap?: number;
  colorMode?: 'light' | 'dark' | 'system';
  inspectorSide?: 'left' | 'right';
  backgroundVariant?: 'dots' | 'lines' | 'cross' | 'none';
}

// ---------------------------------------------------------------------------
// UI: plugins describe what to draw; the host draws it
// ---------------------------------------------------------------------------

/** A host icon name (for example `box`) or the markup of a small SVG (shapes only, up to 4 KiB). */
export type ItemIcon = string;

export interface ItemDisplay {
  /** 1 to 64 letters, digits, dots, dashes or underscores. */
  id: string;
  /** Up to 60 characters. */
  label: string;
  icon?: ItemIcon;
  /** Up to 8 characters. */
  badge?: string;
  /** Up to 120 characters. */
  tooltip?: string;
}

export interface ButtonItem extends ItemDisplay {
  onClick: () => void | Promise<void>;
}

export interface MenuItem extends ItemDisplay {
  onSelect: () => void | Promise<void>;
}

export type ItemSlot = 'toolbar' | 'navbar' | 'status-bar' | 'node' | 'edge' | 'canvas';

export interface ViewConfig {
  id: string;
  /** Where it appears: a panel in the inspector or debug area, or a tab type that `ui.openTab` opens. */
  target: 'inspector' | 'debug' | 'tab';
  label: string;
  icon?: ItemIcon;
  /** An ES module (up to 512 KiB) that exports `mount(root, view)`. It runs in its own frame. */
  source: string;
  /** Called with whatever the view sends through `view.send`. */
  onMessage?: (data: unknown) => void | Promise<void>;
}

/** What a view module receives from the host. */
export interface ViewHandle {
  /** Send data to the plugin's `onMessage`. */
  send(data: unknown): Promise<unknown>;
  /** Data the plugin sent with `api.ui.postToView`. */
  onMessage(fn: (data: unknown) => void): void;
  /** The state saved for this tab (plugin tabs), or null. */
  getState(): unknown;
  /** Save JSON (up to 64 KiB) with this tab; it comes back from `getState` when the tab is restored. */
  setState(state: unknown): Promise<unknown>;
  /** Host theme variables (`--bg-primary`, `--accent`, ...) arrive here and are applied for you. */
  onTheme(fn: (vars: Record<string, string>) => void): void;
}

/** The module a view frame loads. */
export interface ViewModule {
  mount(root: HTMLElement, view: ViewHandle): void | Promise<void>;
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

/** Display, fields, keywords and example of an existing node, which a plugin may change. Needs `engine`. */
export interface NodePatch {
  display?: Partial<NodeDisplay>;
  fields?: NodeFieldDefinition[];
  keywords?: string[];
  example?: Record<string, unknown>;
}

export interface NodeRunContext {
  nodeId: string;
  typeKey: string;
  /** Present on stream nodes: send outputs downstream while the node keeps running (up to 1000 times per run). */
  emit?: (outputs: Record<string, unknown>) => Promise<void>;
  /** Set live values for the body's `{body.key}` bindings: strings, numbers, booleans or arrays of numbers (up to 8 KiB, merged, shown at most 5 times per second). Cleared when the node runs again. */
  setBody: (values: Record<string, string | number | boolean | number[]>) => Promise<void>;
  /** Register a function to call when the flow stops. Cancellation is cooperative: finish promptly. */
  onCancel: (fn: () => void) => void;
}

/** A tone for a body widget. */
export type NodeBodyTone = 'normal' | 'muted' | 'warn' | 'error';

/**
 * What a node shows under its fields, as data. Text may contain `{field.key}` (a declared field),
 * `{output.port}` (the last value on a declared output port) and `{status}` (`idle`, `running` or `done`).
 * No code and no HTML; the host draws it.
 */
export type NodeBodyWidget =
  | { type: 'text'; value: string; tone?: NodeBodyTone }
  | { type: 'badge'; value: string; tone?: NodeBodyTone }
  /** `value` resolves to a number from 0 to 1. */
  | { type: 'progress'; value: string }
  /** `src` is one binding like `{body.thumb}` that resolves to a `data:image/png`, `jpeg` or `webp` URI up to 256 KiB. */
  | { type: 'image'; src: string }
  /** `values` is one binding like `{body.history}` that resolves to an array of up to 64 numbers. */
  | { type: 'sparkline'; values: string }
  | { type: 'kv'; rows: Array<{ label: string; value: string }> };

/** A parameter of an assistant tool. */
export interface AssistantToolParam {
  type: 'string' | 'number' | 'boolean';
  /** Up to 120 characters; the model reads it. */
  description?: string;
  /** Allowed values (string parameters only, up to 20). */
  enum?: string[];
}

/** A tool you offer to the AI assistant. Needs `assistant`. */
export interface AssistantToolDefinition {
  /** Lowercase letters, digits and underscores (3 to 41 characters). The model sees it as `<your_plugin>__<name>`. */
  name: string;
  /** Up to 300 characters of plain text. The model reads it. */
  description: string;
  /** Up to 8 flat parameters. The host checks every call against it before `run` sees the arguments. */
  inputSchema?: { type: 'object'; properties: Record<string, AssistantToolParam>; required?: string[] };
  /** True when the tool changes nothing. Only read-only tools may set `confirm: 'never'`. */
  readOnly?: boolean;
  /** `'always'` (default) asks the user before each call. */
  confirm?: 'always' | 'never';
  /** Runs in your frame, up to 15 seconds. Return a string or JSON; it is clipped to 8 KiB and treated as untrusted data by the model. */
  run(args: Record<string, string | number | boolean>): unknown | Promise<unknown>;
}

/** Docs shown when a user opens the node's documentation in the Inspector. */
export interface NodeDocs {
  /** One sentence, up to 200 characters. */
  summary?: string;
  /** Markdown, up to 8,000 characters. Plain formatting, lists, code and links to http(s) pages work; HTML, images and runnable examples do not. */
  markdown?: string;
}

/** A node whose code runs in your plugin's frame. Needs `engine`. */
export interface NodeDefinition {
  /** Must start with your plugin name and a hyphen, for example `my-plugin-echo` (letters, digits, hyphens, underscores). */
  typeKey: string;
  display: NodeDisplay;
  fields?: NodeFieldDefinition[];
  ports?: NodePortDefinition[];
  keywords?: string[];
  example?: Record<string, unknown>;
  /** Docs for users of this node, shown in its documentation panel. */
  docs?: NodeDocs;
  /** Up to 12 widgets drawn under the fields. */
  body?: NodeBodyWidget[];
  /** A stream node runs until the flow stops and sends results with `ctx.emit`. */
  stream?: boolean;
  /** Milliseconds a run may take, 100 to 120000 (default 30000; none for stream nodes). */
  timeoutMs?: number;
  /** Receives the node's inputs and field values. Return the outputs, keyed by port id. */
  run(inputs: Record<string, unknown>, fields: Record<string, unknown>, ctx: NodeRunContext): unknown | Promise<unknown>;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export type ToastType = 'info' | 'success' | 'error' | 'warning';

/**
 * What `register(api)` receives. Your code runs in an isolated frame, so every call crosses to the host and
 * returns a promise. Functions you pass (handlers, `run`) are called back by the host.
 */
export interface PluginAPI {
  hooks: PluginHooks;
  ui: {
    addToolbarItem(item: ButtonItem, order?: number): Promise<Cleanup>;
    addNavbarItem(item: ButtonItem, order?: number): Promise<Cleanup>;
    addStatusBarItem(item: ButtonItem, order?: number): Promise<Cleanup>;
    addContextMenuItem(target: 'node' | 'edge' | 'canvas', item: MenuItem): Promise<Cleanup>;
    /** Change the label, icon, badge or tooltip of an item you added. */
    updateItem(slot: ItemSlot, id: string, patch: Partial<Omit<ItemDisplay, 'id'>>): Promise<void>;
    registerView(config: ViewConfig): Promise<Cleanup>;
    /** Resolves false when the view's tab is not on screen. */
    postToView(id: string, data: unknown): Promise<boolean>;
    /** Open a tab of a view registered with `target: 'tab'`. Resolves false when refused (too many open, or opened too fast). */
    openTab(viewId: string, options?: { title?: string; state?: unknown }): Promise<boolean>;
    /** Close the tabs of that view. */
    closeTab(viewId: string): Promise<void>;
  };
  engine: {
    /** Run progress, at most every 100 ms (the latest state always arrives). Needs the `engine` capability; up to 4 at a time. */
    subscribe(listener: (progress: ExecutionProgress) => void): Promise<Cleanup>;
  };
  nodes: {
    define(definition: NodeDefinition): Promise<Cleanup>;
    patch(typeKey: string, patch: NodePatch): Promise<void>;
    unpatch(typeKey: string): Promise<void>;
  };
  commands: {
    register(name: string, handler: (...args: string[]) => void | Promise<void>, description?: string): Promise<Cleanup>;
  };
  settings: {
    get(): Promise<SafeSettings>;
    update(partial: WritableSettings): Promise<void>;
    subscribe(listener: (settings: SafeSettings) => void): Promise<Cleanup>;
  };
  /** Offer tools to the AI assistant. Each tool is off until the user turns it on for the built-in assistant or for outside agents. */
  assistant: {
    registerTool(tool: AssistantToolDefinition): Promise<Cleanup>;
  };
  /** Values of the options your manifest declares under `settings`. Only your own values are reachable. */
  options: {
    /** Every option, with defaults filled in. */
    get(): Promise<Record<string, string | number | boolean>>;
    /** Change one option; the value must fit its declared type and limits. Up to 10 calls per second. */
    set(key: string, value: string | number | boolean): Promise<void>;
    /** Called when the user edits the form or `set` changes a value (at most every 100 ms). Shares the 4-subscription cap. */
    subscribe(listener: (values: Record<string, string | number | boolean>) => void): Promise<Cleanup>;
  };
  theme: {
    get(): Promise<ThemeInfo>;
    subscribe(listener: (t: ThemeInfo) => void): Promise<Cleanup>;
  };
  hotkeys: {
    register(action: string, defaultKey: string, handler: () => void | Promise<void>): Promise<Cleanup>;
  };
  /** Files under your plugin's private data directory. Up to 1 MiB per write, 8 MiB per session. */
  fs: {
    readFile(path: string): Promise<string>;
    writeFile(path: string, content: string): Promise<void>;
    readdir(path: string): Promise<string[]>;
    exists(path: string): Promise<boolean>;
    /** Delete a file or folder in your data directory. Your data directory holds up to 20 MiB and 500 files. */
    remove(path: string): Promise<void>;
  };
  events: {
    emit(event: string, data?: unknown): Promise<void>;
    on(event: string, handler: (data: unknown) => void): Promise<Cleanup>;
  };
  clipboard: {
    read(): Promise<string>;
    write(text: string): Promise<void>;
  };
  credentials: {
    list(): Promise<Array<{ id: string; name: string; type: string }>>;
  };
  canvas: {
    getViewport(): Promise<CanvasViewport>;
    getNodes(): Promise<CanvasNode[]>;
    getEdges(): Promise<CanvasEdge[]>;
    getSelection(): Promise<{ nodes: string[]; edges: string[] }>;
    /** Move the camera. Zoom is clamped to 0.05-8. Returns false when no canvas is showing or the app is not focused; at most 10 moves per second. */
    setViewport(viewport: CanvasViewport): Promise<boolean>;
    /** Center and zoom on one node. False when the node does not exist or no canvas is showing. */
    focusNode(id: string): Promise<boolean>;
    /** Fit the camera to the given nodes, or to the whole flow when no ids are given. */
    fitView(ids?: string[]): Promise<boolean>;
    /** Called when the selection changes, at most every 100 ms (the latest always arrives). Counts toward 4 subscriptions with `engine.subscribe`. */
    onSelectionChange(listener: (selection: { nodes: string[]; edges: string[] }) => void): Promise<Cleanup>;
    /** Called when the camera moves or zooms, at most every 100 ms. Also fires when the active canvas changes. */
    onViewportChange(listener: (viewport: CanvasViewport) => void): Promise<Cleanup>;
    /** Called when the number of nodes changes (added or removed; not on moves), at most every 100 ms. Also fires when the active canvas changes. */
    onNodesChange(listener: (info: { count: number }) => void): Promise<Cleanup>;
  };
  /** Who is in the room the user is viewing. Presence only; never the room key, link, invite token or document. */
  rooms: {
    /** `null` when no room is showing. */
    getStatus(): Promise<RoomStatus | null>;
    /** People connected now, at most 25. Ids are random handles for this page load. */
    getPeers(): Promise<RoomPeer[]>;
    /** Called when the room status changes, at most every 100 ms. Delivers `null` when the room goes away. Counts toward 4 subscriptions. */
    onStatusChange(listener: (status: RoomStatus | null) => void): Promise<Cleanup>;
    /** Called when people join, leave or change selection, at most every 250 ms (the latest always arrives). Counts toward 4 subscriptions. */
    onPeersChange(listener: (peers: RoomPeer[]) => void): Promise<Cleanup>;
  };
  notifications: {
    toast(message: string, type?: ToastType): Promise<void>;
  };
}

/** State of the room the user is viewing. */
export interface RoomStatus {
  inRoom: true;
  /** The user's own role in the room. */
  role: 'owner' | 'editor' | 'viewer' | null;
  state: 'connecting' | 'live' | 'reconnecting' | 'closed';
  /** Why the link is closed, when it is. */
  reason?: string;
  peerCount: number;
}

/** A person connected to the room. `name` is clipped to 40 characters; `id` is a random handle, not a user id. */
export interface RoomPeer {
  id: string;
  name: string;
  color: string;
  selectedNodes: string[];
}

/** Camera of the canvas: translation in screen pixels and zoom factor. */
export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

/** A node as a plugin sees it: no field values, no outputs. `label` is clipped to 80 characters; in a flow the user has not trusted it is the type key. */
export interface CanvasNode {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  selected: boolean;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
}

export interface PluginModule {
  manifest: PluginManifest;
  register: (api: PluginAPI) => void | Promise<void>;
  dispose?: () => void | Promise<void>;
}

/**
 * Every method a plugin can call, as the host names it. `hooks.<name>.tap` and `.untap` exist for each name in
 * `PLUGIN_HOOK_NAMES`. The host's test checks this list against what it actually serves.
 */
export const PLUGIN_API_METHODS = [
  'commands.register',
  'events.emit',
  'events.on',
  'notifications.toast',
  'ui.addToolbarItem',
  'ui.addNavbarItem',
  'ui.addStatusBarItem',
  'ui.addContextMenuItem',
  'ui.registerView',
  'ui.postToView',
  'ui.openTab',
  'ui.closeTab',
  'ui.updateItem',
  'engine.subscribe',
  'nodes.define',
  'nodes.patch',
  'nodes.unpatch',
  'theme.get',
  'theme.subscribe',
  'assistant.registerTool',
  'options.get',
  'options.set',
  'options.subscribe',
  'settings.get',
  'settings.update',
  'settings.subscribe',
  'fs.readFile',
  'fs.readdir',
  'fs.exists',
  'fs.remove',
  'fs.writeFile',
  'hotkeys.register',
  'clipboard.read',
  'clipboard.write',
  'credentials.list',
  'canvas.getViewport',
  'canvas.getNodes',
  'canvas.getEdges',
  'canvas.getSelection',
  'canvas.setViewport',
  'canvas.focusNode',
  'canvas.fitView',
  'canvas.onSelectionChange',
  'canvas.onViewportChange',
  'rooms.getStatus',
  'rooms.getPeers',
  'rooms.onStatusChange',
  'rooms.onPeersChange',
  'canvas.onNodesChange',
] as const;

export const PLUGIN_HOOK_NAMES = [
  'beforeFlowExecute',
  'afterFlowExecute',
  'onFlowValidate',
  'beforeNodeExecute',
  'afterNodeExecute',
  'onSettingsChange',
  'onThemeChange',
] as const;

/** One option in `manifest.settings`. Labels and descriptions are plain text; there is no secret type. */
export type PluginSettingField = {
  /** Letters, digits, hyphens and underscores, up to 32. */
  key: string;
  label: string;
  description?: string;
} & (
  | { type: 'boolean'; default: boolean }
  | { type: 'string'; default: string; maxLength?: number; placeholder?: string }
  | { type: 'number'; default: number; min?: number; max?: number; step?: number }
  | { type: 'select'; default: string; options: Array<{ value: string; label: string }> }
  | { type: 'color'; default: string }
);
