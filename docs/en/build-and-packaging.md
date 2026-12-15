# SPlayer Atom Build and Packaging

> Last updated: 2026-12-15

This covers Linux x86-64/aarch64 Core + Web Control builds. **Node is the default release baseline**;
Bun is an **experimental runtime flavor** using the same build and artifact verification pipeline,
pending playback and release acceptance. See the [multi-architecture guide](./multiarch-build.md) for the x86 and arm64 release build matrix.

## Build targets

| Target      | Command             | Output                                               |
| ----------- | ------------------- | ---------------------------------------------------- |
| Native      | `pnpm build:native` | `out/native/audio-engine.node`, `streaming-api.node` |
| Core JS     | `pnpm build:core`   | `out/core/`                                          |
| Web Control | `pnpm build:web`    | `out/renderer/`                                      |
| Full build  | `pnpm build`        | all of the above                                     |

The ALSA audio addon excludes dynamic dependencies on PipeWire and PulseAudio. The streaming addon
uses Rustls and the target system's CA certificates, without dynamic OpenSSL libraries.

## Environment

- Linux x86-64 or aarch64 (see [multi-architecture build](./multiarch-build.md))
- **Runtime requirement**: Node system packages require host Node `>=22.19.0`; Bun system packages require host Bun (project-tested `1.4.4`); bundled packages carry the selected runtime
- **Build requirement**: packaging **any** flavor requires the build-process Node to be **exactly `24.22.2`**; Bun flavors additionally require Bun (pinned to `1.4.4`)
- pnpm `>=10`
- `mise.toml` pins Node `24.22.2` / Bun `1.4.4`; `mise install` can provision both
- Rust stable
- ALSA headers, Clang, pkg-config
- `libarchive-tools`: needed only by the CI dependency install line (`.github/workflows/dev.yml:54-58`); no repository script uses it (packaging and extraction both use GNU `tar`), so local builds can omit it

## Full build

```bash
pnpm build
```

The order is: native → Node/Web typecheck → Core bundle → Web bundle.

## Core package

System runtime:

```bash
pnpm package:core
```

Bundled runtime:

```bash
pnpm package:core:bundled
```

Experimental Bun flavor:

```bash
pnpm package:core:bun          # system-runtime
pnpm package:core:bun:bundled  # bundled-runtime
```

All four commands share `scripts/atom/build-core-system.ts`. Use `--runtime=node|bun` and
`--bundle-runtime` directly, or `ATOM_BUN_BIN` to select Bun.

Artifacts:

```text
out/splayer-atom-core-<version>-<commit>-<YYYYMMDD>-<HHMMSS>[-diretta-<variant>]-system-linux-x64.tar.gz
out/splayer-atom-core-<version>-<commit>-<YYYYMMDD>-<HHMMSS>[-diretta-<variant>]-bundled-linux-x64.tar.gz
```

These are Node filenames; Bun adds `-bun` immediately before `-system` or `-bundled`.
Bundled Bun uses `runtime/bin/bun`. Long-running playback, plugins, and deployment still require
verification on target devices. The Bun plugin Host's VM Context does not isolate malicious plugins.

The version comes from the [commit history](#release-tags). The filename also includes the packaging timestamp in `YYYYMMDD-HHMMSS` format.
Set `ATOM_BUILD_DATE=YYYYMMDD` when a reproducible build **content** is required; set `ATOM_BUILD_TIME=HHMMSS`
as well when the artifact **name** must also be reproducible. `runtime.json` only records the human-readable
`buildDate` (date), so fixing `ATOM_BUILD_DATE` alone already reproduces byte-identical content.

`<commit>` is the 8-character short commit (from `git rev-parse HEAD`, or the `commit=` field of the
`SOURCE_COMMIT` file shipped inside a source package). It always matches `runtime.json.atomCommit`
and the commit shown on the Web Control's About page — **a tarball alone tells you which commit it
was built from**, with no need to unpack and read `runtime.json`.

### The commit must exist and be published

The commit in the artifact name and in `runtime.json` is the only evidence of which source a build
came from, so it must be **real**: not merely SHA-shaped, but an actual commit object in the
repository and reachable from a **network remote** (`origin` and friends on `http(s)`/`ssh`). A
local-path or `file://` reference repository never counts — such a commit exists only on the build
host.

Staging fails otherwise instead of producing a tarball with an untraceable commit. A source package
without `.git` must prove the commit itself:

```text
commit=<sha>
version=2026.12.15-2
dirty=false
date=<iso>
remote=https://github.com/bnqzzdf/splayer-atom.git
published=true
```

`published=true` is honored only together with a network `remote`; with a local-path `remote` the
identity is treated as unpublished.

For local experiments that explicitly do not need a release identity:

```bash
pnpm exec tsx scripts/atom/build-core-system.ts --bundle-runtime --allow-unpublished
```

It **only skips the check**; it never turns the identity into a published one, and such an artifact
must not be delivered as a release.

The staging contents include the Core JS, Web Control, both in-house native addons, runtime
dependencies such as `better-sqlite3`, `runtime.json`, LICENSE, the launcher and the deployment guide,
plus **two parallel service definitions**: the systemd unit with `install-systemd.sh`, and the OpenRC
script with `install-openrc.sh` (for targets without systemd such as GentooPlayer; see
[GentooPlayer (OpenRC) Service Management](./gentooplayer-openrc.md)).

Both flavors contain the same Core JS, Web Control, project-built addons, runtime dependencies
(including `better-sqlite3`), protocol, and data schema.

## Source packages

```bash
pnpm package:source
```

Exports the current **published commit** into
`out/splayer-atom-dev-<version>-<shortCommit>-src-<YYYYMMDD>-<HHMMSS>.tar.gz` plus a `.sha256`
sidecar. The content comes from the commit itself rather than the worktree, so the `SOURCE_COMMIT`
inside the package corresponds exactly to it, and the file is rendered by the same function in
`scripts/atom/sourceIdentity.ts` that the build side parses.

The commit must be published and the worktree clean: the entire value of a source package is
"fetching the same source by commit from the package", so one that cannot prove itself must not be
produced.

A clean-room build from such a package must first fetch that commit from the network remote declared
in `SOURCE_COMMIT` and verify the unpacked tree matches it before building; the build side re-checks
publication independently.

## Release tags

The version is `YYYY.M.D-N`. The date uses the Git committer timestamp in Beijing time (UTC+8).
The sequence counts commits on that date along the first-parent history up to and including the selected commit.
It starts at 1 each day. A merge counts once. Rebuilding a commit keeps the version, even on another day.
Compare all four numbers numerically. For example, `2026.12.15-10` follows `2026.12.15-9`.

Use a full clone (`git fetch --unshallow` for shallow clones). Source archives carry the version in `SOURCE_COMMIT`.
For local builds that supply `ATOM_COMMIT` without Git, also set `ATOM_APP_VERSION`.
The version in `package.json` stays at `0.0.0`. Build and tag commands leave it unchanged.

```bash
pnpm release:version        # show the current commit version
pnpm release:tag            # create the local tag and print the push command
pnpm release:tag --push     # create and push it
pnpm release:tag --dry-run  # check only
```

The release tag is `v<version>`, for example `v2026.12.15-2`. Create it on the selected `dev` commit.

Tagging enforces a published identity, a clean worktree, and the absence of `v<version>` locally and
on the remote, so a tag always points at a commit that is findable in the shared repository.

## Release identity

`runtime.json` records only Atom's own identity and the runtime contract. The field list follows
`scripts/atom/stage-core-system.ts:270-307`:

- `productName`
- `atomVersion`
- `buildDate`
- `atomCommit`
- `sourceDirty`
- platform / arch
- Node compatibility/build reference (`nodeRange` / `nodeReference`) and embedded runtime flags
  (`nodeBundled` / `bunBundled`)
- `runtime.name/version/pluginHost`: runtime flavor, version and plugin Host flavor
- `betterSqlite3`: the `better-sqlite3` version actually staged into the artifact
- Core protocol version
- data schema versions
- `capabilities` (including the `diretta` capability bit)
- `diretta`: whether this artifact carries Diretta
- `direttaSdkRelease`: **always present**; `null` for builds without Diretta (the pinned SDK release otherwise)
- `direttaSdkProfile`: `blue-148-rev1` / `legacy-148-rev1`; `null` without Diretta
- `direttaSdkFingerprint`: SHA-256 of the key SDK headers; `null` without Diretta
- `direttaCpuVariant`: `v2` / `v3` / `v4` / `zen4`; `null` without Diretta

Formal releases should have `sourceDirty=false`.

## Diretta

A normal build does not require the proprietary SDK. A formal Diretta artifact must provide the supported SDK and request the required gate:

```bash
DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK \
  pnpm exec tsx scripts/atom/build-core-system.ts \
    --require-diretta --diretta-variant=v2
```

The SDK release must match the version pinned by the repository, and its headers must use the rev1-compatible layout (Blue 261116 or official 148.1); a missing or mismatched SDK fails before staging (`scripts/atom/build-core-native.ts:51-56`). Blue 20261208 and other rev2 exact-version-gate layouts are rejected explicitly. The SDK itself is not bundled. At runtime, `bridge.cpp` detects the Target-reported `version` and applies rev2 control-plane ID translation plus MS2 connection adaptation, while keeping the rev1 path unchanged.

## Debian 11 package

The Debian 11 builder uses glibc 2.31 inside a container. By default it produces a system-runtime
package without Diretta, requiring Node `>=22.19.0` on the target machine:

```bash
pnpm package:core:debian11 --without-diretta
```

Use `--allow-unpublished` to build a local test package from an unpushed commit.

```bash
pnpm package:core:debian11 --without-diretta --allow-unpublished
```

Release packages still require the current commit to be reachable from a network remote.

Add `--bundle-runtime` to include Node:

```bash
pnpm package:core:debian11 --without-diretta --bundle-runtime
```

To include Diretta, provide the path to SDK 148 and select the target CPU variant:

```bash
DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK_148 \
  pnpm package:core:debian11 --with-diretta --diretta-variant=v3
```

`v2`, `v3`, `v4`, and `zen4` select the SDK's x86-64 library variant — the variant decides whether
the artifact **can run on the target CPU at all**, not merely how fast it is; see
[build matrix](./multiarch-build.md#build-matrix). The SDK is mounted read-only at build time and its files are never
placed into the artifact. The script checks the glibc version of the native addons, the Diretta
capability bit, and startup of the artifact. After validation, the archive is renamed to
`out/*-debian11-without-diretta.tar.gz` and `out/*-debian11-with-diretta-<variant>.tar.gz`.
SDK 148's ACQUA library uses an old-glibc compatibility shim for integer parsing.

The builder keeps `node_modules` and the pnpm store in Docker volumes, rebuilds `better-sqlite3`
inside Debian 11, and rejects native artifacts requiring newer than glibc 2.31. It uses the Tsinghua
Debian main/updates mirrors and a fixed Debian security snapshot for explicit package installation
only. It does not install or enable unattended security updates.

The container definition is in [`docker/atom-debian11/`](https://github.com/bnqzzdf/splayer-atom/tree/dev/docker/atom-debian11). The builder uses host networking by default and reuses an existing `splayer-atom-debian11-builder:latest` image instead of running `docker build` again. Set `ATOM_DEBIAN11_NETWORK=default` to use bridge networking.

## fnOS installation package

Add the fnOS `fnpack` executable to `PATH` on the build host, then run:

```bash
pnpm package:core:fnos
```

The command builds and verifies a Debian 11 x86-64 system-runtime archive, then packages that
archive as `out/*-fnos.fpk`. It defaults to a build without Diretta and accepts the Diretta options
above. The manifest declares `nodejs_v24`, which the fnOS App Center installs.

The FPK uses the Core version. The fnOS workflow builds the selected commit without pushing a version change to `dev`.
For local testing, pass `--allow-unpublished`.

Upload the `.fpk` using Manual Install in the fnOS App Center. The desktop entry opens Web Control
on port `14558` by default. Grant access to music folders in the fnOS app settings to add them to
the library. Core stores persistent data in `$TRIM_PKGVAR/data` and cache files in
`$TRIM_PKGTMP/cache`.

## Artifact smoke

`scripts/atom/build-core-system.ts` runs staging and the final artifact checks in the formal build
chain. The checks include:

- runtime metadata
- native addon load
- plugin-host IPC
- Core `/api/info`, session, library, cache
- the Web root page
- startup / SIGTERM
- whether bundled-runtime really uses its embedded Node or Bun; Bun plugin Host IPC

## CI

`.github/workflows/dev.yml` builds Core/Web on `ubuntu-24.04` Linux x86-64 with Node `24.22.2`
and Rust `1.98.0`. The workflow runs `pnpm typecheck`, `pnpm lint`, `pnpm test`,
`cargo clippy --workspace --all-targets`, `pnpm test:native`, `pnpm build`, and
`pnpm package:core` in order, then uploads
`out/splayer-atom-core-*-system-linux-x64.tar.gz` with `actions/upload-artifact`
(`.github/workflows/dev.yml:66-91`). The Debian 11 container is a separate packaging environment.
Record the actual build environment, source commit, and artifact hash for a release.

## Release gates

```bash
pnpm typecheck
pnpm test
pnpm lint
pnpm build
pnpm package:core
pnpm release:version
pnpm release:tag --dry-run
pnpm docs:build
pnpm docs:stamp:check
cargo check --workspace
cargo test --workspace
git diff --check
```

See [Core Deployment](./core-deployment.md) and the [Hardware Release Checklist](./hardware-release-checklist.md).
