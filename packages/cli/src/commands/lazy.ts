// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { AnyCommand } from '../define.js';
import { Registry, type LazyCommand } from '../registry.js';
import { COMMAND_MANIFEST } from './manifest.js';

/** Module loaders by command path. Importing a module builds its zod schemas, so this happens only for commands that run. */
const LOADERS: Record<string, () => Promise<AnyCommand>> = {
  'agent install': async () => (await import('./agent.js')).default,
  'catalog update': async () => (await import('./catalog-update.js')).default,
  'check': async () => (await import('./check.js')).default,
  'cli search': async () => (await import('./cli-search.js')).default,
  'complete': async () => (await import('./complete.js')).default,
  'completion': async () => (await import('./completion.js')).default,
  'convert': async () => (await import('./convert.js')).default,
  'backups create': async () => (await import('./backups.js')).backupsCreate,
  'backups list': async () => (await import('./backups.js')).backupsList,
  'credentials create': async () => (await import('./credentials.js')).credentialsCreate,
  'credentials delete': async () => (await import('./credentials.js')).credentialsDelete,
  'credentials list': async () => (await import('./credentials.js')).credentialsList,
  'credentials replace': async () => (await import('./credentials.js')).credentialsReplace,
  'diff': async () => (await import('./diff.js')).default,
  'docs get': async () => (await import('./docs.js')).docsGet,
  'docs llms': async () => (await import('./docs.js')).docsLlms,
  'docs search': async () => (await import('./docs.js')).docsSearch,
  'doctor': async () => (await import('./doctor.js')).default,
  'explain': async () => (await import('./explain.js')).default,
  'flows list': async () => (await import('./flows.js')).flowsList,
  'flows pull': async () => (await import('./flows.js')).flowsPull,
  'flows push': async () => (await import('./flows.js')).flowsPush,
  'flows diff': async () => (await import('./flows.js')).flowsDiff,
  'flows restore': async () => (await import('./flows.js')).flowsRestore,
  'flows versions': async () => (await import('./flows.js')).flowsVersions,
  'flows link': async () => (await import('./flows.js')).flowsLink,
  'flows enable': async () => (await import('./flows.js')).flowsEnable,
  'flows disable': async () => (await import('./flows.js')).flowsDisable,
  'flows published': async () => (await import('./flows.js')).flowsPublished,
  'flows publish': async () => (await import('./flows.js')).flowsPublish,
  'flows unpublish': async () => (await import('./flows.js')).flowsUnpublish,
  'flows run': async () => (await import('./flows.js')).flowsRun,
  'flows runs': async () => (await import('./flows.js')).flowsRuns,
  'flows logs': async () => (await import('./flows.js')).flowsLogs,
  'flows schedules': async () => (await import('./flows.js')).flowsSchedules,
  'orgs list': async () => (await import('./orgs.js')).orgsList,
  'org use': async () => (await import('./orgs.js')).orgUse,
  usage: async () => (await import('./flows.js')).usage,
  'flows unlink': async () => (await import('./flows.js')).flowsUnlink,
  'format': async () => (await import('./format.js')).default,
  'git setup': async () => (await import('./git.js')).default,
  'git merge-driver': async () => (await import('./git-merge.js')).default,
  'git textconv': async () => (await import('./git-textconv.js')).default,
  'init': async () => (await import('./init.js')).default,
  'login': async () => (await import('./auth.js')).login,
  'logout': async () => (await import('./auth.js')).logout,
  'lsp': async () => (await import('./lsp.js')).default,
  'mcp': async () => (await import('./mcp.js')).default,
  'merge': async () => (await import('./merge.js')).default,
  'new': async () => (await import('./new.js')).default,
  'nodes describe': async () => (await import('./nodes.js')).nodesDescribe,
  'nodes list': async () => (await import('./nodes.js')).nodesList,
  'nodes search': async () => (await import('./nodes.js')).nodesSearch,
  'open': async () => (await import('./open.js')).default,
  'bundle': async () => (await import('./bundle.js')).default,
  'build': async () => (await import('./build.js')).default,
  'test': async () => (await import('./test.js')).default,
  'run': async () => (await import('./run.js')).default,
  'plan': async () => (await import('./plan.js')).default,
  'plugin check': async () => (await import('./plugin.js')).default,
  'plugin new': async () => (await import('./plugin.js')).pluginNew,
  'plugin pack': async () => (await import('./plugin.js')).pluginPack,
  'plugin publish': async () => (await import('./plugin.js')).pluginPublish,
  'plugin status': async () => (await import('./plugin.js')).pluginStatus,
  'plugin withdraw': async () => (await import('./plugin.js')).pluginWithdraw,
  'plugin terms': async () => (await import('./plugin.js')).pluginTerms,
  'schema': async () => (await import('./schema.js')).default,
  'pack lint': async () => (await import('./pack-lint.js')).default,
  'trigger fire': async () => (await import('./trigger-fire.js')).default,
  'runs prune': async () => (await import('./runs-prune.js')).default,
  'eval': async () => (await import('./eval.js')).default,
  'deploy': async () => (await import('./deploy.js')).default,
  'dev': async () => (await import('./dev.js')).default,
  'upgrade': async () => (await import('./upgrade.js')).default,
  'self-update': async () => (await import('./self-update.js')).default,
  'version': async () => (await import('./version.js')).default,
  'watch': async () => (await import('./watch.js')).default,
  'whoami': async () => (await import('./auth.js')).whoami,
};

export const LAZY_COMMANDS: readonly LazyCommand[] = COMMAND_MANIFEST.map((m) => {
  const load = LOADERS[m.path.join(' ')];
  if (!load) throw new Error(`No loader for ${m.path.join(' ')}`);
  return { ...m, load };
});

/** The registry the `initfinity` binary uses: nothing but the manifest is loaded until a command runs. */
export function createLazyRegistry(): Registry {
  return new Registry().registerLazy(...LAZY_COMMANDS);
}
