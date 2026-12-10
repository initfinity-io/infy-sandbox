// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/**
 * Minisign public keys that may sign a release (the base64 line of the `.pub` file). `upgrade` installs a
 * downloaded binary only when its checksums file is signed by one of these.
 *
 * Generated 2026-11-06 with `scripts/release/gen-key.sh`; the secret half is held by the
 * maintainers and the release workflow. To rotate, add the new key here
 * and release once signed by the old key before removing it, so installed binaries can still verify the
 * release that rotates the key. While this list is empty, `upgrade` refuses to replace a binary.
 */
export const RELEASE_PUBLIC_KEYS: readonly string[] = [
  'RWQoQo9/EDMGMU8ABuCG6S7lh3Pm+q3NmJAacGEtrAKZcbg3cDkc9Rky', // 2026-11-06 release key
];
