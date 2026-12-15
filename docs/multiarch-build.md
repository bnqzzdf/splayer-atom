# 多架构 / 多 CPU 变体构建与安装

> 最后更新：2026-12-15

本文描述 x86-64（v1/v2/v3/v4/zen4）与 aarch64（arm64）的 Core 构建、两个发布包和统一安装器。
安装目录默认 `/opt/splayer-atom-core`；`--prefix` 可覆盖（例如 audiosys 环境的 `/audiosys`）。

## 构建矩阵

| 包                    | 变体    | Diretta | 说明                                   |
| --------------------- | ------- | ------- | -------------------------------------- |
| `linux-x86_64-multi`  | `v1`    | 否      | SDK 148 没有 x86 v1 库，只能 ALSA-only |
| `linux-x86_64-multi`  | `v2`    | SDK 148 | SSE4.2 / POPCNT                        |
| `linux-x86_64-multi`  | `v3`    | SDK 148 | AVX2 / BMI2                            |
| `linux-x86_64-multi`  | `v4`    | SDK 148 | AVX-512                                |
| `linux-x86_64-multi`  | `zen4`  | SDK 148 | AMD Zen 4                              |
| `linux-aarch64-multi` | `arm64` | SDK 148 | aarch64 原生构建                       |

x86 包不包含 arm64；arm 包不包含 x86。安装器会在写系统路径前核对包架构与变体表。

安装器使用 `--cpu auto` 自动选择变体。手动选择时须匹配目标 CPU 的指令集。变体不兼容时，Core 可能正常启动，但开始播放后触发 `SIGILL`。只需要 ALSA 可选 `v1`。

## 构建

### x86 五变体

在 Debian 11 builder 容器内，以同一份 Core/Web/Node 依赖为 base，只分别编译 native addons：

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

`out/native/<variant>/build.json` 记录该变体的 `arch/diretta/direttaCpuVariant`，以及 Diretta SDK provenance（`direttaSdkProfile` / `direttaSdkFingerprint`）；打包后的 `runtime.json` 同步携带这些字段。

### arm64 原生

在 aarch64 构建机（本站 `.230`）上：

```bash
DIRETTA_SDK_ROOT=/root/DirettaHostSDK_148 \
  sh scripts/atom/build-arm64-native.sh
```

输出 `out/native/arm64/{audio-engine.node,streaming-api.node,build.json}`。
该脚本用 `cargo build --release` 直接产出 cdylib，再命名为 NAPI `.node`；不依赖 pnpm/napi CLI。

### 打包

以一份已构建的完整 x86 产物作为共享 base（app/renderer/node_modules/runtime），
把各变体 native + runtime.json 放入 `variants/`：

```bash
# x86 包
sh scripts/atom/package-multiarch.sh \
  --arch x86_64 \
  --base out/splayer-atom-core-...-linux-x64.tar.gz \
  --native-root out/native \
  --out out

# arm64 包
sh scripts/atom/package-multiarch.sh \
  --arch aarch64 \
  --base out/splayer-atom-core-...-linux-x64.tar.gz \
  --native-root /path/to/arm-native-root \
  --arm-node /path/to/node-v24.22.2-linux-arm64/bin/node \
  --arm-sqlite /path/to/prebuilds/linux-arm64.node \
  --out out
```

包名：

```text
splayer-atom-core-<version>-<commit8>-<YYYYMMDD>-linux-x86_64-multi.tar.gz
splayer-atom-core-<version>-<commit8>-<YYYYMMDD>-linux-aarch64-multi.tar.gz
```

包内结构：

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

## 安装

```bash
./install.sh --cpu auto
./install.sh --cpu v4
./install.sh --cpu v1                  # ALSA-only
./install.sh --prefix /audiosys/splayer-atom-core --cpu auto
./install.sh --init openrc --user splayer-atom
./install.sh --uninstall               # 保留 data/
./install.sh --uninstall --purge
./install.sh --rollback
```

- 默认安装到 `/opt/splayer-atom-core`。
- 自动选择：zen4 → v4 → v3 → v2 → v1；aarch64 → arm64。
- 安装器把选中的 `variants/<variant>/native` 放到 `native/`，把对应 `runtime.json` 放到根目录。
- 升级会保留 `data/`，程序文件备份到 `.backup-<时间戳>`；OpenRC 与 systemd 都支持。
- v1 没有 Diretta；需要 Diretta 时选 v2/v3/v4/zen4。
- 目标目录非空且不像 Atom 安装根时，安装器会拒绝覆盖；优先用专用子目录
  `/audiosys/splayer-atom-core`。只有确认 `/audiosys` 是专用根且可覆盖时，才使用
  `--prefix /audiosys --force`。

### AudioSys / Buildroot

安装器检测到 `/audiosys` 与 `/dpdk/diretta.sh` 时自动选择 AudioSys 模式：

- 未显式 `--prefix` 时安装到 `/audiosys/splayer-atom-core`（`/opt` 是内存盘，不能作为持久根）；
- `./install.sh --init audiosys` 可显式指定；
- 写入 CONFIG 分区 `networkfs.sh` 的幂等钩子，每次开机重建 `/usr/local/bin/splayeratomctl` 与菜单卡片；
- 菜单卡片为 `runners/zz_splayeratom_ctl.json`，分组「01. 播放设置」，名称 `NN. SPlayer Atom 设置`；
- 卡片动作：`status` / `start` / `stop` / `restart` / `update`；`start/stop` 同时决定开机自启；
- `update` 接受 `splayer-atom-core-*.tar.gz`，保留 `data/` 与登录状态；
- `--uninstall` 移除钩子、卡片与软链，保留 `data/`；`--purge` 连 `data/` 一起删除。

钩子写入前会备份 `networkfs.sh.bak-splayeratom-<时间戳>`，剥离旧段后先 `sh -n` 再覆盖；写入失败不会破坏原文件。

## 闸门

```bash
sh scripts/atom/check-multiarch-package.sh out/...-linux-x86_64-multi.tar.gz
sh scripts/atom/check-multiarch-package.sh out/...-linux-aarch64-multi.tar.gz
```

检查：包名/架构、变体表、ELF 架构、bundled Node、better-sqlite3 prebuild、每个
`runtime.json` 的 `arch/diretta/direttaCpuVariant`、包内 SHA256SUMS、install.sh 语法与权限、
禁止符号链接。x86 包额外检查 v1 的 `diretta=false`；arm 包只允许 arm64。
