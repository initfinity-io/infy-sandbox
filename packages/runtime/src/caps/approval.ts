// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Declaration, Plan } from '../plan/index.js';

/** What a person approved: the plan hash, each node type's hash and the declaration shown. */
export interface Approval { planHash: string; typeHashes: { [node: string]: string }; declaration: Declaration }

export const approvalFor = (plan: Plan): Approval => ({
  planHash: plan.hash,
  typeHashes: Object.fromEntries(plan.nodes.map((n) => [n.id, n.typeHash])),
  declaration: plan.declaration,
});

export interface ApprovalCheck { ok: boolean; reasons: string[] }

/** Any change to the plan, a pinned type hash or the declaration invalidates the approval; it never widens implicitly. */
export function checkApproval(plan: Plan, approval: Approval | undefined): ApprovalCheck {
  if (!approval) return { ok: false, reasons: ['The flow has not been approved.'] };
  const reasons: string[] = [];
  if (approval.planHash !== plan.hash) reasons.push('The flow changed since it was approved.');
  for (const n of plan.nodes) {
    if (approval.typeHashes[n.id] !== n.typeHash) reasons.push(`The code of node ${n.id} changed since it was approved.`);
  }
  if (JSON.stringify(approval.declaration) !== JSON.stringify(plan.declaration)) reasons.push('The permissions the flow asks for changed.');
  return { ok: reasons.length === 0, reasons };
}
