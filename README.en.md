# SPlayer Atom

[![Build Dev](https://github.com/bnqzzdf/splayer-atom/actions/workflows/dev.yml/badge.svg?branch=dev)](https://github.com/bnqzzdf/splayer-atom/actions/workflows/dev.yml?query=branch%3Adev)
[![Commits on dev](https://img.shields.io/github/commit-activity/t/bnqzzdf/splayer-atom/dev?label=commits)](https://github.com/bnqzzdf/splayer-atom/commits/dev/)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL%20v3-blue)](./LICENSE)

[简体中文](./README.md) · **English**

SPlayer Atom is a Linux music player for local classical music collections and high-fidelity playback. It is based on [SPlayer-Next](https://github.com/SPlayer-Dev/SPlayer-Next).

The Core runs in the background. Computers, tablets, and phones on your LAN control the same player from a browser. Playback continues when you close the page.

## Features

- **Browse the library** by composer, work, performer, or box set. Filter by period, label, or audio format. Switch between your library, media servers, and online services. Local search groups results into works, composers, albums, and tracks.
- **Compare recordings** of the same work. View conductors, orchestras, years, audio formats, and movement durations side by side.
- **Manage your library** with incremental scans, CUE and stereo SACD track splitting, original jacket box set detection, booklet browsing, missing tag reports, and MusicBrainz lookup. Edit tags in bulk without modifying the original files or import and export metadata with `atom-metadata.json`.
- **Queue complete works** for immediate or later playback, or repeat a single work. Shuffle works while keeping movements in order, or stop after the current work.
- **Track your listening** with local favorites, playlists, recent albums and tracks, listening time statistics, and ListenBrainz.
- **Playback and extensions** include gapless playback, fullscreen cover art, word-by-word and bilingual lyrics, downloads, and LX Music `user_api` plugins.

## Audio output

One output is active at a time. The player shows the signal path.

| Output | Playback device | Lossless PCM passthrough | Lossless DSD transmission | DSP |
| --- | --- | :---: | :---: | :---: |
| ALSA | Local sound card or DAC | ✓ | ✓ | ✓ |
| Diretta\* | Diretta Target | ✓ | ✓ | — |
| UPnP | UPnP renderer | ✓ | ✓ | — |
| Squeezelite | SlimProto client | ✓ | ✓ | — |

The table shows the Core’s output capabilities. ALSA supports direct playback and processed PCM. Diretta strictly follows Source Direct. For UPnP and Squeezelite, the receiving device and its configuration determine the final audio output mode.

\* Diretta output requires a Core [built with the Diretta Host SDK](#packaging-and-deployment). SPlayer Atom provides only the integration code. The respective rights holders retain copyright in the Diretta software and SDK. Their use is subject to [Diretta’s licensing terms](https://help.diretta.link/support/solutions/articles/73000661107-diretta-host-sdk).

## Build and run from source

Prebuilt packages are currently unavailable. Build on Linux x86-64 or aarch64 with Git, stable Rust, Node.js 24.22.2, and pnpm 11.5.2. Node.js is the default runtime. Bun 1.4.4 is experimental.

This Debian / Ubuntu example uses mise to install Node.js, pnpm, and Bun. Skip `mise install` if Node.js and pnpm are already installed.

```bash
sudo apt-get install --no-install-recommends -y build-essential libasound2-dev pkg-config clang
git clone --branch dev https://github.com/bnqzzdf/splayer-atom.git
cd splayer-atom
mise install
pnpm install
pnpm build
pnpm start
```

Open `http://<host IP>:14558` in a browser. For access through a domain name or reverse proxy, allow the hostname in `ATOM_ALLOWED_HOSTS`.

### Packaging and deployment

Run `pnpm package:core:bundled` from the repository root to create an archive with Node.js included in `out/`. Extract it into the installation directory and run `./bin/splayer-atom-core` there. Keep `data/` when upgrading.

Diretta builds require the Diretta Host SDK. Select a [CPU variant](./docs/en/multiarch-build.md#build-matrix) for the target host. This example uses `v2`.

```bash
DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK \
  pnpm exec tsx scripts/atom/build-core-system.ts --bundle-runtime --require-diretta --diretta-variant=v2
```

See [Build and packaging](./docs/en/build-and-packaging.md) for package options and [Core deployment and upgrades](./docs/en/core-deployment.md) for service installation.

## Development

```bash
pnpm install
pnpm dev    # builds debug native modules, then starts the Core and Web dev servers
```

### Checks before committing

```bash
pnpm typecheck && pnpm lint && pnpm test
cargo clippy --workspace --all-targets
cargo test --workspace
```

The Core lives in `core/`, the web UI in `src/`, and the Rust audio engine in `native/`.

## Documentation

- [User guide](./docs/en/guide.md)
- [Core deployment and upgrades](./docs/en/core-deployment.md) · [GentooPlayer (OpenRC) service management](./docs/en/gentooplayer-openrc.md)
- [Build and packaging](./docs/en/build-and-packaging.md) · [Multi-architecture installation](./docs/en/multiarch-build.md)
- [Development setup](./docs/en/atom-development.md) · [Roadmap](./docs/en/atom-roadmap.md)
- [Plugin development](./docs/en/plugins/)
- [Hardware release acceptance](./docs/en/hardware-release-checklist.md)

English docs live in [`docs/en/`](./docs/en/). Run `pnpm docs:dev` to preview the docs site locally.

## License

[GNU AGPL v3.0](./LICENSE)
