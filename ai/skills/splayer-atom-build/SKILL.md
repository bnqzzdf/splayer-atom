---
name: splayer-atom-build
description: 重新构建 SPlayer Atom Core 的 x86_64-multi 与 aarch64-multi 发布包。当用户说“编译/构建 SPlayer Atom”“出 x86 v1 v2 v3 v4 变体”“用 Debian 11 Docker 编译”“arm64 到 ARM 构建机编译”“出多架构包”时使用。覆盖 Debian 11 容器内 x86 变体、ARM 原生 aarch64、打包与闸门。
---

# SPlayer Atom 多架构构建

产出两个包：

- `splayer-atom-core-<version>-<commit8>-<date>-linux-x86_64-multi.tar.gz`
- `splayer-atom-core-<version>-<commit8>-<date>-linux-aarch64-multi.tar.gz`

x86 包固定包含 `v1/v2/v3/v4/zen4`；`v1` 是 ALSA-only，其余带 Diretta SDK 148。arm 包只含 `arm64`。

后续发布见 `ai/skills/splayer-atom-release/SKILL.md`；部署与真机验收见 `ai/skills/splayer-atom-deploy-verify/SKILL.md`；本地门禁见 `ai/skills/splayer-atom-verify/SKILL.md`。

## 0. 准备

仓库默认：`/home/kele/splayer-atom-core`。

构建机与访问方式：

| 用途                 | 主机                              | 访问                           |
| -------------------- | --------------------------------- | ------------------------------ |
| x86 Debian 11 Docker | `$X86_BUILD_HOST`（本地 secrets） | `$X86_ASKPASS`（本地 secrets） |
| aarch64 原生         | `$ARM_BUILD_HOST`（本地 secrets） | `$ARM_ASKPASS`（本地 secrets） |

本文件不记录主机地址。运行前在本地 `~/.dsh-secrets/splayer-atom-hosts.env`（`0600`，不入库）定义：

```bash
X86_BUILD_HOST=<x86-build-host>
X86_ASKPASS=$HOME/.dsh-secrets/<x86-askpass>
ARM_BUILD_HOST=<arm-build-host>
ARM_ASKPASS=$HOME/.dsh-secrets/<arm-askpass>
```

密码只从 `$X86_ASKPASS` / `$ARM_ASKPASS` 读取，不要把密码写进命令或技能。建议定义这几个函数，后续示例直接用：

```bash
. "$HOME/.dsh-secrets/splayer-atom-hosts.env"
: "${X86_BUILD_HOST:?}" "${X86_ASKPASS:?}" "${ARM_BUILD_HOST:?}" "${ARM_ASKPASS:?}"

sshx86() {
  SSH_ASKPASS="$X86_ASKPASS" SSH_ASKPASS_REQUIRE=force DISPLAY=:0 \
  setsid -w ssh -F /dev/null -o UserKnownHostsFile=/dev/null -o StrictHostKeyChecking=no \
    -o PreferredAuthentications=keyboard-interactive,password -o PubkeyAuthentication=no \
    -o NumberOfPasswordPrompts=1 root@"$X86_BUILD_HOST" "$@"
}
ssharm() {
  SSH_ASKPASS="$ARM_ASKPASS" SSH_ASKPASS_REQUIRE=force DISPLAY=:0 \
  setsid -w ssh -F /dev/null -o UserKnownHostsFile=/dev/null -o StrictHostKeyChecking=no \
    -o PreferredAuthentications=keyboard-interactive,password -o PubkeyAuthentication=no \
    -o NumberOfPasswordPrompts=1 root@"$ARM_BUILD_HOST" "$@"
}
scpx86() {
  SSH_ASKPASS="$X86_ASKPASS" SSH_ASKPASS_REQUIRE=force DISPLAY=:0 \
  setsid -w scp -F /dev/null -o UserKnownHostsFile=/dev/null -o StrictHostKeyChecking=no \
    -o PreferredAuthentications=keyboard-interactive,password -o PubkeyAuthentication=no \
    -o NumberOfPasswordPrompts=1 "$@"
}
```

用法：`sshx86 '<command>'`、`ssharm '<command>'`；二进制 stdin 也适用（如 `ssharm 'tar xzf -' < file`）。

先确认源码身份。正式构建必须用**已在网络远端发布的提交**；`build-core-system.ts` 会拒绝未发布提交。`--allow-unpublished` 只用于本地测试包。

本仓库 remote：`origin` 是上游 `bnqzzdf/splayer-atom`，`atomdev` 是发布 fork `harmonyosnews/splayer-atom-dev`（`harmonyosnews` 对上游通常只有只读权限，见 `splayer-atom-repo-sync`）。本地 `package.json` 的 `version` 固定为 `0.0.0`，版本必须用 `pnpm release:version` 读取。

```bash
cd /home/kele/splayer-atom-core
git fetch atomdev dev --tags
git fetch origin dev --tags
pnpm release:version
git rev-parse HEAD
git status --porcelain   # 应为空；未跟踪文件不要混进构建
```

在 x86 构建机上准备一个干净 worktree（示例用 `splayer-atom-release-1.3.2` 作为已有克隆）。源码身份校验要求提交可从 clone 的 `refs/remotes/<network-remote>/...` 找到，因此把发布 fork 的 `dev` 拉成 remote-tracking ref：

```bash
SRC=/root/splayer-atom-release-1.3.2
WT=/root/splayer-atom-build-$(date +%Y%m%d)
git -C "$SRC" fetch https://github.com/harmonyosnews/splayer-atom-dev.git \
  dev:refs/remotes/atomdev/dev
git -C "$SRC" worktree remove --force "$WT" 2>/dev/null || true
git -C "$SRC" worktree add --detach "$WT" <commit>
```

x86 构建机的镜像与卷已存在时直接复用：`splayer-atom-debian11-builder:latest`，卷 `splayer-atom-debian11-{node-modules,pnpm-store,cargo-registry,cargo-git,target}`。`build-debian11-bundled.sh` 会检测已有镜像并直接复用，不会重复执行 `docker build`。SDK 148 在 `/root/DirettaHostSDK_148`；构建前确认其布局为 rev1 兼容布局（见 `ai/skills/splayer-atom-diretta/SKILL.md`）。

## 1. x86 基础包

在 x86 构建机上，用 Debian 11.11 容器构建完整基础包（bundled Node + better-sqlite3 + Core/Web）：

```bash
cd "$WT"
DIRETTA_SDK_ROOT=/root/DirettaHostSDK_148 \
  sh scripts/atom/build-debian11-bundled.sh \
  --bundle-runtime --with-diretta --diretta-variant=v2
```

输出在 `out/`，名字形如：

```text
splayer-atom-core-<version>-<commit8>-<date>-...-debian11-with-diretta-v2.tar.gz
```

这一步同时会：

- `pnpm install --frozen-lockfile`
- 在 Debian 11 内编译 `better-sqlite3`，产出 `prebuilds/linux-x64.node`
- 构建 Core JS、Web Control、native v2
- 生成 bundled-runtime 归档并执行 glibc ≤ 2.31 检查

基础包的 native 只用于满足打包输入，后续会被 `package-multiarch.sh` 替换。

## 2. x86 五变体

在同一个 Debian 11 镜像里逐个构建 native。**不要**在 x86 构建机宿主直接构建 x86 native，否则 glibc 会超过 Debian 11。

```bash
docker run --rm --network host --name splayer-atom-variants \
  -v "$WT":/src \
  -v splayer-atom-debian11-node-modules:/src/node_modules \
  -v splayer-atom-debian11-target:/src/target \
  -v splayer-atom-debian11-pnpm-store:/root/.local/share/pnpm/store \
  -v splayer-atom-debian11-cargo-registry:/root/.cargo/registry \
  -v splayer-atom-debian11-cargo-git:/root/.cargo/git \
  -v /root/DirettaHostSDK_148:/opt/diretta-sdk:ro \
  -e CARGO_HOME=/root/.cargo \
  --workdir /src splayer-atom-debian11-builder:latest \
  sh -c '
    set -eu
    for v in v1 v2 v3 v4 zen4; do
      echo "[variants] $v"
      if [ "$v" = v1 ]; then
        env -u DIRETTA_SDK_ROOT -u DIRETTA_CPU_VARIANT \
          pnpm exec tsx scripts/atom/build-core-native.ts --output-dir "out/native/$v"
      else
        DIRETTA_SDK_ROOT=/opt/diretta-sdk DIRETTA_CPU_VARIANT="$v" \
          pnpm exec tsx scripts/atom/build-core-native.ts \
            --require-diretta --diretta-variant="$v" --output-dir "out/native/$v"
      fi
    done
  '
```

说明：

- `v1` 必须显式 `env -u DIRETTA_SDK_ROOT -u DIRETTA_CPU_VARIANT`，否则会带 Diretta。
- `package-multiarch.sh` 和闸门要求变体列表**恰好**是 `v1 v2 v3 v4 zen4`；即使用户只要求 v1–v4，也要构建 zen4。
- 每个变体输出 `out/native/<v>/{audio-engine.node,streaming-api.node,build.json}`。
- `build.json` 应记录 `arch=x64`、`diretta=true`（v1 为 false）、`direttaSdkRelease=148`、`direttaSdkProfile=blue-148-rev1|legacy-148-rev1`、`direttaSdkFingerprint=<sha256>`、`direttaCpuVariant=<v>`；SDK 必须是 rev1 兼容布局（Blue 20261208 等 rev2 精确门头会被拒绝）。

## 3. 打包 x86_64

```bash
cd "$WT"
BASE=$(ls -1 out/*-debian11-with-diretta-v2.tar.gz | head -1)
sh scripts/atom/package-multiarch.sh \
  --arch x86_64 --base "$BASE" --native-root out/native --out out
sh scripts/atom/check-multiarch-package.sh out/*-linux-x86_64-multi.tar.gz
```

闸门会检查包名/架构/变体表、install.sh、Node/sqlite 架构、五个变体的 ELF + runtime.json + build.json、SHA256SUMS。

## 4. aarch64 原生

在 arm 构建机上准备源码与工具链。首次需要：

```bash
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  build-essential ca-certificates clang libclang-dev libasound2-dev \
  libssl-dev pkg-config wget xz-utils binutils
wget -qO- https://sh.rustup.rs | sh -s -- -y --profile minimal
. /root/.cargo/env
```

同步源码（从发布 fork 或上游拉取；fork 发布提交只存在于 atomdev 时用 atomdev 地址）：

```bash
git clone --branch dev --single-branch https://github.com/harmonyosnews/splayer-atom-dev.git \
  /root/splayer-atom-build-$(date +%Y%m%d)
git -C /root/splayer-atom-build-$(date +%Y%m%d) checkout -q <commit>
```

只复制 SDK 148 的 aarch64 头文件与两个静态库，不需要 x64 库：

```bash
# 在 WSL 上从 x86 构建机下载后上传到 arm 构建机
sshx86 'tar czf - -C /root/DirettaHostSDK_148 \
  Host lib/libDirettaHost_aarch64-linux-15-nolog.a lib/libACQUA_aarch64-linux-15-nolog.a' \
  > /tmp/sdk148-arm.tgz
ssharm 'mkdir -p /root/DirettaHostSDK_148 && tar xzf - -C /root/DirettaHostSDK_148' \
  < /tmp/sdk148-arm.tgz
```

构建：

```bash
cd /root/splayer-atom-build-$(date +%Y%m%d)
. /root/.cargo/env
DIRETTA_SDK_ROOT=/root/DirettaHostSDK_148 sh scripts/atom/build-arm64-native.sh
```

输出 `out/native/arm64/{audio-engine.node,streaming-api.node,build.json}`。检查：

```bash
file out/native/arm64/*.node
readelf --version-info out/native/arm64/audio-engine.node | grep -oE 'GLIBC_[0-9.]+' | sort -V | tail -1
```

arm 构建机（Ubuntu 24.04）的 glibc 是 2.39，但当前工具链产物应最高只到 `GLIBC_2.38`；如果升到 2.39，需要在报告里标明目标机兼容性变化。

## 5. 打包 aarch64

arm 包需要：

- 与 x86 基础包相同的 `app/renderer/node_modules/runtime` 共享 base
- arm 构建机产出的 `out/native/arm64`
- arm64 Node 与 better-sqlite3 prebuild

从上一版 arm 多架构包提取 Node/sqlite（确保 Node `24.22.2`、better-sqlite3 `13.0.3`）：

```bash
P=<previous-arm-multi.tar.gz>
T=$(mktemp -d)
tar xzf "$P" -C "$T"
R=$(find "$T" -maxdepth 1 -mindepth 1 -type d | head -1)
mkdir -p /root/atom-arm-inputs
cp "$R/runtime/bin/node" /root/atom-arm-inputs/node
cp "$R/runtime/LICENSE" /root/atom-arm-inputs/LICENSE
cp "$R/node_modules/better-sqlite3/prebuilds/linux-arm64.node" /root/atom-arm-inputs/linux-arm64.node
```

把 arm 构建机的 `out/native/arm64` 传回 x86 构建机的 `$WT/out/native/arm64`，然后：

```bash
cd "$WT"
sh scripts/atom/package-multiarch.sh \
  --arch aarch64 --base "$BASE" --native-root out/native --out out \
  --arm-node /root/atom-arm-inputs/node \
  --arm-sqlite /root/atom-arm-inputs/linux-arm64.node
sh scripts/atom/check-multiarch-package.sh out/*-linux-aarch64-multi.tar.gz
```

## 6. 取回与核对

```bash
cd /home/kele/splayer-atom-core
scpx86 "root@$X86_BUILD_HOST:$WT/out/splayer-atom-core-*-multi.tar.gz*" out/
(cd out && sha256sum -c splayer-atom-core-<version>-<commit8>-<date>-linux-x86_64-multi.tar.gz.sha256)
(cd out && sha256sum -c splayer-atom-core-<version>-<commit8>-<date>-linux-aarch64-multi.tar.gz.sha256)
sh scripts/atom/check-multiarch-package.sh out/*-linux-x86_64-multi.tar.gz
sh scripts/atom/check-multiarch-package.sh out/*-linux-aarch64-multi.tar.gz
```

最终应满足：

| 检查           | 期望                |
| -------------- | ------------------- |
| x86 variants   | `v1 v2 v3 v4 zen4`  |
| x86 glibc      | 所有变体最高 `2.30` |
| arm64 glibc    | 最高 `2.38`         |
| arm Node       | `24.22.2`           |
| better-sqlite3 | `13.0.3`            |
| 闸门           | 两包均 PASS         |
| SHA256         | 本地与远端一致      |

## 常见坑

- x86 构建机宿主是 Debian 13，x86 native 必须在 Debian 11 容器里构建；不要在宿主直接跑 `build-core-native.ts`。
- Docker 必须 `--network host`；宿主 IPv4 forwarding 是关闭的。
- 共享 target 卷时不要并发跑两个 Docker 构建。
- `better-sqlite3` 单线程编译较慢，不要误判为卡死。
- 源码身份校验要求提交已在网络远端；本地未推送提交会失败。只做本地测试时用 `--allow-unpublished`。
- SDK 148 是硬要求；构建脚本会拒绝其他 release；Blue 20261208 等 rev2 精确版本门布局也会被 provenance 校验拒绝。
- v1 不能带 Diretta；不要给 v1 设置 `DIRETTA_SDK_ROOT`。
- arm 包不要用 x86 的 `better-sqlite3/prebuilds/linux-x64.node`；必须换成 `linux-arm64.node`。
- 生成的 `runtime.json` 是发布溯源依据；不要手改版本或 commit；`runtime.json.direttaSdkProfile`/`direttaSdkFingerprint` 与 `build.json` 必须一致。
- 不要混用 `origin`/`atomdev`：本地构建/发布到 fork 时 fetch `atomdev`，推到上游前按 `splayer-atom-repo-sync` 核验权限。
- 多架构包解包后根目录没有 `native/`，必须先经 `install.sh` 安装再运行；部署与真机验证流程见 `splayer-atom-deploy-verify`。
