# Releasing Probe for Mac

Installed copies of Probe update themselves from the GitHub Releases of this repository. Pushing a matching version tag starts the Release workflow. It publishes automatically after verification.

## Signing

Probe uses a self-signed OpenSSL code-signing certificate. Apple does not notarize these builds. Gatekeeper may block the first launch. Never ask users to disable security checks or install a root certificate.

The release Mac stores the encrypted identity in `~/.config/probe-signing/probe.p12` and its password in the login keychain under `Probe Release Signing`. Back up both securely and separately. Keep using this exact identity. A new self-signed certificate will require a manual reinstall. The public certificate is `probe.crt`.

Run `pnpm --filter @probe/desktop release --publish never` to package locally. The script imports the key into a temporary private keychain, signs both architectures and verifies each signature before archiving.

The GitHub Actions environment `release` holds `PROBE_P12_BASE64` (the base64-encoded P12) and `PROBE_P12_PASSWORD`. Only version tags can deploy to it. The release tag ruleset restricts creation, updates and deletion to repository admins. Never tag untrusted code. The workflow checks the signing identity against the original certificate fingerprint.

## Publishing

1. Set the stable version in `apps/desktop/package.json`, run `pnpm test`, and merge the changes to main. The workflow runs typecheck, lint and desktop tests.
2. On the intended commit, create and push one tag. For version `0.2.0` use `git tag v0.2.0-beta.1 && git push origin v0.2.0-beta.1` to publish a preview or `git tag v0.2.0 && git push origin v0.2.0` to publish to all stable installations.
3. Actions builds both architectures, verifies the signed apps inside the ZIPs, checks the update metadata and publishes all nine assets. Leave those files in place. The DMGs are for new installations and the updater uses the ZIPs, block maps and channel metadata.

Beta tags publish GitHub prereleases with a separate ProbePreview app, profile and beta channel. To test delivery, install the first preview from GitHub, then push a higher beta tag and use Settings → Updates to install it. Verify the version after restart.

To withdraw a bad release, publish a higher version. Copies that already updated never go back.

## What the user sees

Probe looks for a new version 15 seconds after it opens and every 4 hours, and downloads it in the background. Then "Restart to update" appears above Settings in the sidebar, or in a message when the sidebar is closed. It asks first when a session is active. Without it, the update installs when the user quits. Settings, Updates shows the state and any problem; "Check for Updates…" in the Probe menu opens it.

Builds from `pnpm --filter @probe/desktop package` and `pnpm dev` do not update themselves.
