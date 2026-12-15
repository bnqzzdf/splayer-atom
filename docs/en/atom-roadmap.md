# SPlayer Atom roadmap

> Last updated: 2026-12-15

## Product scope

SPlayer Atom manages local classical music libraries and plays high-fidelity audio for one user on a trusted LAN. The Core runs on Linux x86-64 or aarch64 with Node.js by default. Bun is experimental. Browsers share playback state with one active output at a time.

## Recently completed on `dev`

| Area              | Changes                                                                                                                                                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home and history  | The home page features a daily album pick. Listening history has separate views for recent albums and tracks.                                                                                                                    |
| Global search     | The search bar and results page share the selected source across the local library, media servers, and signed-in online services. Local results have tabs for works, composers, albums, and tracks.                              |
| Classical library | Refined work grouping across albums, recording comparisons, library navigation, and metadata review.                                                                                                                             |
| Large libraries   | The Core persists cached classical library queries. Composer and performer lists render visible rows and load artwork on demand.                                                                                                 |
| Squeezelite       | The Core streams to SlimProto clients without creating temporary audio files. It decodes ALAC in M4A containers to lossless PCM before streaming.                                                                                |
| Diretta rev2      | Diretta Source Direct supports protocol rev2 Targets: discovery, control-plane message ID translation, MS2 connections, and PCM/native DSD playback; the rev1 path remains compatible and build artifacts record SDK provenance. |

## Completed milestones

### Classical library management

| Phase                              | Features                                                                                                                                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · Metadata and presentation      | Read multi-value tags, multi-file CUE sheets, and SACD track data. Group movements by work and display disc titles, booklets, and scans. Queue and shuffle complete works.                                                                              |
| 2 · Works and recordings           | Group works across albums and box sets. Browse composers, works, and performers, combine Focus filters, and compare recordings. Repeat, skip, or reorder works and stop after the current work.                                                         |
| 3 · Editing and collecting         | Edit tags in bulk without changing source files, find missing tags, and look up MusicBrainz entries on demand. Save local favorites, group playlists by work, and review listening history and time-based statistics.                                   |
| 4 · Box sets and portable metadata | Detect original jacket box sets, search across discs, and rename or dissolve sets. Scan, import, and export `atom-metadata.json`. Improve recognition of single-movement works, movement subdivisions, and performer credits. Diagnose disk I/O errors. |

### Playback and deployment

- Outputs include Diretta Source Direct for PCM and native DSD, direct and processed ALSA playback, UPnP renderers, and Squeezelite clients. The player displays the signal path.
- Build packages from source for x86-64 and aarch64. Deployment options include systemd, OpenRC, and AudioSys.

## Next work

All four classical library phases are complete. No further phase is scheduled. Each release candidate still requires [hardware playback checks](./hardware-release-checklist.md) and [online service checks](./live-provider-acceptance.md) with real accounts.

## Versions and builds

Git history determines the `YYYY.M.D-N` version. Run `pnpm release:version` to see the current version. Prebuilt packages are currently unavailable. See [Build and packaging](./build-and-packaging.md) and the [multi-architecture guide](./multiarch-build.md).

Repository constraints are defined in [AGENTS.md](https://github.com/bnqzzdf/splayer-atom/blob/dev/AGENTS.md). Development workflows are in the [development guide](./atom-development.md).
