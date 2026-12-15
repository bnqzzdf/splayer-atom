# SPlayer Atom

[![Build Dev](https://github.com/bnqzzdf/splayer-atom/actions/workflows/dev.yml/badge.svg?branch=dev)](https://github.com/bnqzzdf/splayer-atom/actions/workflows/dev.yml?query=branch%3Adev)
[![Commits on dev](https://img.shields.io/github/commit-activity/t/bnqzzdf/splayer-atom/dev?label=commits)](https://github.com/bnqzzdf/splayer-atom/commits/dev/)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL%20v3-blue)](./LICENSE)

**简体中文** · [English](./README.en.md)

SPlayer Atom 是一款基于 [SPlayer-Next](https://github.com/SPlayer-Dev/SPlayer-Next) 的 Linux 音乐播放器，支持本地古典曲库管理和高保真播放。

Core 在后台运行。局域网内的电脑、平板和手机通过浏览器共享播放状态，关闭网页不影响播放。

## 功能

- **浏览与搜索**　按作曲家、作品、演绎者或套装浏览，按时期、厂牌和音频格式筛选。可切换本机曲库、媒体服务器和在线平台。本机搜索结果分为作品、作曲家、专辑和曲目。
- **录音对比**　并排查看同一作品不同录音的指挥、乐团、年份、音频规格和各乐章时长。
- **曲库整理**　支持增量扫描、CUE 和 SACD 立体声分轨、原封大套装识别、册页浏览、缺失标签巡检和 MusicBrainz 识别。可在不改写原文件的情况下批量编辑标签，也可用 `atom-metadata.json` 导入导出元数据。
- **作品播放**　可将整部作品加入队列、优先播放或循环播放。按作品随机播放时保留乐章顺序，也可设置在当前作品结束后停止。
- **聆听记录**　支持本机收藏、歌单、最近播放的专辑和单曲、聆听时长统计及 ListenBrainz。
- **播放与扩展**　支持无缝播放、全屏封面、逐字与双语歌词、下载和 LX Music `user_api` 插件。

## 音频输出

一次使用一个输出设备。播放页可查看信号路径。

| 输出 | 播放设备 | PCM 无损直通 | DSD 无损传输 | DSP 处理 |
| --- | --- | :---: | :---: | :---: |
| ALSA | 本机声卡或 DAC | ✓ | ✓ | ✓ |
| Diretta\* | Diretta Target | ✓ | ✓ | — |
| UPnP | UPnP Renderer | ✓ | ✓ | — |
| Squeezelite | SlimProto 客户端 | ✓ | ✓ | — |

表中列出 Core 的输出能力。ALSA 支持直通与 PCM 处理两种模式。Diretta 严格遵循 Source Direct。UPnP 和 Squeezelite 的最终音频输出方式取决于接收端及其配置。

\* 使用 Diretta 输出，须在[构建 Core](#打包与部署) 时集成 Diretta Host SDK。本项目仅提供适配代码。Diretta 软件及其 SDK 的版权归各自权利人所有，使用须遵守 [Diretta 官方许可条款](https://help.diretta.link/support/solutions/articles/73000661107-diretta-host-sdk)。

## 从源码构建与运行

目前未提供预编译安装包。构建环境为 Linux x86-64 或 aarch64、Git、Rust stable、Node.js 24.22.2 和 pnpm 11.5.2。默认使用 Node.js，Bun 1.4.4 为实验选项。

以下以 Debian / Ubuntu 为例，使用 mise 安装 Node.js、pnpm 和 Bun。已安装 Node.js 和 pnpm 可跳过 `mise install`。

```bash
sudo apt-get install --no-install-recommends -y build-essential libasound2-dev pkg-config clang
git clone --branch dev https://github.com/bnqzzdf/splayer-atom.git
cd splayer-atom
mise install
pnpm install
pnpm build
pnpm start
```

启动后，用浏览器打开 `http://<主机 IP>:14558`。通过域名或反向代理访问时，用 `ATOM_ALLOWED_HOSTS` 放行对应域名。

### 打包与部署

在仓库根目录执行 `pnpm package:core:bundled`，可在 `out/` 下生成自带 Node.js 的归档包。将归档解压到安装目录，在该目录运行 `./bin/splayer-atom-core`。升级时保留 `data/`。

Diretta 构建另需 Diretta Host SDK，按[构建矩阵](./docs/multiarch-build.md#构建矩阵)选择 CPU 变体。以下以 `v2` 为例。

```bash
DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK \
  pnpm exec tsx scripts/atom/build-core-system.ts --bundle-runtime --require-diretta --diretta-variant=v2
```

其他打包选项见[构建与打包](./docs/build-and-packaging.md)，服务安装见[Core 部署与升级](./docs/core-deployment.md)。

## 开发

```bash
pnpm install
pnpm dev    # 构建 debug 版原生模块，并启动 Core 与 Web 开发服务
```

### 提交前检查

```bash
pnpm typecheck && pnpm lint && pnpm test
cargo clippy --workspace --all-targets
cargo test --workspace
```

Core 位于 `core/`，Web 控制界面位于 `src/`，Rust 音频引擎位于 `native/`。

## 文档

- [使用指南](./docs/guide.md)
- [Core 部署与升级](./docs/core-deployment.md) · [GentooPlayer（OpenRC）服务管理](./docs/gentooplayer-openrc.md)
- [构建与打包](./docs/build-and-packaging.md) · [多架构构建与安装](./docs/multiarch-build.md)
- [开发环境](./docs/atom-development.md) · [路线图](./docs/atom-roadmap.md)
- [插件开发](./docs/plugins/)
- [硬件发布验收](./docs/hardware-release-checklist.md)

英文文档在 [`docs/en/`](./docs/en/)。`pnpm docs:dev` 可在本地预览文档站。

## 许可证

[GNU AGPL v3.0](./LICENSE)
