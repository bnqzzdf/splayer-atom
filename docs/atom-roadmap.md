# SPlayer Atom 路线图

> 最后更新：2026-11-30

## 产品范围

SPlayer Atom 运行在 Linux x86-64 或 aarch64，由 Core 和浏览器中的 Web Control 组成。产品面向可信局域网中的单用户，只使用一个活动输出。Node 是默认运行时，Bun 为实验性选项。

维护者已关闭此前的开发与验收待办。发布候选包仍按[硬件清单](./hardware-release-checklist.md)和[在线服务清单](./live-provider-acceptance.md)验证实际播放及真实账号。

## 后续开发

当前没有排期的开发或验收任务。新需求或缺陷确认后再列入待办。

## 版本与发布

源码采用日期版本，以 `package.json` 和[发版流程](./build-and-packaging.md#发布标签)为准。已发布产物见 [GitHub Releases](https://github.com/bnqzzdf/splayer-atom/releases)，构建和安装要求见[多架构指南](./multiarch-build.md)。

仓库长期约束见 [AGENTS.md](https://github.com/bnqzzdf/splayer-atom/blob/dev/AGENTS.md)，开发流程见[开发指南](./atom-development.md)。
