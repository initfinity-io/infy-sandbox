#!/usr/bin/env bash
# One-time: creates the release signing key pair with minisign. The secret key is written OUTSIDE the repo
# with owner-only permissions and is NOT password protected, so CI can sign without a prompt. Whoever holds
# it can ship updates to every binary install: store it in a password manager and as the CI secret
# MINISIGN_SECRET_KEY, then delete the local copy if you prefer.
set -euo pipefail
dir="${INITFINITY_RELEASE_KEY_DIR:-$HOME/.config/initfinity/release}"
command -v minisign >/dev/null || { echo "minisign is not installed (Arch: sudo pacman -S minisign)" >&2; exit 1; }
[ -e "$dir/minisign.key" ] && { echo "Refusing to overwrite $dir/minisign.key" >&2; exit 1; }
umask 077
mkdir -p "$dir"
minisign -G -W -c "initfinity release signing key" -p "$dir/minisign.pub" -s "$dir/minisign.key"
chmod 600 "$dir/minisign.key"
echo
echo "Public key line for packages/cli/src/release-keys.ts:"
sed -n 2p "$dir/minisign.pub"
echo
echo "Secret key: $dir/minisign.key (set it as CI secret: gh secret set MINISIGN_SECRET_KEY < $dir/minisign.key)"
