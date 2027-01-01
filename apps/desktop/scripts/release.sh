#!/bin/bash
set -euo pipefail
umask 077
folder=$(mktemp -d)
trap 'rm -rf "${folder:?}"' EXIT
mkdir -p "$folder/Library/Preferences" "$folder/Library/Keychains"
if [[ -n "${PROBE_P12_BASE64:-}" ]]; then
  printf %s "$PROBE_P12_BASE64" | base64 -D > "$folder/key.p12"
  key="$folder/key.p12"
  password="${PROBE_P12_PASSWORD:?Missing signing password}"
else
  key="$HOME/.config/probe-signing/probe.p12"
  password=$(security find-generic-password -s 'Probe Release Signing' -a "$USER" -w)
fi
unset PROBE_P12_BASE64 PROBE_P12_PASSWORD
# Keep the release identity out of the user's keychain search list.
(
  export HOME="$folder"
  chain="$folder/signing.keychain-db"
  secret=$(/usr/bin/openssl rand -hex 32)
  security create-keychain -p "$secret" "$chain"
  security list-keychains -d user -s "$chain"
  security unlock-keychain -p "$secret" "$chain"
  security import "$key" -k "$chain" -P "$password" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple: -s -k "$secret" "$chain" >/dev/null
)
unset password
export PROBE_SIGN_HOME="$folder"
PROBE_SIGN_ID=$(security find-identity -p codesigning "$folder/signing.keychain-db" | awk '/Probe Release Signing/ {print $2; exit}')
[[ "$PROBE_SIGN_ID" =~ ^[A-F0-9]{40}$ ]] || { echo "Missing Probe Release Signing identity" >&2; exit 1; }
export PROBE_SIGN_ID
umask 022
pnpm build
pnpm exec electron-builder --mac -c.mac.identity=- -c.afterSign=./scripts/sign.cjs "$@"
