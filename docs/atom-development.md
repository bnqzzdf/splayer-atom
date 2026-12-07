# SPlayer Atom 开发环境

> 最后更新：2026-12-07

项目长期约束见 `AGENTS.md`。Node/Bun/pnpm 版本固定在 `mise.toml` 与 `package.json`；目录结构、TypeScript 别名、构建脚本与 CI 门禁以 `package.json`、`tsconfig*.json` 和 `.github/workflows/dev.yml` 为准。

## 快速开始

```bash
mise install
pnpm install
pnpm dev
```

Linux 本地构建原生模块需要 `libasound2-dev`、`pkg-config` 与 `clang`。

## 实机与打包要点

- 普通构建不依赖专有 SDK；Diretta 构建需显式设置 `DIRETTA_SDK_ROOT` 与 CPU 变体，且 Linux 实机 Diretta 连接/播放验收需以 root 运行 Host 进程。
- 详细打包、部署与硬件验收流程见[构建与打包](./build-and-packaging.md)、[Core 部署](./core-deployment.md)、[GentooPlayer / OpenRC](./gentooplayer-openrc.md)、[多架构构建与安装](./multiarch-build.md)与[硬件发布验收清单](./hardware-release-checklist.md)。
