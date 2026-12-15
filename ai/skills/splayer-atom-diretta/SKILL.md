---
name: splayer-atom-diretta
description: 修改或排查 SPlayer Atom 的 Diretta Source Direct 实现、SDK provenance、protocol rev1/rev2 Target 适配与无声音问题。当用户说“Diretta 发现不到/没声音”“改 bridge”“支持 rev2 Target”“Diretta SDK/排障/硬件验收”时使用。只做 Diretta 代码与验证操作指引，规则以 AGENTS 和排障文档为准。
---

# SPlayer Atom Diretta 开发与排障

权威约束：`AGENTS.md`、`docs/troubleshooting/diretta-headless-troubleshooting.md`、`docs/build-and-packaging.md`。本技能只提供服务边界、代码地图和操作顺序，不复制第二份规则。

## 1. 不可破坏的边界

- 链路：Node Core → `audio-engine.node` → `audio-engine-core::direct_runtime` → `diretta` → `diretta-sys` → Host SDK / Target。
- 严格 Source Direct：保留 PCM 有效位/采样率/声道与 Native DSD 逻辑 one-bit 序列/位率/声道；不做重采样、音量、EQ、fade、DoP、DSD→PCM 或静音降级。格式不支持必须明确失败。
- `native/diretta-sys/src/bridge.cpp` 是唯一 C++ bridge；不要恢复 `cfg(atom_diretta)`、第二套 bridge 或在 `build.rs` 猜 SDK 路径。
- `getNewStream()` 实时回调只借用 Direct ring 的 payload；禁止 discovery、日志、mutex、动态分配、样本拷贝改路径。
- 控制面适配按**连接/Target**持有版本状态，不能写进进程全局；只有目标 `version == 2` 走 rev2 控制面路径，rev1 行为保持不变。

## 2. 代码地图

| 文件                                                                                 | 职责                                                                |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `native/diretta-sys/src/bridge.cpp`                                                  | 发现、连接、rev2 socket 适配、Format exact 协商、FFI 导出           |
| `native/diretta-sys/src/diretta_wire_rev.hpp`                                        | rev1 ↔ rev2 消息号纯函数映射与 16B 控制头重写                       |
| `native/audio-engine-core/src/diretta/mod.rs`                                        | Rust FFI、设备选择、静态断言与 Diretta 单元测试                     |
| `native/audio-engine-core/src/direct_pcm.rs`、`direct_dsd.rs`                        | 严格 PCM/DSD 数据面；不加处理链                                     |
| `scripts/atom/diretta-sdk.ts`                                                        | SDK 148 与 provenance（`blue-148-rev1` / `legacy-148-rev1`）校验    |
| `scripts/atom/build-core-native.ts`、`build-arm64-native.sh`、`stage-core-system.ts` | 构建/打包时写入并校验 `direttaSdkProfile` / `direttaSdkFingerprint` |

## 3. rev1 / rev2 适配检查点

- 发现阶段设置 `Find::Setting.LimitVersion = 2`，从 `TargetConnectInfo.version` 读取版本；`>2` 明确拒绝。
- 只有 rev2 启用控制面 ID 翻译：同步流 `+0x1000`、反馈流 `+0x2000`、控制不变、EXT `0x7f00/0x7f01/0x7f02` 显式例外；先查 EXT 再判断 `>=0x100`。
- 只改 16B 控制头（标记 `0x64 0x00`）的字节 4..5；`0x1049` 的 option0/option1 绝不能被改写。
- 发送侧按目标端口区分控制/反馈/MST2 数据包；**媒体数据面绝不翻译**。记录反馈口来自入站 `0x1049` option0。
- rev2 连接使用 `MSMODE_MS2`、固定 MTU 1500、不打开 raw/DDS、保持 `setSink(..., noPing=true)`；rev1 保持 `MSMODE_AUTO` 与 raw 路径。
- 发现结束后复位临时探测 socket 的版本状态，避免混合 rev1/rev2 目标把状态带入 rev1 MTU 探测；bind 失败要关闭 socket。
- SDK 148 基线要求 `Find.hpp` 的 `std::uint16_t LimitVersion;`（rev1 兼容布局）；拒绝 Blue 20261208 等 rev2 精确版本门布局。

## 4. 变更后的验证

```bash
# 两套 SDK 头布局语法检查（见 splayer-atom-verify）
g++ -std=c++20 -fsyntax-only -I<sdk-root>/Host -Inative/diretta-sys/src \
  native/diretta-sys/src/bridge.cpp
cargo test -p audio-engine-core --features diretta --lib diretta::tests
cargo test -p audio-engine-core --lib
```

再按 `splayer-atom-verify` 跑全量门禁。**本地回环/fixture 不是硬件验收**：真实 Target 的 PCM/DSD 必须按 `splayer-atom-deploy-verify` 在目标机验证，并保留 Core 状态、Target 日志与 ALSA `hw_ptr` 证据。

## 5. 排障顺序

1. **发现不到 Target**：确认 `LimitVersion=2`、SDK 布局/fingerprint、网络接口；不要把用户态 discovery 成功当作 root 连接权限证明。
2. **连接失败/无声音**：检查 Target 是否被其他 Host 独占、Core 是否 root、格式协商是否明确报错；不要通过改采样率/进 DSP 绕过。
3. **rev2 无声/错速**：确认目标上报版本为 2、Target 日志有 `mode=2` 与 MS2 数据口、`0x1049` 的反馈/数据端口未被改写；再查 REA/MS2 播放要点，不要动媒体 payload 或 PCM/DSD 位序。
4. **格式不支持**：预期出现明确错误（如 `Diretta target does not support Source Direct ... format`），队列停止且无降级；以 Core 日志文案与格式协商结果为准，不依赖 HTTP 200 或通用错误码猜测成功。
5. **回归确认**：rev1 目标与 rev2 目标都要覆盖；严格遵守 `AGENTS.md` 的无 fallback 原则，不加入静默重试或第二套实现。
