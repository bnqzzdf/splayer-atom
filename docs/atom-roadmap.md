# SPlayer Atom 路线图

> 最后更新：2026-12-13

## 产品范围

SPlayer Atom 运行在 Linux x86-64 或 aarch64，由 Core 和浏览器中的 Web Control 组成，核心定位为**本地古典音乐库管理与 Diretta / ALSA 高保真 Source Direct 播放**。产品面向可信局域网中的单用户，只使用一个活动输出。Node 是默认运行时，Bun 为实验性选项。

## 已完成里程碑

- **高保真播放与部署基线**：Diretta Source Direct（PCM / 原生 DSD）、ALSA 直通与处理模式、UPnP Renderer、CUE 与 SACD 立体声分轨、多架构打包与 systemd / OpenRC / AudioSys 部署验收。
- **古典音乐管理 Phase 1（采集与呈现）**：多格式多值古典标签解析（含 DSF / DFF / SACD TOC / 多 FILE CUE）、专辑内作品→乐章分组、大套装碟片副标题导航、内嵌 PDF 册页与扫描图浏览、作品级随机与原子入队、Source Direct Signal Path 透明展示与全屏古典上下文面板。
- **古典音乐管理 Phase 2（领域模型与多版本对比）**：规范化古典索引（SQLite v12 + FTS5）、跨专辑与大套装作品自动归并、作曲家 / 作品 / 演绎者一级视图、多录音版本对比页、MinimServer 风格 Focus 多维分面筛选、单部作品循环 / 上下部作品跳转 / 播完当前作品定时停止与作品分组队列重排。
- **古典音乐管理 Phase 3（整理与收藏家体验）**：Core 非破坏性元数据覆盖层与批量古典标签编辑、缺失元数据巡检、限速（1 req/s）按需 MusicBrainz 识别与 ListenBrainz MBID 透传、本机实体级收藏、作品分组歌单重排、按聆听时长加权的古典统计与 Core 统一听歌历史。
- **古典音乐管理 Phase 4（原封大套装、便携侧车与曲库精度升级）**：原封大套装（Original Jacket Box Set）双策略自动识别（目录编号型 + 发行系列前缀型）、原封封面网格、跨碟作品检索与手动重命名/解散/折叠单碟；便携侧车元数据 `atom-metadata.json` 只读扫描与 Web 导出/导入；真实古典曲库解析精度升级（独立单乐章作品、子乐章编号 `Ia/IVa-b`、智能演职员拆分与指挥/乐团识别）；底层存储 `EIO` 故障结构化诊断（HTTP 503）与扫描/册页容错提示。

## 后续开发

当前主线古典管理 Phase 1–4 已完成。发布候选包仍按[硬件清单](./hardware-release-checklist.md)和[在线服务清单](./live-provider-acceptance.md)验证实际播放及真实账号；后续需求或缺陷确认后再列入待办。

## 版本与发布

源码采用日期版本，以 `package.json` 和[发版流程](./build-and-packaging.md#发布标签)为准。已发布产物见 [GitHub Releases](https://github.com/bnqzzdf/splayer-atom/releases)，构建和安装要求见[多架构指南](./multiarch-build.md)。

仓库长期约束见 [AGENTS.md](https://github.com/bnqzzdf/splayer-atom/blob/dev/AGENTS.md)，开发流程见[开发指南](./atom-development.md)。
