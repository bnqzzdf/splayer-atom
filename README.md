# SPlayer Atom

> 最后更新：2026-12-13

**简体中文** · [English](./README.en.md)

SPlayer Atom 是面向**本地古典音乐管理与高保真直通播放**的 Linux 音乐播放器，基于 [SPlayer-Next](https://github.com/SPlayer-Dev/SPlayer-Next) 修改。Core 默认采用 Node.js，也提供共用源码与打包流程的实验性 Bun 运行时。

它作为后台服务常驻运行，局域网内的电脑、平板、手机用浏览器打开即可控制。关掉网页不影响播放，多台设备看到的是同一份播放状态。适合装在音乐服务器或 HiFi 主机上长期使用。

## 功能

- **本地古典曲库管理**：
  - 多值标签提取（FLAC / Vorbis / ID3v2 / MP4 / APE / WAV / AIFF / DSF / DFF）、多 FILE CUE 与 SACD 立体声分轨、多碟/大套装碟片副标题与目录册页/扫描图（PDF / 扫描图 / 抓轨日志）索引；精确识别独立单乐章作品、子乐章编号（如 `Ia` / `IVa-b`）及演职员/指挥/乐团拆分
  - **作曲家 / 作品 / 演绎者 / 套装**一级浏览与跨专辑、跨大套装自动作品归并，支持**原封大套装（Original Jacket Box Set）**自动识别（目录编号型与发行系列前缀型）、原封封面网格、跨碟检索、手动重命名/解散与专辑页折叠套装单碟
  - **多录音版本对比**（年份、指挥、乐团、规格、各乐章计时）与 **Focus 多维分面筛选**（作曲家、演绎者、时期、厂牌、DSD/Hi-Res/CD 格式、套装/SACD/CUE 容器、年代）
  - **非破坏性元数据覆盖层**与**便携侧车元数据（`atom-metadata.json`）**（扫描只读加载，Web 端导出/导入；默认不改写只读 NAS / SACD ISO / CUE 原文件，可选写回可写文件）、缺失元数据巡检、按需 MusicBrainz 识别与底层磁盘 `EIO` 读写故障诊断提示
  - 本机实体级收藏（作品 / 录音版本 / 作曲家 / 专辑 / 演绎者）、作品分组本地歌单与拖拽排序、按聆听时长加权的古典统计与统一 Core 听歌历史
- **作品级播放与队列**：整部作品原子播放/插队/追加、保留乐章顺序的作品级随机、单部作品循环、上一部/下一部作品跳转、播完当前作品后定时停止、队列作品分组与重排、全屏古典上下文面板与 Source Direct 信号路径透明展示
- **歌词**：LRC、QRC、YRC、KRC、TTML、LyS、SRT、ASS，支持逐字和双语显示
- **音频输出**
  - ALSA：直通模式或均衡器/响度/变速处理模式
  - Diretta：严格 Source Direct，采样率、位深、声道原样输出，DSD 原生传输，不做任何处理；目标设备不支持的格式会直接报错
  - UPnP 渲染器：SACD DST 轨默认直通 DST 压缩 DFF；Renderer 不支持时可切换 DSF 兼容转码
- **其他**：经典 / 全屏封面播放页、无缝播放、插件（兼容 LX Music `user_api` 脚本）、ListenBrainz 听歌记录（支持 MBID）、下载、播放统计

## 下载与安装

预编译包从 [GitHub Releases](https://github.com/bnqzzdf/splayer-atom/releases) 获取，按架构分两个包：

- `linux-x86_64-multi`：包含 `v1/v2/v3/v4/zen4`；`v1` 为 ALSA-only，其余带 Diretta。
- `linux-aarch64-multi`：包含 `arm64`，带 Diretta。

```bash
tar -xzf splayer-atom-core-*-linux-x86_64-multi.tar.gz
cd splayer-atom-core-*-linux-x86_64-multi
sudo ./install.sh --cpu auto
```

安装器默认安装到 `/opt/splayer-atom-core`，自动按 CPU 选择变体，保留已有 `data/`，
并支持 systemd / OpenRC。OpenRC 目标机（如 GentooPlayer）同样使用 `./install.sh --init auto`。
AudioSys/Buildroot 会自动识别并安装到 `/audiosys/splayer-atom-core`，同时写入 CONFIG 开机钩子与
「01. 播放设置 → SPlayer Atom 设置」网页菜单卡片；也可显式执行 `./install.sh --init audiosys`。

然后用浏览器打开 `http://<主机 IP>:14558`。

- 通过域名或反向代理访问时，需要用 `ATOM_ALLOWED_HOSTS` 放行对应域名。
- 曲库、设置和登录凭据都在安装目录下的 `data/` 里，升级时要保留。升级与回滚步骤见 [Core 部署与升级](./docs/core-deployment.md)。
- 多架构构建、包结构和安装参数见 [多架构构建与安装](./docs/multiarch-build.md)。
- 如果只能从源码构建，见下文[从源码构建](#从源码构建)。

## 从源码构建

需要：

- Linux x86-64 或 aarch64
- Node.js 24.22.2（打包脚本会校验版本；Node Core 日常运行 `>=22.19.0`）
- Bun 1.4.4（仅构建或运行 Bun Flavor 时需要）
- pnpm `>=10`
- Rust stable
- ALSA 开发头文件、Clang、pkg-config

Debian / Ubuntu 安装系统依赖：

```bash
sudo apt-get install --no-install-recommends -y libasound2-dev pkg-config clang
```

打包：

```bash
pnpm install
pnpm package:core            # 使用主机上的 Node.js
pnpm package:core:bundled    # 安装包自带 Node.js
pnpm package:core:bun        # 使用主机上的 Bun
pnpm package:core:bun:bundled # 安装包自带 Bun
```

仓库的 `mise.toml` 固定 Node `24.22.2` 和 Bun `1.4.4`；可先执行 `mise install`。
构建脚本共用一套源码和验收流程；也可直接传入 `--runtime=node|bun` 与
`--bundle-runtime`，Bun 构建时通过 `ATOM_BUN_BIN` 指定 Bun 可执行文件。
Node 保持默认正式构建，Bun Flavor 尚需目标设备的长期播放、插件及部署验收，不是正式发布物。
参见[构建与打包](./docs/build-and-packaging.md#core-package)。

带 Diretta 的版本需要提供 Diretta Host SDK，并按目标 CPU 选择变体（`v2` / `v3` / `v4` / `zen4`，见 [CPU 变体](./docs/multiarch-build.md#构建矩阵)）：

```bash
DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK \
  pnpm exec tsx scripts/atom/build-core-system.ts --require-diretta --diretta-variant=v2
```

更多选项见 [构建与打包](./docs/build-and-packaging.md)。

## 开发

```bash
pnpm install
pnpm dev    # 构建 debug 版原生模块，并启动 Core 与 Web 开发服务
```

提交前检查：

```bash
pnpm typecheck && pnpm lint && pnpm test
cargo clippy --workspace --all-targets
cargo test --workspace
```

目录结构：

| 目录                       | 内容                                                                    |
| -------------------------- | ----------------------------------------------------------------------- |
| `core/`                    | Core（Node/Bun）：曲库、队列、播放控制、HTTP / WebSocket 接口 |
| `src/`                     | Web 控制界面（Vue 3）                                                   |
| `native/`                  | Rust 原生模块：音频引擎、协议扩展与 Diretta SDK 绑定                     |
| `shared/types/`            | Core 与 Web 共用的类型定义                                              |
| `scripts/atom/`、`docker/` | 构建与打包脚本                                                          |

## 文档

- [使用指南](./docs/guide.md)
- [Core 部署与升级](./docs/core-deployment.md) · [GentooPlayer（OpenRC）服务管理](./docs/gentooplayer-openrc.md)
- [构建与打包](./docs/build-and-packaging.md)
- [开发环境](./docs/atom-development.md) · [路线图](./docs/atom-roadmap.md)
- [插件开发](./docs/plugins/)
- [硬件发布验收](./docs/hardware-release-checklist.md)

英文文档在 [`docs/en/`](./docs/en/)。`pnpm docs:dev` 可在本地预览文档站。

## 许可证

[GNU AGPL v3.0](./LICENSE)
