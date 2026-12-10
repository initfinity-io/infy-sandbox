// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { Registry } from '../registry.js';
import agent from './agent.js';
import { login, logout, whoami } from './auth.js';
import check from './check.js';
import cliSearch from './cli-search.js';
import completion from './completion.js';
import convert from './convert.js';
import format from './format.js';
import diff from './diff.js';
import doctor from './doctor.js';
import { docsGet, docsLlms, docsSearch } from './docs.js';
import explain from './explain.js';
import { orgUse, orgsList } from './orgs.js';
import { backupsCreate, backupsList } from './backups.js';
import { credentialsCreate, credentialsDelete, credentialsList, credentialsReplace } from './credentials.js';
import { flowsEnable, flowsDiff, flowsLink, flowsRestore, flowsLogs, flowsRun, flowsRuns, flowsSchedules, flowsDisable, usage, flowsList, flowsPublish, flowsPublished, flowsPull, flowsPush, flowsUnlink, flowsUnpublish, flowsVersions } from './flows.js';
import git from './git.js';
import gitMergeDriver from './git-merge.js';
import gitTextconv from './git-textconv.js';
import merge from './merge.js';
import init from './init.js';
import lsp from './lsp.js';
import mcp from './mcp.js';
import newFlow from './new.js';
import { nodesDescribe, nodesList, nodesSearch } from './nodes.js';
import open from './open.js';
import plan from './plan.js';
import plugin, { pluginNew, pluginPack, pluginPublish, pluginStatus, pluginTerms, pluginWithdraw } from './plugin.js';
import run from './run.js';
import dev from './dev.js';
import deploy from './deploy.js';
import evalCmd from './eval.js';
import packLint from './pack-lint.js';
import triggerFire from './trigger-fire.js';
import runsPrune from './runs-prune.js';
import bundle from './bundle.js';
import build from './build.js';
import testCmd from './test.js';
import schema from './schema.js';
import complete from './complete.js';
import catalogUpdate from './catalog-update.js';
import selfUpdate from './self-update.js';
import upgrade from './upgrade.js';
import version from './version.js';
import watch from './watch.js';

/** The registry the `initfinity` binary, the MCP server and the docs generator all share. */
export function createRegistry(): Registry {
  return new Registry().register(agent, backupsCreate, backupsList, catalogUpdate, check, complete, cliSearch, completion, convert, credentialsCreate, credentialsDelete, credentialsList, credentialsReplace, diff, docsGet, docsLlms, docsSearch, doctor, explain, flowsEnable, flowsDiff, flowsLink, flowsList, flowsLogs, flowsPublish, flowsPublished, flowsPull, flowsPush, flowsRestore, flowsRun, flowsRuns, flowsSchedules, flowsDisable, flowsUnlink, flowsUnpublish, flowsVersions, format, git, gitMergeDriver, gitTextconv, init, login, logout, lsp, mcp, merge, newFlow, nodesDescribe, nodesList, nodesSearch, open, orgUse, orgsList, plan, plugin, pluginNew, pluginPack, pluginPublish, pluginStatus, pluginTerms, pluginWithdraw, run, dev, deploy, evalCmd, packLint, triggerFire, runsPrune, bundle, build, testCmd, schema, selfUpdate, upgrade, usage, version, watch, whoami);
}
