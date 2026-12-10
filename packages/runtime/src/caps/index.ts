// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
export { isBlockedAddress, isIpLiteral } from './address.js';
export { CapError } from './errors.js';
export { createEgress, type EgressOptions, type EgressRequest, type EgressResponse, type EgressTransport } from './egress.js';
export { assertCredentialHost, hostMatches, KNOWN_CREDENTIAL_HOSTS, resolveCredential, type CredentialStore } from './credentials.js';
export { approvalFor, checkApproval, type Approval, type ApprovalCheck } from './approval.js';
export { createAccess, type Access } from './access.js';
