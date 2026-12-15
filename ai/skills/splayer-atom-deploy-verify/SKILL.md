---
name: splayer-atom-deploy-verify
description: 部署 SPlayer Atom Core 多架构包到目标主机并执行隔离烟测、按 Diretta Target 版本分级的真机验证与临时文件清理。当用户说“部署 SPlayer Atom”“升级目标机”“跑硬件验收/真机测试”“验证 Diretta Target”“清理 C6/部署临时文件”时使用。规则以部署文档、OpenRC 文档与硬件验收清单为准。
---

# SPlayer Atom 部署与真机验证

权威文档：`docs/core-deployment.md`、`docs/gentooplayer-openrc.md`、`docs/multiarch-build.md`、`docs/hardware-release-checklist.md`、`docs/troubleshooting/diretta-headless-troubleshooting.md`。本技能只整理现场操作顺序与验证判据。

## 1. 访问与安全约定

- 主机地址、账号、密码与 token 只从 `~/.dsh-secrets` 读取，不写进命令参数、日志或仓库。构建机/目标机密码可用 askpass 文件；
  远程调用模板见 `ai/skills/splayer-atom-build/SKILL.md` §0。
- 不修改或删除宿主音乐文件、`data/`、既有服务配置；部署只替换程序文件。
- 操作前记录目标机当前状态：`/opt/splayer-atom-core/runtime.json` 的版本/commit/变体、`data` 真实路径与文件数、服务状态、14558/14559 监听与进程；结束后对比。
- 若目标机已有 `splayer-headless` 或其他服务，保持其运行状态；`install.sh --init none` 不注册/启停服务。

## 2. 部署多架构包

1. 核对产物身份与包闸门：`sha256sum -c`、`sh scripts/atom/check-multiarch-package.sh <pkg>`；读取包内 `variants/<variant>/runtime.json` 的 `atomVersion`/`atomCommit`/`sourceDirty`/`direttaSdkProfile`/`direttaSdkFingerprint`。
2. 上传包与 `.sha256` 到目标机 `/tmp`，先 `sha256sum -c`；解包到临时目录后按目标机现有 CPU 变体安装：

```sh
sh <tmp>/<top>/install.sh --cpu <v1|v2|v3|v4|zen4|arm64> \
  --prefix /opt/splayer-atom-core --init none
```

3. 验证安装后的 `runtime.json`、`data` 文件数与软链、备份目录 `.backup-<时间戳>`、服务/进程状态与端口；清理临时包与临时解包目录（保留 `.backup-*` 供回滚）。
4. 升级说明：不要直接覆盖运行中的旧安装；保留旧程序备份；不得删除 `data/` 或绕过 schema 拒绝。

## 3. 隔离烟测

多架构包解包后根目录没有 `native/`，直接运行会 `MODULE_NOT_FOUND`；必须用 `install.sh --prefix <临时安装根> --cpu <variant> --init none` 安装到临时根，或使用 `/opt/splayer-atom-core` 的已安装版本，并使用独立数据/缓存/端口：

```sh
ATOM_DATA_DIR=$T/data ATOM_CACHE_DIR=$T/cache ATOM_USER_DATA_DIR=$T/user \
ATOM_TEMP_DIR=$T/tmp ATOM_LOG_STDIO_ONLY=1 ATOM_SERVER_PORT=14559 \
  <安装根>/bin/splayer-atom-core > "$T/core.log" 2>&1 &
```

- 等 `/api/info` 可访问后检查 `version`、`commit`、`sourceDirty`、`arch`、`direttaCpuVariant`、`capabilities.diretta`；
  `GET /api/output/devices` 检查 ALSA/Diretta/UPnP/Squeezelite 列表与名称。
- 写队列用 `POST /api/session/queue`（`items: [{ track: { id, source:"local", path, title, artists:[], duration, quality } }]`，`startIndex:0, autoPlay:true, loadCurrent:true`）；输出用 `POST /api/output/select`；状态读 `/api/status` 与 `/api/session`。
- 播放/切换前先 `POST /api/stop`，避免旧格式连接干扰；测试后 `SIGTERM` 停止 Core，确认 14559 关闭并清理 `$T`。
- 本地/HTTP 入口都覆盖：本地 lossless PCM、通过临时静态 HTTP 提供的 lossless WAV（Track `path` 可为 URL）。
- 本地直通输出切换后状态为 `paused` 是设计行为（`shouldResumePlaying` 对本地直通设为 false）；记录切换后的 `output.path`/`signalPath.bitPerfect`，再 `POST /api/play` 验证在新设备上恢复播放与位置前进。

## 4. 真机矩阵（按 Target 协议版本分级）

对每台 Diretta Target 记录：名称、地址、`version`、PCM/DSD 支持情况、Core `output.path`、`signalPath.bitPerfect`、播放位置、Target 日志与 ALSA 状态。

- **rev2 Target**（例如 MB30P）：
  - 发现 → 选择输出 → PCM 44.1k/48k/88.2k（含 24-bit→S32 transport）/96k/176.4k/192k/352.8k/384k/705.6k/768k；
  - Native DSD DSF/DFF：DSD64/128（以及目标支持的 DSD256/512）；`output.path=exact-pcm` 或 `native-dsd` 且 `bitPerfect=true`；
  - HTTP lossless materialization、PCM/DSD 暂停/恢复/seek（seek 1200ms 后位置到位）、三曲 auto-next（`session.index` 0→1→2）；
  - ALSA↔rev2、rev2↔rev1 输出切换及切换后 `/api/play` 恢复；不要在旧格式播放中直接切目标。
  - Target 证据：日志 `received connect request: mode=2 (UDP)`、`MS2 (UDP) data port ready: <port>`、`Alsa opened ... started`、`closing MS2`、`RW drain completed`；播放中 `/proc/asound/card*/pcm*p/sub0/status` 为 `state: RUNNING` 且 `hw_ptr` 前进。
- **rev1 Target**：
  - 对支持 DSD 的 Target（如 SXW768）复验 PCM 全矩阵、DSD64/128 DSF/DFF、HTTP、暂停/恢复/seek；以 `hw_ptr` 前进与 Target ALSA 状态作为证据；
  - 对仅支持 PCM 的 Target 验证 PCM，DSD 必须明确拒绝且无 PCM/DoP 降级；记录 Core 日志里的明确错误文案与状态（stopped/active=false），不要只以 HTTP 200 判成功。
- **ALSA**：选真实 `alsa:hw:*`，Direct 验证 `exact-pcm`/`bitPerfect=true`，Processed 验证 `processed-pcm`/`bitPerfect=false`；测试后恢复原 ALSA 模式。
- **ARM64 包**：在 aarch64 主机上用隔离安装根/数据/端口做安装与发现烟测，不改动 `/opt` 或既有服务。
- 只读诊断可用 `pnpm check:hardware-release -- --base-url http://127.0.0.1:14559`；它不能替代 DAC/Target 真机确认与 `hw_ptr` 证据。

## 5. 结束与清理

- 记录每条检查 `PASS`/`FAIL`/`BLOCKED`，不要在无硬件时用软件 fixture 冒充通过；错误消息保留原文，日志/截图先脱敏。
- 清理测试主机 `/tmp` 下本次创建的媒体、harness、临时包/目录；保留 `/opt/splayer-atom-core`、`data/`、`.backup-*` 与服务自身临时目录；若部署后出现外部启动的服务，不要杀进程或改其数据，只记录状态。
- 构建机侧清理旧工作树、上传包和临时脚本，保留 builder 镜像/卷、SDK、工具链与必要日志；发布前如需回读见 `splayer-atom-release`。
