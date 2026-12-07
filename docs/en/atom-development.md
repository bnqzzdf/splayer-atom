# SPlayer Atom Development Setup

> Last updated: 2026-12-07

Lasting project constraints live in `AGENTS.md`. Runtime versions, TypeScript aliases, scripts, and CI gates are defined in `mise.toml`, `package.json`, `tsconfig*.json`, and `.github/workflows/dev.yml`.

## Quick start

```bash
mise install
pnpm install
pnpm dev
```

Building native addons on Linux requires `libasound2-dev`, `pkg-config`, and `clang`.

## Packaging and hardware validation

- Normal builds do not require the proprietary SDK; Diretta builds require `DIRETTA_SDK_ROOT` and an explicit CPU variant, and live Linux Diretta validation runs the Host process as root.
- See [Build and Packaging](./build-and-packaging.md), [Core Deployment](./core-deployment.md), [GentooPlayer / OpenRC](./gentooplayer-openrc.md), [Multi-architecture Build](./multiarch-build.md), and [Hardware Release Checklist](./hardware-release-checklist.md) for full procedures.
