# Releasing AgentDeck

How to ship a new version of an Electron application, as wired up in this repo. The short
version: **bump the version in a PR, promote `stage` to `main`, tag `main`, approve the
workflow, publish the draft release.** Everything in between is automated.

## What's already in place

Three pieces make releases work; all are committed:

| Piece            | File                                                              | Role                                                                                                       |
| ---------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Packaging config | [electron-builder.yml](../electron-builder.yml)                   | Which artifacts to build per OS, app id, icon, `publish: github`                                           |
| Release workflow | [.github/workflows/release.yml](../.github/workflows/release.yml) | On a `v*` tag: test + build on macOS/Windows/Linux runners, upload artifacts to a **draft** GitHub release |
| App icon         | [build/icon.png](../build/icon.png)                               | electron-builder derives `.icns` (mac) and `.ico` (win) from this 1024×1024 PNG automatically              |

On GitHub, these settings guard the process:

- **Branch rulesets** on `main` and `stage`: changes arrive only through PRs, which need the
  maintainer's approval and all six CI checks green. Nobody can force-push or delete either branch.
- **Release-tag ruleset**: only repository admins can create, move or delete `v*` tags, so only
  the maintainer can start a release.
- **`production` environment**: the release job waits for the maintainer's approval plus a
  30-minute timer, can only run for `v*` tags, and is the only place the macOS signing secrets
  are stored.

### Artifacts produced per release

Users get an installer **and** an archive on every platform:

| Platform | Installer                                                          | Archive                                                            |
| -------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| macOS    | `AgentDeck-<version>-arm64.dmg`, `AgentDeck-<version>.dmg` (Intel) | `AgentDeck-<version>-arm64-mac.zip`, `AgentDeck-<version>-mac.zip` |
| Windows  | `AgentDeck-Setup-<version>.exe` (NSIS)                             | `AgentDeck-<version>-win.zip` (portable — unzip and run)           |
| Linux    | `AgentDeck-<version>.AppImage` (chmod +x and run)                  | `agentdeck_<version>_amd64.deb` (`sudo apt install ./…`)           |

Each installer and archive also gets a `.blockmap`, and every release carries `latest.yml`,
`latest-mac.yml` and `latest-linux.yml`. These are update metadata for `electron-updater`;
leave them attached so a future auto-updating build can find this release.

Want more formats later? Add targets in `electron-builder.yml` — e.g. `msi` or `portable`
(single-exe) for Windows, `snap`/`rpm`/`tar.gz` for Linux, `pkg` for macOS.

## Cutting a release, step by step

`main` and `stage` are protected by repository rulesets: nothing is pushed to them directly,
not even by the maintainer. A release therefore moves through pull requests, and only the tag
is pushed by hand. Only repository admins can create, move or delete `v*` tags, so pushing the
tag is the maintainer's job.

On your own PRs you'll see **Merge without waiting for requirements to be met (bypass rules)**
in the merge box: GitHub never lets a PR's author approve it, so admins may skip the review
requirement this way. Tick it only once all six checks are green; the checks themselves can't
be bypassed.

The examples use `0.1.3`; substitute your version.

1. **Make sure `stage` is green and contains `main`.** The previous release's back-merge
   (step 5) must be merged. Otherwise the promotion PR in step 3 is out of date and can't
   merge.

2. **Bump the version through a PR into `stage`.** The version in `package.json` is the single
   source of truth: electron-builder stamps it into every artifact name and the app's About
   info.

   ```bash
   git switch stage && git pull --ff-only
   git switch -c release/v0.1.3
   npm version 0.1.3 --no-git-tag-version   # updates package.json and package-lock.json
   git commit -am "release v0.1.3"
   git push -u origin release/v0.1.3
   gh pr create --base stage --title "release v0.1.3" --body "Bump the version to 0.1.3."
   ```

   When the checks are green, **squash and merge** it.

3. **Promote `stage` to `main`.**

   ```bash
   gh pr create --base main --head stage --title "Release v0.1.3" --body "Promote stage to main for v0.1.3."
   ```

   When the checks are green, merge it with **Create a merge commit** (not squash, so `main`
   and `stage` keep one shared history).

4. **Tag `main` and push the tag.** This is the trigger:

   ```bash
   git switch main && git pull --ff-only
   node -p "require('./package.json').version"   # must print 0.1.3
   git tag -a v0.1.3 -m "AgentDeck v0.1.3"
   git push origin v0.1.3
   ```

   Push only the one tag (not `--tags`). The commit is already on `main`, so this pushes no
   branch; branch rulesets don't apply to tags.

5. **Back-merge `main` into `stage`.** The promotion merge commit exists only on `main`;
   bring it back so the next promotion isn't out of date. This can run while the release
   builds.

   ```bash
   gh pr create --base stage --head main --title "Back-merge v0.1.3 into stage" --body "Sync stage with main after the v0.1.3 release."
   ```

   When the checks are green, merge it with **Create a merge commit**. Don't use the PR's
   **Update branch** button for this: it would push to `stage` directly, which is blocked.

6. **Approve the workflow run.** The `build` job runs in the `production` environment, which
   pauses until a required reviewer approves it, then waits out a 30-minute timer: a guard
   against a stray tag shipping binaries, and a last window to cancel. On every release:
   _Actions → the Release run → Review deployments → approve._ The environment only accepts
   `v*` tags, and its reviewer setup lives under _Settings → Environments → production_.

7. **Wait for the matrix.** Three runners (macOS, Windows, Linux) each run
   `npm test && npm run build && npx electron-builder --publish always`. electron-builder
   uploads each runner's artifacts to a **single shared draft release** named after the tag.
   Artifacts are also attached to the workflow run itself, so you can download and smoke-test
   them before publishing.

8. **Smoke-test at least one artifact per OS you can access.** Install the dmg / run the
   setup exe / `chmod +x` the AppImage; check the app opens and shows your sessions. Then
   go through the [tray checklist](testing/tray-checklist.md): the tray is native UI the e2e
   suite can't drive.

9. **Publish the draft.** _Releases → the draft → add release notes → Publish release._
   Nothing is public until this click. The moment it's published,
   `https://github.com/KingAdonay/AgentDeck/releases/latest` resolves to it and the GitHub API's
   `releases/latest` endpoint returns its assets, so anything linking to the latest release picks
   it up without changes.

## Releasing locally instead (no CI)

Useful for testing packaging or a hotfix when CI is down. You can only build your own OS's
artifacts (mac artifacts require a mac, etc.):

```bash
npm run dist                 # installers + archives in dist/
npx electron-builder --dir   # unpacked app only, fastest for a quick check
```

To upload local artifacts to a draft release: `GH_TOKEN=<token> npx electron-builder --publish always`.

## Code signing

### macOS: signed and notarized

macOS builds are signed with a **Developer ID Application** certificate and notarized by
Apple, so Gatekeeper opens them with no warning. This is configured by `hardenedRuntime: true`
and `notarize: true` under `mac:` in [electron-builder.yml](../electron-builder.yml), plus
five secrets on the `production` environment (_Settings → Environments → production_). Keep
them there rather than in repository secrets: environment secrets are only readable by a run
that passed the environment's approval, and only for `v*` tags.

| Secret                        | Value                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| `CSC_LINK`                    | base64 of the exported Developer ID `.p12` (`base64 -i DeveloperID.p12 \| pbcopy`) |
| `CSC_KEY_PASSWORD`            | the `.p12` export password                                                         |
| `APPLE_ID`                    | the Apple ID email of the developer account                                        |
| `APPLE_APP_SPECIFIC_PASSWORD` | generated at account.apple.com → Sign-In and Security → App-Specific Passwords     |
| `APPLE_TEAM_ID`               | 10-character Team ID from developer.apple.com/account → Membership details         |

The release workflow passes them to electron-builder **only on the macOS runner** (a separate
step), so the Apple certificate never reaches the Windows job. That step fails up front if any
secret is empty: electron-builder would otherwise skip signing silently and ship an unsigned dmg.

Notarization is an automated malware scan, not a review; it usually adds a few minutes to the
macOS job. To confirm a downloaded build:

```bash
spctl -a -vvv -t install /Applications/AgentDeck.app   # expect: source=Notarized Developer ID
```

Housekeeping:

- The Developer ID certificate is valid for 5 years; the Apple Developer membership renews
  yearly. If either lapses, the release job fails at signing — renew, re-export, and update
  `CSC_LINK` / `CSC_KEY_PASSWORD`.
- If you change your Apple ID password, app-specific passwords are revoked: generate a new one.
- Local `npm run dist` signs with the cert in your login keychain and, without the `APPLE_*`
  env vars, skips notarization with a warning. CI's `build` job has no cert and stays unsigned;
  both are fine for testing.

### Windows: unsigned

SmartScreen shows "Windows protected your PC" → **More info → Run anyway**. Put this in the
release notes. To sign, set `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` to a code-signing cert
(on the Windows step only) or use Azure Trusted Signing. An EV cert removes SmartScreen
warnings immediately; a standard cert builds reputation over weeks.

### Linux

No signing concept for AppImage/deb; nothing to do.

## Auto-updates (future)

`electron-updater` works out of the box with the GitHub provider already configured here:
install it, call `autoUpdater.checkForUpdatesAndNotify()` in the main process, and ship one
release so the _next_ one can auto-update. macOS builds are signed, so this is unblocked.

## Troubleshooting

- **No draft release appeared** — check the workflow has `permissions: contents: write`
  (it does) and that the tag matches `v*`. electron-builder infers the repo from
  `package.json`'s `repository` field.
- **Two draft releases for one tag** — runners raced to create the draft. Delete one and
  re-run the affected job, or just move its assets over.
- **`GH_TOKEN` errors on forks** — secrets don't flow to fork-triggered runs; releases must
  be tagged on this repo.
- **Version mismatch** — the artifact names come from `package.json`, not the tag. If you
  tag `v0.2.0` but `package.json` still says `0.1.0`, you get confusing artifacts. Bump the
  version (step 2) before tagging (step 4), always.
- **Push to `main` or `stage` rejected** (`GH013: Repository rule violations`) — expected:
  every change, the version bump included, goes through a PR.
- **Tag push rejected** — only repository admins can create `v*` tags. The same rule stops
  anyone else from moving or deleting one.
- **Promotion PR says the branch is out of date** — the previous back-merge (step 5) was
  skipped. Open and merge the back-merge PR first, then the promotion PR is up to date.
- **Tagged the wrong commit** — before publishing, delete the draft release, then
  `git push origin :refs/tags/v0.1.3 && git tag -d v0.1.3` and tag again. Never move a tag
  after its release is published: cut a new patch version instead.

## Release checklist

```
[ ] stage is green and contains main (last back-merge merged)
[ ] version bump PR (release/vX.Y.Z → stage) squash-merged
[ ] promotion PR (stage → main) merged with a merge commit
[ ] on main: git tag -a vX.Y.Z -m "AgentDeck vX.Y.Z" && git push origin vX.Y.Z
[ ] back-merge PR (main → stage) merged with a merge commit
[ ] approve the environment gate in Actions
[ ] all three matrix jobs green
[ ] smoke-test one artifact per available OS (macOS: opens with no Gatekeeper warning)
[ ] tray checklist (docs/testing/tray-checklist.md) on each available OS
[ ] write release notes (mention the Windows SmartScreen "Run anyway" step)
[ ] publish the draft
[ ] verify releases/latest lists every platform's artifacts
```
