# Multi-architecture / multi-CPU variant build and installation

> Last updated: 2026-12-15

This document covers Core builds for x86-64 (v1/v2/v3/v4/zen4) and aarch64 (arm64), the two
release packages, and the unified installer. The default install root is `/opt/splayer-atom-core`;
`--prefix` overrides it (for example `/audiosys` on an audiosys host).

## Build matrix

| Package               | Variant | Diretta | Notes                                       |
| --------------------- | ------- | ------- | ------------------------------------------- |
| `linux-x86_64-multi`  | `v1`    | No      | SDK 148 has no x86 v1 library, so ALSA-only |
| `linux-x86_64-multi`  | `v2`    | SDK 148 | SSE4.2 / POPCNT                             |
| `linux-x86_64-multi`  | `v3`    | SDK 148 | AVX2 / BMI2                                 |
| `linux-x86_64-multi`  | `v4`    | SDK 148 | AVX-512                                     |
| `linux-x86_64-multi`  | `zen4`  | SDK 148 | AMD Zen 4                                   |
| `linux-aarch64-multi` | `arm64` | SDK 148 | Native aarch64 build                        |

The x86 package does not contain arm64, and the arm package does not contain x86. The installer
checks package architecture and the variant table before writing system paths.

The installer selects a variant with `--cpu auto`. For manual selection, choose a variant
supported by the target CPU. A mismatched variant can trigger `SIGILL` when playback starts,
even if Core starts normally. The `v1` variant provides ALSA-only output.

## Build

### Five x86 variants

Inside the Debian 11 builder container, use one Core/Web/Node dependency base and compile only the
native addons per variant:

```bash
# v1: ALSA-only
env -u DIRETTA_SDK_ROOT -u DIRETTA_CPU_VARIANT \
  pnpm exec tsx scripts/atom/build-core-native.ts --output-dir out/native/v1

# v2/v3/v4/zen4
for v in v2 v3 v4 zen4; do
  DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK_148 DIRETTA_CPU_VARIANT=$v \
    pnpm exec tsx scripts/atom/build-core-native.ts \
      --require-diretta --diretta-variant=$v --output-dir out/native/$v
done
```

`out/native/<variant>/build.json` records that variant's `arch/diretta/direttaCpuVariant` and the Diretta SDK provenance (`direttaSdkProfile` / `direttaSdkFingerprint`); the packaged `runtime.json` carries the same fields.

### Native arm64

On an aarch64 build host (`.230` on this site):

```bash
DIRETTA_SDK_ROOT=/root/DirettaHostSDK_148 \
  sh scripts/atom/build-arm64-native.sh
```

This writes `out/native/arm64/{audio-engine.node,streaming-api.node,build.json}`. The script uses
`cargo build --release` to produce the cdylibs, renames them to NAPI `.node` files, and does not
depend on pnpm or the napi CLI.

### Packaging

Use a complete x86 artifact as the shared base (app/renderer/node_modules/runtime), place each
variant's native files plus `runtime.json` under `variants/`:

```bash
# x86 package
sh scripts/atom/package-multiarch.sh \
  --arch x86_64 \
  --base out/splayer-atom-core-...-linux-x64.tar.gz \
  --native-root out/native \
  --out out

# arm64 package
sh scripts/atom/package-multiarch.sh \
  --arch aarch64 \
  --base out/splayer-atom-core-...-linux-x64.tar.gz \
  --native-root /path/to/arm-native-root \
  --arm-node /path/to/node-v24.22.2-linux-arm64/bin/node \
  --arm-sqlite /path/to/prebuilds/linux-arm64.node \
  --out out
```

Package names:

```text
splayer-atom-core-<version>-<commit8>-<YYYYMMDD>-linux-x86_64-multi.tar.gz
splayer-atom-core-<version>-<commit8>-<YYYYMMDD>-linux-aarch64-multi.tar.gz
```

Package layout:

```text
<top>/
  app/ renderer/ node_modules/ runtime/ data/ docs/ service/ bin/
  variants/
    v1/native/{audio-engine.node,streaming-api.node,build.json}
    v1/runtime.json
    ...
    manifest.txt
  PACKAGE_ARCH
  install.sh
  SHA256SUMS
```

## Install

```bash
./install.sh --cpu auto
./install.sh --cpu v4
./install.sh --cpu v1                  # ALSA-only
./install.sh --prefix /audiosys/splayer-atom-core --cpu auto
./install.sh --init openrc --user splayer-atom
./install.sh --uninstall               # keeps data/
./install.sh --uninstall --purge
./install.sh --rollback
```

- The default install root is `/opt/splayer-atom-core`.
- Automatic selection: zen4 → v4 → v3 → v2 → v1; aarch64 → arm64.
- The installer copies the selected `variants/<variant>/native` to `native/` and the matching
  `runtime.json` to the root.
- Upgrades keep `data/` and back up program files to `.backup-<timestamp>`; systemd and OpenRC are
  both supported.
- v1 has no Diretta; choose v2/v3/v4/zen4 when Diretta is required.
- If the target directory is non-empty and does not look like an Atom install root, the installer
  refuses to overwrite it. Prefer a dedicated subdirectory such as
  `/audiosys/splayer-atom-core`. Use `--prefix /audiosys --force` only after confirming that
  `/audiosys` is a dedicated root and may be overwritten.

### AudioSys / Buildroot

When `/audiosys` and `/dpdk/diretta.sh` are present, the installer selects AudioSys mode automatically:

- without an explicit `--prefix`, it installs to `/audiosys/splayer-atom-core` (`/opt` is RAM-backed);
- `./install.sh --init audiosys` selects the mode explicitly;
- it writes an idempotent CONFIG `networkfs.sh` hook that recreates `/usr/local/bin/splayeratomctl`
  and the web-menu card on every boot;
- the card is `runners/zz_splayeratom_ctl.json`, group "01. Playback Settings", name
  `NN. SPlayer Atom Settings`;
- card actions: `status` / `start` / `stop` / `restart` / `update`; start/stop also toggles boot enable;
- `update` accepts `splayer-atom-core-*.tar.gz` and preserves `data/` and login state;
- `--uninstall` removes the hook, card, and link but keeps `data/`; `--purge` removes `data/` too.

Before replacing `networkfs.sh`, the installer backs it up as
`networkfs.sh.bak-splayeratom-<timestamp>`, strips the old section, and runs `sh -n`; a failed
check leaves the original file untouched.

## Gates

```bash
sh scripts/atom/check-multiarch-package.sh out/...-linux-x86_64-multi.tar.gz
sh scripts/atom/check-multiarch-package.sh out/...-linux-aarch64-multi.tar.gz
```

The check covers package name/architecture, variant table, ELF architecture, bundled Node,
better-sqlite3 prebuild, each `runtime.json`'s `arch/diretta/direttaCpuVariant`, the in-package
SHA256SUMS, `install.sh` syntax and permissions, and the absence of symlinks. The x86 package
additionally checks that v1 has `diretta=false`; the arm package allows arm64 only.
