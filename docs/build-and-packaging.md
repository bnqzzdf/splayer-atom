# SPlayer Atom 构建与打包

> 最后更新：2026-12-15

本文描述 Linux x86-64/aarch64 Core + Web Control 的构建。**Node 是默认正式基线**；
Bun 是共用构建与验收流程的**实验性 Runtime Flavor**，尚待真实播放/发布验收。
x86 与 arm64 发布包的构建矩阵见[多架构构建与安装](./multiarch-build.md)。

## 构建面

| 目标        | 命令                | 输出                                                 |
| ----------- | ------------------- | ---------------------------------------------------- |
| Native      | `pnpm build:native` | `out/native/audio-engine.node`, `streaming-api.node` |
| Core JS     | `pnpm build:core`   | `out/core/`                                          |
| Web Control | `pnpm build:web`    | `out/renderer/`                                      |
| 全量        | `pnpm build`        | 上述全部                                             |

音频 addon 使用 ALSA，正式构建排除 PipeWire 和 PulseAudio 动态依赖。流媒体 addon 使用 Rustls 和目标系统的 CA 证书，不依赖 OpenSSL 动态库。

## 环境

- Linux x86-64 或 aarch64（多架构矩阵见 [多架构构建与安装](./multiarch-build.md)）
- **运行时要求**：Node system 包需要系统 Node `>=22.19.0`；Bun system 包需要系统 Bun（项目使用 `1.4.4`）；bundled 包自带所选运行时
- **构建要求**：打包任一 Flavor 时构建进程的 Node **必须恰好为 `24.22.2`**；构建 Bun Flavor 还需 Bun（项目固定 `1.4.4`）
- pnpm `>=10`
- `mise.toml` 固定 Node `24.22.2` / Bun `1.4.4`，可使用 `mise install` 准备工具链
- Rust stable
- ALSA headers、Clang、pkg-config
- `libarchive-tools`：仅 CI 的依赖安装行需要（`.github/workflows/dev.yml:54-58`）；仓库脚本没有使用它（打包与解包都用 GNU `tar`），本地构建可以省略

## 完整构建

```bash
pnpm build
```

顺序为：native → Node/Web typecheck → Core bundle → Web bundle。

## Core package

system-runtime：

```bash
pnpm package:core
```

bundled-runtime：

```bash
pnpm package:core:bundled
```

实验性 Bun Flavor：

```bash
pnpm package:core:bun          # system-runtime
pnpm package:core:bun:bundled  # bundled-runtime
```

四种命令统一调用 `scripts/atom/build-core-system.ts`；可使用
`--runtime=node|bun`、`--bundle-runtime`，或设置 `ATOM_BUN_BIN` 指定 Bun。

输出：

```text
out/splayer-atom-core-<version>-<commit>-<YYYYMMDD>-<HHMMSS>[-diretta-<variant>]-system-linux-x64.tar.gz
out/splayer-atom-core-<version>-<commit>-<YYYYMMDD>-<HHMMSS>[-diretta-<variant>]-bundled-linux-x64.tar.gz
```

以上是 Node 文件名；Bun 在 `-system` 或 `-bundled` 前插入 `-bun`。
Bun 包使用 `runtime/bin/bun`。目标设备的长期播放、插件及部署仍需验收。Bun 插件 Host 的 VM Context 不提供针对恶意插件的安全隔离。

版本号由[提交历史](#发布标签)计算，文件名中的 `YYYYMMDD-HHMMSS` 是打包时间。需要**内容**可重复构建时可以通过 `ATOM_BUILD_DATE=YYYYMMDD` 固定日期；需要连文件名也复现时再设置 `ATOM_BUILD_TIME=HHMMSS`。`runtime.json` 只记录可读的 `buildDate`（日期），因此仅固定 `ATOM_BUILD_DATE` 即可复现出相同字节的产物。

`<commit>` 是 8 位短提交号（取自 `git rev-parse HEAD`，或源码交付包内 `SOURCE_COMMIT` 的 `commit=`），与 `runtime.json.atomCommit` 以及 Web Control「关于软件」页显示的提交号完全一致——**拿到一个 tar 就能知道它出自哪次提交，不必解包读 `runtime.json`**。

### 提交必须真实存在且已发布

产物名与 `runtime.json` 里的提交是「这份产物出自哪份源码」的唯一凭据，所以它必须是**真实存在**的提交：不只是长得像 SHA，还得是该仓库里真实存在的 commit 对象，并且在**网络远端**（`origin` 等 `http(s)` / `ssh` 地址）上可达。本地路径或 `file://` 的参考仓库一律不算——那种提交只存在于构建机上，别人取不到。

不满足时 staging 直接失败，不会产出带可疑提交号的包。纯源码交付包（不含 `.git`）需要在 `SOURCE_COMMIT` 里自证：

```text
commit=<sha>
version=2026.12.15-2
dirty=false
date=<iso>
remote=https://github.com/bnqzzdf/splayer-atom.git
published=true
```

`remote` 必须是网络地址，`published=true` 才会被采信；只写 `published=true` 而 `remote` 是本地路径时按未发布处理。

只在本地做试验、明确不需要发布身份时，可以显式跳过检查：

```bash
pnpm exec tsx scripts/atom/build-core-system.ts --bundle-runtime --allow-unpublished
```

它**只跳过检查**，不会把身份改成已发布——这样的产物不能作为发布交付。

staging 内容包括 Core JS、Web Control、两个自研 native addons、`better-sqlite3` 等运行依赖、`runtime.json`、LICENSE、启动脚本和部署文档，以及**并列的两套服务定义**：systemd unit + `install-systemd.sh`、OpenRC 脚本 + `install-openrc.sh`（GentooPlayer 等无 systemd 的目标机，见 [GentooPlayer（OpenRC）服务管理](./gentooplayer-openrc.md)）。

## 源码交付包

```bash
pnpm package:source
```

把当前**已发布提交**的纯导出打成 `out/splayer-atom-dev-<version>-<短提交号>-src-<YYYYMMDD>-<HHMMSS>.tar.gz`，并生成同名 `.sha256`。内容取自提交本身而不是工作树，所以包内 `SOURCE_COMMIT` 与该提交严格对应；包内文件由 `scripts/atom/sourceIdentity.ts` 的同一个渲染函数生成，与构建端解析用的是同一份格式。

要求提交已发布且工作树干净——交付包的全部价值就是「拿到包能按提交取回同一份源码」，自证不了的包不该产出。

从交付包净室构建时，必须先从 `SOURCE_COMMIT` 声明的网络远端取回该提交，并校验解包内容与之一致，再开始构建；构建端的已发布校验会独立再确认一次。

## 发布标签

版本号格式为 `YYYY.M.D-N`。日期取 Git 提交时间（committer date），按北京时间（UTC+8）计算。
从当前提交沿第一父链统计当天的提交数，包含当前提交，每天从 1 开始。合并提交只计一次。
同一提交跨天重打版本不变。按年、月、日、序号逐项比较数值，例如 `2026.12.15-10` 比 `2026.12.15-9` 新。

Git 构建需要完整历史，浅克隆可先执行 `git fetch --unshallow`。源码交付包从 `SOURCE_COMMIT` 读取版本。
无 Git 的本地测试若通过 `ATOM_COMMIT` 指定提交，需同时设置 `ATOM_APP_VERSION`。
`package.json` 的版本固定为 `0.0.0`，打包和创建标签均不会修改它。

```bash
pnpm release:version        # 查看当前提交的版本号
pnpm release:tag            # 打本地标签并打印推送命令
pnpm release:tag --push     # 打标签并推送
pnpm release:tag --dry-run  # 只做检查，不落标签
```

在选定的 `dev` 提交上创建标签，格式为 `v<version>`，例如 `v2026.12.15-2`。

打标签前强制检查：身份已发布、工作树干净、`v<version>` 在本地与远端都不存在。因此标签永远指向一个共享仓库里查得到的提交。

## runtime.json

发布身份只记录 Atom 自身与运行契约。字段清单以 `scripts/atom/stage-core-system.ts:270-307` 为准：

- `productName`
- `atomVersion`
- `buildDate`
- `atomCommit`
- `sourceDirty`
- platform / arch
- Node 兼容范围/构建版本（`nodeRange` / `nodeReference`）与运行时携带状态（`nodeBundled` / `bunBundled`）
- `runtime.name/version/pluginHost`：实际运行时 Flavor、版本与插件 Host Flavor
- `betterSqlite3`：staging 时实际打包的 `better-sqlite3` 版本
- Core protocol version
- data schema versions
- `capabilities`（其中含 `diretta` 能力位）
- `diretta`：本次产物是否带 Diretta
- `direttaSdkRelease`：**该字段总是存在**；不带 Diretta 的构建写 `null`（有 Diretta 时为固定 SDK release）
- `direttaSdkProfile`：`blue-148-rev1` / `legacy-148-rev1`；不带 Diretta 时为 `null`
- `direttaSdkFingerprint`：关键 SDK 头文件的 SHA-256；不带 Diretta 时为 `null`
- `direttaCpuVariant`：`v2` / `v3` / `v4` / `zen4`；不带 Diretta 时为 `null`

正式 release 应从 clean worktree 构建，因此 `sourceDirty=false`。

## Diretta

普通 Core build 不要求专有 SDK。正式 Diretta artifact 必须：

```bash
DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK \
  pnpm exec tsx scripts/atom/build-core-system.ts \
    --require-diretta --diretta-variant=v2
```

SDK release 必须匹配仓库固定版本，且头文件必须是 rev1 兼容布局（Blue 261116 或官方 148.1）；不匹配会在 staging 前失败，Blue 20261208 等 rev2 精确版本门布局会被明确拒绝。SDK 本体不进入 artifact。`bridge.cpp` 会按 Target 上报的 `version` 对 rev2 Target 做控制面 ID 翻译与 MS2 连接适配，rev1 路径保持原行为。

## Debian 11 package

Debian 11 构建在容器内使用 glibc 2.31。默认生成不含 Diretta 的 system-runtime，目标机需提供 Node `>=22.19.0`：

```bash
pnpm package:core:debian11 --without-diretta
```

当前提交尚未推送时，加 `--allow-unpublished` 可生成本地测试包。

```bash
pnpm package:core:debian11 --without-diretta --allow-unpublished
```

发布包仍要求当前提交可从网络远端获取。

需要内置 Node 时，显式添加 `--bundle-runtime`：

```bash
pnpm package:core:debian11 --without-diretta --bundle-runtime
```

包含 Diretta 时，提供 SDK 148 路径并选择目标 CPU 变体：

```bash
DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK_148 \
  pnpm package:core:debian11 --with-diretta --diretta-variant=v3
```

`v2`、`v3`、`v4`、`zen4` 对应 SDK 的 x86-64 库变体——变体决定产物**能不能在目标 CPU 上跑**，不只是快慢，详见 [构建矩阵](./multiarch-build.md#构建矩阵)。构建时只读挂载 SDK，不把 SDK 文件放入产物。脚本会检查 native addon 的 glibc 版本、Diretta 能力位和产物启动。验收通过后，归档重命名为
`out/*-debian11-without-diretta.tar.gz` 和 `out/*-debian11-with-diretta-<variant>.tar.gz`。
Diretta SDK 148 的 ACQUA 库在旧 glibc 上所需的整数解析符号由本仓库兼容层提供。

构建容器定义位于 [`docker/atom-debian11/`](https://github.com/bnqzzdf/splayer-atom/tree/dev/docker/atom-debian11)。驱动默认使用 host 网络，并用 Docker 卷缓存依赖和编译结果；目标机已有 `splayer-atom-debian11-builder:latest` 镜像时直接复用，不重复执行 `docker build`。需要 bridge 网络时设置 `ATOM_DEBIAN11_NETWORK=default`。

## 飞牛 fnOS 安装包

将飞牛的 `fnpack` 加入构建机的 `PATH`，然后运行：

```bash
pnpm package:core:fnos
```

命令先构建并校验 Debian 11 x86-64 system-runtime 归档，再将这一次的归档封装为
`out/*-fnos.fpk`。默认不带 Diretta，可传入上面的 Diretta 参数。
`manifest` 声明 `nodejs_v24` 依赖，Node 由应用中心安装。

FPK 沿用 Core 版本。fnOS 工作流直接打包触发时的提交，不再向 `dev` 推送版本变更。本地测试可传入 `--allow-unpublished`。

在飞牛应用中心选择「手动安装」并上传 `.fpk`。桌面入口打开 Web Control，默认端口为
`14558`。在「应用设置 → 可访问的文件」授权音乐目录后，应用会将授权目录同步到曲库。
Core 的持久数据位于飞牛的 `$TRIM_PKGVAR/data`，缓存位于 `$TRIM_PKGTMP/cache`。

## Artifact smoke

`scripts/atom/build-core-system.ts` 在正式构建链中会执行 staging 与最终 artifact 检查。检查包含：

- runtime metadata
- native addon load
- plugin-host IPC
- Core `/api/info`、session、library、cache
- Web 根页
- startup / SIGTERM
- bundled-runtime 是否真正使用包内选定的 Node 或 Bun；Bun Flavor 的插件 Host IPC

## CI

`.github/workflows/dev.yml` 在 `ubuntu-24.04` Linux x86-64 环境中使用 Node `24.22.2`
与 Rust `1.98.0` 构建 Core/Web。该 workflow 依次执行 `pnpm typecheck`、`pnpm lint`、`pnpm test`、
`cargo clippy --workspace --all-targets`、`pnpm test:native`、`pnpm build`、`pnpm package:core`，
并用 `actions/upload-artifact` 上传 `out/splayer-atom-core-*-system-linux-x64.tar.gz`
（`.github/workflows/dev.yml:66-91`）。
Debian 11 容器是单独的打包环境；发布时应记录实际使用的构建环境、源码提交与产物 hash。

## 发布前门禁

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

硬件验收另见 [hardware-release-checklist.md](./hardware-release-checklist.md)。
