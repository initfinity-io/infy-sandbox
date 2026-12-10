// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { fileURLToPath } from 'node:url';

/** How this copy of the CLI got onto the machine; decides who is allowed to update it. */
export type InstallChannel = 'npm' | 'homebrew' | 'binary' | 'dev' | 'unknown';

export interface InstallInfo {
  /** `process.execPath`: the node executable, or the binary itself for a compiled build. */
  execPath: string;
  /** `import.meta.url` of the running code. */
  moduleUrl: string;
  platform: NodeJS.Platform;
  arch: string;
  /** Linux with musl libc; picks the `-musl` binary. */
  musl: boolean;
  /** Running inside a Node single executable application. */
  sea: boolean;
}

const CHANNELS: readonly InstallChannel[] = ['npm', 'homebrew', 'binary', 'dev', 'unknown'];

const norm = (p: string) => p.replaceAll('\\', '/');

export function detectChannel(info: InstallInfo, env: Readonly<Record<string, string | undefined>>): InstallChannel {
  const forced = env.INITFINITY_INSTALL_CHANNEL as InstallChannel | undefined;
  if (forced && CHANNELS.includes(forced)) return forced;
  let modulePath = info.moduleUrl;
  try {
    if (modulePath.startsWith('file:')) modulePath = fileURLToPath(modulePath);
  } catch {
    /* keep the raw text */
  }
  const where = `${norm(info.execPath)}\n${norm(modulePath)}`;
  if (/\/(Cellar|linuxbrew|homebrew)\//i.test(where)) return 'homebrew';
  if (info.sea || /\/\$bunfs\/|~BUN/.test(where)) return 'binary';
  if (/\/node_modules\//.test(norm(modulePath))) return 'npm';
  if (!modulePath) return 'unknown';
  return 'dev';
}

/** Name of the release asset for this machine, for example `initfinity-0.2.0-linux-x64-musl` or `initfinity-0.2.0-windows-x64.exe`. */
export function assetName(version: string, info: Pick<InstallInfo, 'platform' | 'arch' | 'musl'>): string | null {
  const os = info.platform === 'linux' ? 'linux' : info.platform === 'darwin' ? 'darwin' : info.platform === 'win32' ? 'windows' : null;
  const arch = info.arch === 'x64' ? 'x64' : info.arch === 'arm64' ? 'arm64' : null;
  if (!os || !arch) return null;
  if (os === 'windows' && arch !== 'x64') return null;
  return `initfinity-${version}-${os}-${arch}${os === 'linux' && info.musl ? '-musl' : ''}${os === 'windows' ? '.exe' : ''}`;
}

export function currentInstallInfo(): InstallInfo {
  let musl = false;
  if (process.platform === 'linux') {
    try {
      const header = (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header;
      musl = header !== undefined && !header.glibcVersionRuntime;
    } catch {
      musl = false;
    }
  }
  return {
    execPath: process.execPath,
    moduleUrl: import.meta.url,
    platform: process.platform,
    arch: process.arch,
    musl,
    sea: isSea(),
  };
}

function isSea(): boolean {
  try {
    const sea = (process as unknown as { getBuiltinModule?: (id: string) => { isSea?: () => boolean } | undefined }).getBuiltinModule?.('node:sea');
    return sea?.isSea?.() === true;
  } catch {
    return false;
  }
}
