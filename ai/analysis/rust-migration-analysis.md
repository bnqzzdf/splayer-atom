# SPlayer Atom Rust 迁移可行性分析

> 最后更新：2026-12-07

分析基线：`ab1d2488`（与 `bnqzzdf/splayer-atom` 的 `dev` 一致）。

## 结论

**不建议现在做“全量 Rust 重写”。** 当前“Node Core 单一权威 + Rust 承担实时音频与平台协议”的混合架构是合理的；继续按 Qobuz/TIDAL 的先例做“协议型代码渐进 Rust 化”性价比最高。只有当“设备上不出现 Node 运行时 / 必须单二进制”成为硬需求时，才值得立项全量迁移，且插件宿主是决定成败的门槛。

## 1. 项目与代码现状

SPlayer Atom 是 Linux 上的无头音乐服务器：Node Core 持有音乐域状态，浏览器 Web Control 通过 HTTP/WS 控制，单用户、单活动输出，Diretta 路径要求严格 bit-perfect。

| 层          |                                                                                                                         规模 | 职责                                                                                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust native |                                                                                                                 **28.9k 行** | `audio-engine-core` 23.5k（ALSA、Diretta、DSD、SACD、CUE、解码、EQ/响度/变速、元数据、扫描、播放器）；`streaming-api` 3.7k（Qobuz/TIDAL 协议）；N-API 绑定 1.6k；`diretta-sys` 0.1k |
| Node Core   |                                                                                          **30.6k 行 TS**（248 个非测试文件） | services 11.4k、apis 8.7k、atom 4.3k、plugins 2.8k、database 2.1k、server 0.3k                                                                                                      |
| Web Control |                                                                                        **约 54k 行**（Vue 28.4k + TS 25.4k） | 浏览器 UI，只消费 Core 快照/事件                                                                                                                                                    |
| 契约        | 23 个 shared 类型文件、约 19 张 SQLite 表、约 196 个 HTTP 路由注册点、12 类 Core 控制事件 + 播放器投影事件、7 个 WS 控制动作 | Core/Web 边界                                                                                                                                                                       |
| 测试        |                                                                     112 个 TS 测试文件（约 11.9k 行）、255 个 Rust `#[test]` |                                                                                                                                                                                     |
| 部署        |                                                       参考 Node 24.22.2，现有 bundled 产物约 55–90 MB tar.gz；Bun 为实验选项 |                                                                                                                                                                                     |

架构文档明确写了边界：**Rust 只做平台协议/音频引擎，Node 是唯一的 Core authority**（[Qobuz / TIDAL Rust 协议引擎指南](../../docs/streaming-rust-guide.md)）。这不是历史包袱，而是有意的设计。

## 2. Rust 已经覆盖了最有价值的部分

- 实时音频链路、Diretta 严格直通、DSD/SACD、CUE、解码、EQ/响度/变速、元数据与扫描，全部已在 Rust。
- Qobuz/TIDAL 的 OAuth/PKCE、签名、DASH、播放源解析，也已在 Rust。
- 也就是说：**重写不会提升音质或实时性**，风险最高的代码本来就不在 Node 里。

## 3. 剩余 Node 部分逐项可行性

| 子系统                      | 现状                                                               | Rust 可行性                                   | 难度                                                  |
| --------------------------- | ------------------------------------------------------------------ | --------------------------------------------- | ----------------------------------------------------- |
| HTTP/WS 服务                | Hono + ws，约 196 个路由注册点                                     | axum/tokio-tungstenite 直接对应               | 中：要复刻 Range/流式响应、缓存路由、请求守卫等行为   |
| SQLite 持久化               | better-sqlite3，约 19 张表                                         | rusqlite/sqlx，schema 可原样复用              | 中：迁移、WAL、旧数据目录兼容                         |
| 播放会话/队列/预载/重试     | `playbackSession` 1758 行、preloader 514 行、resolver 563 行       | 纯状态机，可移植                              | 高：Diretta 策略、gapless、失败重试都要重新做硬件验收 |
| NetEase/QQ/Kugou            | 约 7.4k 行，自研 eapi/weapi/xeapi、tripledes/QRC、Kugou crypto/KRC | Rust 有对应 crypto/HTTP crate                 | 高：协议黑盒且变动频繁，真实账号验收成本高            |
| 插件系统                    | 2.8k 行，`node:vm` 沙箱 + fork 子进程 + LX `user_api` shim         | 需嵌入 QuickJS/deno_core，或保留 Node sidecar | **最高，硬门槛**                                      |
| UPnP                        | 约 1.2k 行（SSDP/SOAP/DIDL）                                       | 可用 Rust crate 或自写                        | 中：渲染端兼容性要靠实体设备验收                      |
| Subsonic/Jellyfin/Emby/LMS  | 约 1.3k 行                                                         | reqwest + serde，机械                         | 中低：服务端 quirks 多                                |
| ListenBrainz/下载/缓存/统计 | 已有子进程隔离或边界清晰                                           | tokio 任务/进程                               | 低                                                    |
| Web Control                 | Vue 3                                                              | 保留不动                                      | —                                                     |

插件是决定性问题：LX Music 脚本是任意 JS，`lx-shim` 还提供了 Node `crypto`（AES/RSA/randomBytes）、网络请求、存储和播放器控制。Rust 要么嵌入 JS 引擎并重做 shim，要么继续带一个 Node 子进程跑插件——后者会让“去掉 Node”的收益大打折扣。

## 4. 为什么全量重写不划算

1. **语言数量不会减少。** Web 仍是 Vue/TS（约 54k 行），插件仍是 JS。Rust 变成 Core 语言后，仓库依然是 Rust + TS/Vue + JS 三种，只是 Node 从服务端消失。
2. **性能收益很小。** 单用户、局域网、单输出；音频回调和解码已经在 Rust 线程；Node 只做低频控制与 I/O，不是瓶颈。
3. **安全性收益有限。** TS Core 本身是内存安全的；真正涉及 FFI 和实时约束的代码已经是 Rust。
4. **成本高、回归面大。** 30.6k 行 Core + 12k 行测试 + 7.4k 行三方平台协议；粗略量级 **9–15 人月**（含移植测试、联调，不含长期维护），还要叠加 Diretta/ALSA/UPnP 实体机与真实账号验收。
5. **现有混合架构已有成功先例。** Qobuz/TIDAL 就是“Rust 协议引擎 + Node 薄 adapter + Node 保留 session/authority”，文档还明确禁止恢复 TS fallback 或第二套数据库。这条路已被验证可行。

## 5. 可选路线

### A. 只重构现有 Rust（1–3 周）

收益主要是代码整洁度。当前 crate 划分、clippy 严格度和 255 个测试都不错，除非有具体痛点，否则 ROI 低。

### B. 渐进迁移（推荐）

1. **Phase 0**：冻结 HTTP/WS 契约（golden tests/JSON Schema），建立基线指标（产物大小、RSS、启动时间、请求吞吐）。仓库里已有 `bench:core:bun` 可复用。
2. **Phase 1**：把边界清晰的叶子服务迁到 Rust（ListenBrainz、下载/缓存、统计），Node 保留 API。
3. **Phase 2**：按 Qobuz/TIDAL 模式，逐个把 NetEase/QQ/Kugou 协议引擎迁到 Rust；Node 仍持有 provider session、凭据、Track 规范化和播放策略。
4. 到这里通常就可以停：既减少了最脆弱的 JS 协议代码，又没有动播放权威。

### C. 全量 Rust Core（需单独立项）

前置条件是：插件宿主方案确定（QuickJS 兼容性验证或接受 Node sidecar）、三家 provider 已迁完、`shared/types` 改为 Rust 生成 TS。满足后再做“Rust 实现同一契约 + 影子运行对比 + 按服务切换”。估算 **9–15 人月**，小团队约 3–6 个月日历时间，且期间功能开发基本冻结。

### D. 连 Web 一起 Rust/WASM 重写

不建议。约 54k 行 UI 代码、Vue 生态和迭代速度都是净损失，对产品没有对应收益。

## 6. 建议

- 如果痛点是**产物体积/内存/启动**：先用现有 bench 脚本测 Node vs Bun，再决定是否值得写 Rust 原型；不要凭感觉重写。
- 如果痛点是**设备上不想装 Node**：先做插件宿主原型（QuickJS + 真实 LX 脚本兼容性测试）。这是 go/no-go 门槛；过不了，全量 Rust 的收益就不成立。
- 如果痛点是**代码质量/协议脆弱性**：直接走 Phase 2，把三家在线平台协议逐步迁 Rust，这是当前架构已经验证过的路径。

## 7. 待拍板问题

需要拍板的三件事：

1. 是否把“无 Node / 单二进制”列为硬需求；
2. LX 插件兼容是否必须 100%；
3. 谁来长期维护 Rust Core。

这三个答案会直接改变上面的结论。

## 数据口径

- 行数：`git ls-files` 后按扩展名统计，排除 `*.d.ts` 与测试文件；Vue 单列。
- 路由数：`core/atom`、`core/server` 下 `.get/.post/.put/.patch/.delete` 注册点，排除测试文件。
- 表数：`CREATE TABLE` 去重统计。
- 产物大小：`out/` 下 1.2.0 bundled tar.gz（x86-64/aarch64/Diretta 变体）。
- 人月为按当前代码量做的粗略量级估算，不是排期承诺。
