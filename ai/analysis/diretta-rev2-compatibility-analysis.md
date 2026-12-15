# Diretta rev2 兼容性分析与可执行方案

> 最后更新：2026-12-15（非权威分析；结论以 `AGENTS.md` / `docs/atom-roadmap.md` 为准）

分析基线：

- 本地/目标仓库：`splayer-atom-dev` `dev` `71620675`（AI 文档恢复提交；Diretta 实现沿用 `0ab999ca`）
- 参考仓库：
  - `harmonyosnews/Diretta_REA` `main` `47a9dd96`（`148.1-rea.1639` 时代）
  - `harmonyosnews/satld` `main` `3e8a853b`（`1.13.8` 时代）

## 结论

**需要更新，前提是 SPlayer Atom 需要兼容 Diretta protocol rev2 Target**（例如 `TargetApp 261212.9` / `10.0.0.205` 这类 blue 线 Target；`satld` 已上线 rev2 支持，`Diretta_REA` 已用 rev2 Host 在真机验证播放）。

当前 `splayer-atom-dev` 的 Diretta 路径实际上是 **rev1-only**：

1. `Find::Setting` 未设置 `LimitVersion`，默认 `1`，rev2 Target 在 `findOutput()` 阶段就会被过滤（`satld` 实测 `target=3 sink=2`）。
2. `bridge.cpp` 没有 rev1↔rev2 的消息号映射（同步 `+0x1000`、反馈 `+0x2000`、控制不变、EXT 三个例外）。
3. 没有按 `TargetConnectInfo.version` 分支的连接参数：rev2 需要强制 `MSMODE_MS2`、跳过 raw/DDS、跳过 `measSendMTU`、处理 `0x2b` keepalive 应答等。
4. 构建门禁只校验 `ReleaseNo=148`，无法区分协议行为截然不同的三个 SDK：
   - 官方 148.1 / REA 148.1：rev1 平铺消息号，发现闸门 `version <= LimitVersion`
   - Blue SDK 261116：rev1 平铺消息号（当前 `bridge.cpp` 的 `acqua/UDPV6.hpp` + `setZeroCopy` 路径对应 Blue 线）
   - Blue SDK 20261208 `e5c268f`：rev2 分段消息号，发现闸门改为 `version == limitVersion` 且默认 `limitVersion=2`（会反向拒绝 rev1）

数据面不需要改变：REA 文档确认 rev1/rev2 的媒体面（MS0/MS1/MS2/MS3 包头与 PCM/DSD 负载格式）完全相同，差异只在控制面。严格 Source Direct、S32 扩位、Native DSD 位序、零拷贝引用语义都应保持不动。

如果产品阶段只面向 rev1 Target，可以不做 rev2 适配；但应先把 SDK 来源固定住，避免构建机 SDK 被换成 Blue 20261208 后静默破坏 rev1。

## 1. 参考仓库分析

### 1.1 Diretta_REA

- 基线是 **148.1**（公开 API/ABI 以官方 `host_148_1` 为准）；最新发布 `v148.1-rea.1639`。
- `code/2026-12-12/rea-1481/` 包含 rev2 分支：
  - `host/src/diretta/WireRev.hpp/.cpp` 是唯一映射点：
    - 同步流 `0x04-0x0a, 0x0e-0x0f, 0x12-0x15, 0x18-0x1f, 0x46-0x4b` → `+0x1000`
    - 反馈流 `0x0b-0x0d, 0x4c-0x4d` → `+0x2000`
    - 控制消息不变（`0x20` 必须保持 `0x0020`）
    - EXT：`0x7f00/0x7f01 → 0x1f00/0x1f01`，`0x7f02 → 0x2f02`
  - `Connection.cpp` / `Send.cpp` / `Receive.cpp` / `Find.cpp` / `Sync.cpp` 均已接入。
  - `Find::Setting` 默认 `LimitVersion=1`，通过 `DIRETTA_WIRE_REV2=1` 或显式 `LimitVersion=2` 开启；闸门是 `version <= LimitVersion`（`Find.cpp:376-378`）。
  - `Sync::setSink(noPing=true)` 在 rev2 下按 `0x2b` 匹配 keepalive 应答，rev1 仍按 `0x05`（`Sync.cpp:419-430`）。
- 真机已验证（`.205` + USB DAC，88.2k/32/2ch）：发现、`setSink`、格式协商、连接、播放全通；rev1 两台 `148_1` Target 零回归。
- REA 额外记录了 rev2 播放细节修复，不能只做 ID 翻译就忽略：
  - MS2 `0x1048` status 必须为 `2`（不是 3）
  - `0x1049` option 端口字节序与 `option1` 数据口
  - MS2 `0x48` payload 形状（16B 全零，不带 MAC）
  - MS2 `sendMultCount` 吞吐修复
  - target 侧 `AlsaLatency` 等环境参数（属于 target 部署，非 Host 代码）
- 复盘中发现的边界/风险：
  - `WireRev.cpp` 定义了 `setPeerVersionForObject()`，`Sync` worker 用 `peerVersionForObject(this)`；但当前 `Find.cpp` 只调用进程级 `setPeerVersion()`，快照内没有调用 `setPeerVersionForObject()` 的调用点。多 Target 并发 rev1/rev2 时仍可能被进程级 revision 串扰（与 `SYNC.md` 的“进程级、适合一进程一 Target”一致，与头文件注释的“按对象”不一致）。
  - REA 产物属于私有/本地分析归档，有分发边界；不应直接作为公开 SPlayer 仓库的构建依赖或复制其厂商材料。

### 1.2 satld

`satld` 是当前最直接可复用的工程实现（MIT）：

- `src/DirettaWireRevMap.h`（`DirettaWireRevMap.h:29-82`）：
  - 与 REA 相同的映射规则；显式先处理 EXT 再处理 `>=0x100`，避免 `0x7f00` 被提前返回。
  - `direttaWireRewriteControlHeader()` 只改 16B 控制头（标记 `0x64 0x00`）字节 4..5 的 MessageID，其余 14 字节不动；`0x1049` 的 `option0/option1` 必须保留（1.13.6 修复：改写 option 会导致媒体全发到反馈口、target 静音）。
- `src/DirettaWireRev.h/.cpp`：
  - `DirettaRev2Socket : ACQUA::UDPV6` 通过外部 socket 注入 `Sync(sock, &raw)`。
  - 用 `TaggedBuffer::setTo()` 记录目标端口，只翻译发往控制口/反馈口的包；**不按包内容猜媒体包**。
  - `ensureOpen()` 负责外部 socket 模式下的 `setRecvTargetSize(0x1000)`、`open(false)`、`bind(空地址)`。
  - 记录 `0x1049` 的 option0 反馈口，供发送侧区分控制包和媒体包。
- rev2 连接策略（`src/SinkLease.cpp:1433-1468`）：
  - `Find::Setting.LimitVersion = 2`（`src/SdkFind.h:29-39`，SDK 150 的闸门是 `<=`，同时放行 rev1/rev2）
  - rev2 强制 `MSMODE_MS2`
  - rev2 设 `setSink(..., noPing=true, mtu)`
  - rev2 不用 raw/DDS，直接固定 `mtu=1500`（不调用 `measSendMTU`，因为 rev2 Target 只在固定控制口处理 MTU 探测）
  - reconfigure 复用 sink 时沿用缓存的 `version`
  - `SinkProbe` 的能力查询也使用同一个 rev2 socket 适配器
- 结果：rev1 `peerRev2=false` 路径逐字节不变；rev2 已在 `.205` 真机通过（1.13.5/1.13.6 发布验证）。

## 2. splayer-atom-dev 现状与缺口

相关代码集中在 `native/diretta-sys/src/bridge.cpp`：

| 位置 | 现状 | 问题 |
|---|---|---|
| `bridge.cpp:278-281` | `Find::Setting setting; setting.Loopback=false; setting.ProductID=0;` | 未设 `LimitVersion`，默认 1 会过滤 rev2 Target |
| `bridge.cpp:408-411` | `atom_diretta_scan` 同样未设 `LimitVersion` | 输出设备列表看不到 rev2 Target |
| `bridge.cpp:289-299` | 通过地址匹配选中 Target，仅用 `_info` 忽略 | 未读取 `TargetConnectInfo.version` |
| `bridge.cpp:301-304` | 无条件 `measSendMTU()`，失败才回退 1500 | rev2 会白等探测超时 |
| `bridge.cpp:306-318` | 蓝线路径无条件 `udp.open/bind`、`raw.raw_open()`、`Sync(udp,&raw)` | rev2 不支持 raw/DDS，不应打开 raw |
| `bridge.cpp:321-330` | `Sync::open(..., MSMODE_AUTO)` | rev2 实测要求 `MSMODE_MS2`，未按版本分支 |
| `bridge.cpp:335` | `setSink(target, 100ms, true, mtu)` | `noPing=true` 已符合 satld 做法，但 SDK 内部 rev2 的 keepalive 应答 `0x2b` 需确认/处理 |
| `bridge.cpp` 整体 | 无 rev1↔rev2 消息号翻译层 | rev2 会丢弃 rev1 同步/反馈消息号 |
| `scripts/atom/diretta-sdk.ts` / `build-core-native.ts` | `DIRETTA_SDK_RELEASE=148`，只读取 `ReleaseNo=148` | 无法区分官方/REA/Blue 261116/Blue 20261208 |

补充观察：

- `bridge.cpp:1-11` 用 `#if __has_include(<acqua/UDPV6.hpp>)` 分两套编译路径：
  - 存在 lowercase `acqua/` 头时走外部 socket + `setZeroCopy(true)` + `UDPV6EBuffer` iovec 引用（Blue 261116 线引入的接收零拷贝路径）；
  - 否则走 `Sync` 默认 socket + `requires { sync.setZeroCopy(false); }`（官方/REA 148 头没有 `setZeroCopy`）。
- 当前“零拷贝”路径依赖 Blue SDK 的 `DirectSocket`/`DirectPacketBuffer` 基础设施。要加 rev2 适配，最自然的是在这条外部 socket 路径上实现（与 satld 的 `DirettaRev2Socket` 同构），但要保留 `getNewStream()` 实时回调无分配/无锁/无拷贝的约束（`diretta/mod.rs` 的静态断言会检查 `bridge.cpp` 的 pull callback 段）。
- 现有 `copy_text()` 会把 SDK 返回的定长名字按 C 字符串截断，audiosys Target 的 NUL 填充名称不会破坏显示；satld 的 `sdkText()` 清洗可作为边界一致性参考，但不是当前主要缺口。
- `docs/manual` / 现有 rev1 校验、`glibc_compat.c`、S32-only Target 扩位逻辑（`bridge.cpp` 的 alternate format）不需要改动。

## 3. 再次复盘与结论校正

复盘后维持“需要更新”的结论，并明确以下修正/边界，避免实施时误判：

1. **优先区分 SDK 基线，而不是先改版本门**
   - 若构建机 `/root/DirettaHostSDK_148` 是 Blue 261116 线（rev1），可直接在现有 Blue 路径加 rev2 适配；
   - 若 SDK 已被换成 Blue 20261208（rev2-native），当前二进制会按 rev2 号发送并因精确版本门拒绝 rev1 Target，必须先解决 SDK 版本门/双协议支持，不能只改 `LimitVersion=2`。
2. **`LimitVersion=2` 不是通用安全写法**
   - 对 `version <= LimitVersion` 的 SDK（官方 148 / REA 148.1 / Blue 261116），`2` 同时接受 rev1/rev2；
   - 对 Blue 20261208 的 `version == LimitVersion`，设 `2` 会把 rev1 全部拒掉，需要兼容门（类似 REA 的 `version <= 2` 改造）或保留 rev1 SDK 基线。
3. **不要照搬 REA 的进程级 `WireRev` 全局开关**
   - REA 快照的 `setPeerVersionForObject()` 实际未接到 `Find`，而 splayer 的 scan/open 可能在同一进程先后探测多个 Target（rev1 + rev2 混合），应把版本存在连接对象/`DirectSocket` 内，按连接隔离。
4. **`noPing=true` 不是唯一差异**
   - splayer 已固定传 `noPing=true`，但 rev2 仍有 `MSMODE_MS2`、raw/DDS 禁用、MTU=1500、`0x2b` keepalive 应答、`0x1048` status、`0x1049` option、`0x48` MS2 payload、MS2 包数/吞吐等差异；这些必须用真机 PCM + DSD 播放验证，不能只验证“能连接到”。
5. **不要引入第二套 Diretta 实现或改数据面**
   - 只在控制面做版本感知和消息翻译；PCM/DSD 数据路径、严格 Source Direct 约束、零拷贝引用生命周期保持原样。
6. **REA 材质不可直接公开分发**
   - 可以参考其协议结论与测试证据；源码/映射实现优先参考 MIT 的 `satld` 实现，并在 SPlayer 仓库内独立实现/测试。
7. **构建门禁必须升级**
   - `ReleaseNo=148` 不能作为协议兼容性的唯一标识；需要记录并校验更细的 SDK provenance（例如 `Host/Diretta/...` 或 `Host/acqua/...` 头文件哈希 / 来源 commit / 构建目录 manifest），否则发布产物可能在重编时静默切换协议代际。

## 4. 可执行方案

### Phase 0：冻结现状与 SDK 来源（先做，不改播放逻辑）

目标：确认当前发布二进制到底链接的是哪一代 SDK，避免在错误基线上写适配。

1. 在 x86/arm 构建机核对 `/root/DirettaHostSDK_148`：
   - `Host/Release.hpp` 的 `ReleaseNo` / `ReleaseSubNo`
   - 是否存在 `Host/acqua/UDPV6.hpp`（Blue 线）还是 `Host/ACQUA/UDPV6.hpp`（官方/REA 线）
   - 对关键头文件（`Sync.hpp` / `Find.hpp` / `Connection.hpp` / `UDPV6.hpp`）记录 sha256，并与 `Diretta_REA` 的 `docs/2026-11-16/host-261116.sha256`、Blue `e5c268f` 快照对账
2. 在 `scripts/atom/diretta-sdk.ts`（及构建/打包脚本）增加可选/必需的 provenance 校验字段：至少写入并校验 SDK 线标识/头文件哈希，确保发布构建使用的是预期的 rev1 基线或明确的 rev2 双协议基线。
3. 记录基线验收：现有 rev1 Target 的 `scan → open → PCM/DSD 播放` 通过，作为后续回归基准。

验收：能明确回答“当前产物是 Blue 261116 rev1 / Blue 20261208 rev2 / 官方 148.1”并纳入构建检查。

### Phase 1：在 `bridge.cpp` 增加按连接的 rev1→rev2 控制面适配

适用前提：保留当前 Blue 261116 风格外部 socket 路径；若构建机已是 Blue 20261208，先处理其精确版本门/rev1 降级，不能直接当 rev1 基线。

改动文件：

- `native/diretta-sys/src/bridge.cpp`
- 可新增 `native/diretta-sys/src/diretta_wire_rev.hpp`（纯函数映射表，便于独立测试）
- `native/diretta-sys/build.rs`（如需新增 include/测试目标）
- `native/audio-engine-core/src/diretta/mod.rs`（同步扩展静态断言/测试）
- `scripts/atom/diretta-sdk.ts`、`scripts/atom/build-core-native.ts`、`scripts/atom/build-arm64-native.sh`（provenance 校验）

具体步骤：

1. **Find 版本门与版本读取**
   - `atom_diretta_scan` 与 `open_direct_with_format` 的 `Find::Setting` 都设置 `LimitVersion = 2`（仅当选定 SDK 的闸门为 `<=`；若 SDK 是精确门，需先用与之匹配的补丁/分支）。
   - 选中 Target 时从 `PortResalts` 的 `TargetConnectInfo.version` 读取 `version`（当前 `bridge.cpp:290` 丢弃了 `_info`，改为保留）；`version == 2` 才启用 rev2，否则保持 rev1 路径逐字节不变。
   - 不要把版本写进进程全局；存入 `DirettaConnection` 及对应的 socket 适配器。

2. **映射表实现**
   - 按 `satld/src/DirettaWireRevMap.h` 的已验证规则实现纯函数：
     - 同步流 `+0x1000`（27 个区间）
     - 反馈流 `+0x2000`（`0x0b-0x0d`, `0x4c-0x4d`）
     - 控制不变（`0x10-0x51` 不能整段偏移，`0x20` 保持 `0x0020`）
     - EXT 三个显式例外先于 `>=0x100` 判断
     - 反向映射先查 EXT 再减通道偏移
   - 只改 16B 控制头（`p[0]=0x64,p[1]=0x00`）里的 MessageID（字节 4..5），其余字节（特别是 `0x1049` 的 option0/option1）原样保留。

3. **`DirectSocket` 适配**
   - 在 Blue 外部 socket 路径上让 `DirectSocket`/`DirectPacketBuffer` 记录目标端口（例如 `setTo()` 重写，保存 `m_destPort`/`m_hasDest`）。
   - 发送侧只对发往控制口/反馈口的 buffer 做 `toWire`；MS2 数据口媒体包不翻译，绝不按内容猜包。
   - 接收侧对回包做 `fromWire`；记录 `0x1049` option0 反馈口，发送侧区分反馈口和控制口。
   - 保持 `getNewStream()` pull callback 无锁/无分配/无拷贝/无日志；翻译在 socket 收发/控制缓冲路径完成，不进入实时 payload 回调。

4. **rev2 连接参数**
   - `const bool rev2 = (target_info.version == 2);`
   - `rev2` 时：
     - `Sync::open(..., DIRETTA::Sync::MSMODE_MS2)`；rev1 保持 `MSMODE_AUTO`
     - 不执行 `raw.raw_open()`，不启用 raw/DDS；rev1 保持原逻辑
     - 不执行 `measSendMTU()`，直接 `mtu=1500`
     - `setSink(..., noPing=true, mtu)` 保持；若 SDK 内部期望 `0x2b`，在适配层/版本分支处理 keepalive 应答匹配（rev1 保持 `0x05`）
     - 根据所用 SDK 基线补齐/实测 rev2 MS2 细节：`0x1048` status=2、`0x1049` 端口、MS2 `0x48` payload 16B 全零、`sendMultCount` 吞吐；不要把 rev1 行为改掉。
   - `rev2=false` 时所有分支与当前代码一致（回归门禁）。

5. **测试**
   - 纯函数单测/静态断言：
     - `0x20` 不变、`0x4c/0x4d` 属反馈、`0x4b → 0x104b`、EXT 三条双向 round-trip
     - `0x1049` 只改 ID、option0/option1 保留
     - 非 `0x64 0x00` 媒体包不翻译
   - 保持现有 `diretta/mod.rs` 对 `bridge.cpp` 的 pull callback 静态断言通过。
   - 现有 Rust 测试：`cargo test -p audio-engine-core`、`cargo test -p audio-engine --no-run`（若调用到 FFI）。

验收：

- rev1 Target：行为与 71620675 基线一致，无回归；
- rev2 Target：scan 中可见，`open_direct` 完成连接，PCM（S16/S32）与 Native DSD 均能播放且无欠载/无声，Target 侧 hw_ptr/RMS 验证通过；
- 同一进程同时扫描到 rev1 与 rev2 Target 时，连接互不串号（若当前产品一次只连接一个，仍应通过共享 socket/Find 层验证）。

### Phase 2：构建、发布与真实硬件闸门

1. 在正式构建脚本中固定 SDK provenance（Phase 0 的校验生效）；发布产物 `runtime.json`/`build.json` 记录 SDK 线标识或头文件哈希。
2. 新增 rev2 兼容的硬件验收项：
   - Diretta rev2 Target（如 `.205` / `TargetApp 261212.9` 或同代设备）：
     - 设备发现 → 输出选择 → 44.1k/88.2k PCM16/32 → Native DSD（DSF/DFF）→ 暂停/恢复/seek
     - 抓包或 Target 日志确认控制消息号已按 rev2 发送、媒体发往 MS2 数据口而非反馈口
   - rev1 Target（`148_1` / 现有用户设备）回归：
     - 保持 `peerRev2=false`，消息号/连接行为不变
3. 文档更新：若确认 rev2 支持，再更新 `docs/troubleshooting/diretta-headless-troubleshooting.md` 及构建文档中的 SDK provenance/兼容矩阵；本分析不替代发布验收结论。
4. 若选择使用 REA 148.1 库而非 Blue 路径：
   - 先验证 `bridge.cpp` 是否编译到 fallback 分支、零拷贝 API 是否缺失；
   - 解决 `WireRev` 进程级/按对象不一致；
   - 满足 REA 私有分发边界后才可用于内部构建，不建议直接进入公开仓库。

## 5. 风险与回滚

- 所有修改默认 rev1 路径不变；只有 `TargetConnectInfo.version == 2` 才走新分支。
- 不做自动降级/静默回退：rev2 不支持 DDS 就不走 raw；格式不支持仍明确失败，保持严格 Source Direct 语义。
- 若 rev2 真机出现无声/错速，优先按 REA 的播放修复清单排查 `0x1048/0x1049/0x48/MS2 mult`，不要改采样率、位深或进入 f32 DSP。
- 发布前必须跑 Phase 2 的 rev1 回归与 rev2 真机闸门；仅单测/仅发现成功不能作为兼容性验收。

## 6. 2026-12-15 实施记录

已按 Phase 0/1/2 的代码侧要求实施（真机硬件闸门待目标机执行）：

- 新增 `native/diretta-sys/src/diretta_wire_rev.hpp`：
  - rev1 ↔ rev2 消息号纯函数映射（27 同步 `+0x1000`、5 反馈 `+0x2000`、控制不变、EXT 三个例外）
  - 只改 16B 控制头时先校验 `0x64 0x00` 标记，保留其余字节与 `0x1049` option。
- 修改 `native/diretta-sys/src/bridge.cpp`：
  - 两种 SDK 头布局共用 `WirePacketBuffer` / `WireRevSocket`，Blue 路径的 `DirectSocket` 继承 `WireRevSocket`：
    - 发现路径使用外部 socket，`Find::Setting.LimitVersion=2`；根据 `PORT_REQ/PORT_ANS`（option0 index + option3 version）按目标自动识别 rev1/rev2（不依赖进程全局状态）
    - 连接路径从 `TargetConnectInfo.version` 读取选定目标版本；仅 `version==2` 启用控制面翻译
    - 只翻译控制口/反馈口包，媒体包按目标端口跳过；记录 `0x1049` option0 反馈口
    - rev2：`MSMODE_MS2`、不打开 raw socket、不做 `measSendMTU`（固定 1500）、保持 `setSink(..., noPing=true)`
    - rev1 路径保持 `MSMODE_AUTO`、raw socket 打开与原行为不变
  - fallback（legacy/官方 148 头）路径同样支持 rev2：rev1 仍走原内部 `Sync` socket（保持原行为），rev2 通过 `WireRevSocket` 外部 socket 适配（`MSMODE_MS2`、无 raw、MTU 1500）；`Find`/`scan` 在两种头布局下都使用 `LimitVersion=2` 的自动版本识别。
  - `getNewStream()` 实时回调未改动，仍无分配/无锁/无拷贝/无日志。
- 修改 `native/diretta-sys/build.rs`：加入 wire header 的 rerun 依赖。
- 构建 provenance：
  - `scripts/atom/diretta-sdk.ts` 新增 `readDirettaSdkProvenance()`：校验 SDK 148、`Find.hpp` 的 rev1 `LimitVersion` 接口、Blue 线 `setZeroCopy`，输出 profile（`blue-148-rev1`/`legacy-148-rev1`）与关键头文件 SHA-256；拒绝 Blue 20261208 等 rev2 精确版本门布局。
  - `build-core-native.ts`、`build-arm64-native.sh` 写入 `direttaSdkProfile` / `direttaSdkFingerprint`；`stage-core-system.ts`、`check-multiarch-build.py` 校验；`package-multiarch.sh` 与 `stage-core-system.ts` 将它们写入 `runtime.json`。
- 文档/门禁：
  - 更新 `docs/build-and-packaging.md` / `docs/en/build-and-packaging.md` / `ai/skills/splayer-atom-build/SKILL.md`。
  - 更新 `core/services/architectureGuards.test.ts` 适配已恢复的 AI 入口文档。
- 本地验证（2026-12-15）：
  - `g++ -std=c++20 -fsyntax-only` 对 Blue 261116 与 REA 148.1 头文件均通过
  - 链接 Blue 261116 SDK 编译对象通过
  - 独立 C++ 映射单测、UDP 回环 `WireRevSocket` 自动识别/rev2 翻译测试、`DirectSocket` 控制/媒体/反馈端口过滤测试通过
  - `DIRETTA_SDK_ROOT` 指向本地 Blue 261116 构建的假 SDK 后 `cargo test -p audio-engine-core --features diretta --lib diretta::tests` 通过
  - `cargo test -p audio-engine-core --lib`（无 diretta feature）198/198 通过
  - `pnpm test:node` 611/611 通过、`pnpm typecheck:node` 通过、相关 ESLint/Prettier 通过
  - 待执行：真实 rev2 Target（`.205`/261212.9）与 rev1 Target 的 PCM/DSD 硬件验收及发布打包；不得以本地回环测试代替硬件验收。

### 2026-12-15 真实硬件验证（临时隔离实例）

在 10.0.0.137 上用新构建的 x86 基础包（`2026.12.15-4-0ab999ca`，SDK profile `legacy-148-rev1`）解包到 `/tmp`，以独立数据副本和端口 14559 运行新 Core（未改动 `/opt/splayer-atom-core` 与运行中的 `splayer-headless`）：

- 发现：`/api/output/devices` 同时发现 5 台 Diretta Target——rev1 的 Monitor 08 MP（.153）、USB HiFi Audio（.136）、HSP&F.AUDIO KS03（.175）、SXW768-9038_C2（.170），以及 rev2 的 MB30P（.205，`TargetApp 261212.9`）。
- rev2 `.205`：
  - PCM 44.1k/16（WAV）：Core 状态 `playing`，`output.path=exact-pcm`、`bitPerfect=true`；Target 日志 `received connect request: mode=2 (UDP)`、`MS2 (UDP) data port ready: 41212`、ALSA `RUNNING`，`hw_ptr` 正常前进。
  - Native DSD（DFF `dsd_msbf`，DSD64/2.8224MHz 输入）：Core `native-dsd` 路径；Target 日志 `Alsa opened hw:0,0: 2 channels 1-bit 88200Hz ... started`、`MS2 (UDP) data port ready: 50515`，ALSA `RUNNING`，`hw_ptr` 正常前进。
- rev1 `.170`（SXW768）：PCM 44.1k/16 与 Native DSD 均 `playing`/`bitPerfect=true`，Target ALSA `RUNNING`，`hw_ptr` 前进；rev1 路径未受 rev2 改动影响。
- rev1 `.175` / `.136` / `.153`：PCM 44.1k/16 均 `playing`、`exact-pcm`；这些目标对本测试 DSD 文件返回明确的 `Diretta target does not support Source Direct Native DSD format`（未静默回退，符合严格 Source Direct 要求）。
- 结论：x86 构建机实际使用的官方 148 legacy 头布局已验证通过；发现、rev2 控制面、MS2 数据口、PCM 与 Native DSD 播放均可用。

### 2026-12-15 多架构打包与部署

本地产物（`out/`）：

| 产物 | 大小 | SHA-256 | 闸门 |
| --- | --- | --- | --- |
| `splayer-atom-core-2026.12.15-4-0ab999ca-20261215-linux-x86_64-multi.tar.gz` | 91M | `1a1f830f99eefa0a023cde815fe1d2b2a41ad69a8d0076152b00f0ee542e5d58` | `check-multiarch-package.sh` PASS（v1/v2/v3/v4/zen4） |
| `splayer-atom-core-2026.12.15-4-0ab999ca-20261215-linux-aarch64-multi.tar.gz` | 55M | `0bceeafc41e147fd6613facddfc3019928326860096369478c5a5cb466f9c0d5` | `check-multiarch-package.sh` PASS（arm64） |

打包身份：`atomVersion=2026.12.15-4`、`atomCommit=0ab999caaab4913cf102d87a98414d05e6eab139`、`sourceDirty=true`（基于未提交工作树构建，用于本轮硬件验证/部署，不是正式发布包；正式发布需提交并推送后从 clean worktree 重打）。SDK 溯源：`legacy-148-rev1`，指纹 `f0b3c4ea48a275149ab642c00add84c31b258fabe1dc38e38c9eb5c258116f02`。

部署到四台 x86 部署机（仅替换 `/opt/splayer-atom-core` 程序文件，使用 `install.sh --cpu <现有变体> --init none`；保留 `data` 目录/软链、现有 service 状态；每台生成 `.backup-*` 供回滚）：

| 主机 | 变体 | 部署前版本 | 部署后 | 数据文件数前/后 | 服务状态 |
| --- | --- | --- | --- | --- | --- |
| 10.0.0.102 | v2 | 1.3.2 (`81601faf`) | 2026.12.15-4 | 5 / 5 | systemd inactive；`splayer-headless` 与 14558 保持运行 |
| 10.0.0.104 | v4 | 2026.12.4 (`ab1d2488`) | 2026.12.15-4 | 8 / 8 | systemd inactive；`splayer-headless` 与 14558 保持运行 |
| 10.0.0.137 | v3 | 2026.12.4 (`ab1d2488`) | 2026.12.15-4 | 3 / 3 | OpenRC stopped |
| 10.0.0.227 | v2 | 2026.12.4 (`ab1d2488`) | 2026.12.15-4 | 2 / 2 | OpenRC stopped |

部署后隔离烟测（独立 `/tmp` 数据/缓存、端口 14559，不触碰主机 data 与 14558/服务状态，测完停止并清理临时文件）：

- `.137`（v3 最终包）与 `.102`（v2）、`.104`（v4）、`.227`（v2）均启动成功，`/api/info` 返回 `2026.12.15-4`/`0ab999ca`/`diretta=true`，`/api/output/devices` 均发现 5 台 Diretta Target（含 rev2 MB30P 与 4 台 rev1），证明部署后的各 CPU 变体均可加载 Diretta native addon 并完成新协议发现。
- `.137` 的 rev1/rev2 PCM/DSD 真机播放验证沿用上节隔离实例结果；正式硬件验收仍需在目标机上另行记录。

