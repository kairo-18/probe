# Releasing Probe for Mac

Installed copies of Probe update themselves from the GitHub Releases of this repository. A release is a version tag, a draft that the `Release` workflow fills, and a person who publishes it.

## Signing

Probe uses a self-signed OpenSSL code-signing certificate. Apple does not notarize these builds. Gatekeeper may block the first launch. Never ask users to disable security checks or install a root certificate.

The release Mac stores the encrypted identity in `~/.config/probe-signing/probe.p12` and its password in the login keychain under `Probe Release Signing`. Back up both securely and separately. Keep using this exact identity. A new self-signed certificate will require a manual reinstall. The public certificate is `probe.crt`.

Run `pnpm --filter @probe/desktop release --publish never` to package locally. The script imports the key into a temporary private keychain, signs both architectures and verifies each signature before archiving.

For Actions, configure `PROBE_P12_BASE64` with the base64-encoded P12 and `PROBE_P12_PASSWORD` with its password as repository secrets. Only push trusted stable tags. Never put either value in Git or a release. The public repository serves updates without a token.

## Testing delivery

Use two increasing beta versions and publish them in order as GitHub prereleases. For example, from the desktop folder run the following for each version.

```sh
pnpm release --publish never -c.productName=ProbePreview -c.appId=dev.probe.preview -c.extraMetadata.name=probe-preview -c.extraMetadata.productName=ProbePreview -c.extraMetadata.version=0.1.0-beta.1 -c.publish.channel=beta
```

Upload the DMGs, ZIPs, block maps and `beta-mac.yml` under the corresponding tag (for example `v0.1.0-beta.1`). Keep the preview app separate from Probe. Download the first DMG without authentication, install the app, publish the second prerelease, then check for updates, restart and verify the new version in Settings. Prerelease tags skip the stable workflow.

## Every release

1. Set the new `version` in `apps/desktop/package.json`, run `pnpm test`, and merge it. The workflow does not run the engine tests.
2. Tag that commit and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.
3. The workflow builds for Apple silicon and Intel, self-signs and uploads to a **draft** release. It refuses a tag that differs from the version.
4. Open the draft, try the `.dmg`, write the notes, and publish. **Publishing sends it to every user.** Leave all files in place: the app downloads the `.zip` and reads `latest-mac.yml`; the `.dmg` is for new users.

To withdraw a bad release, publish a higher version. Copies that already updated never go back.

## What the user sees

Probe looks for a new version 15 seconds after it opens and every 4 hours, and downloads it in the background. Then "Restart to update" appears above Settings in the sidebar, or in a message when the sidebar is closed. It asks first when a session is active. Without it, the update installs when the user quits. Settings, Updates shows the state and any problem; "Check for Updates…" in the Probe menu opens it.

Builds from `pnpm --filter @probe/desktop package` and `pnpm dev` do not update themselves.
