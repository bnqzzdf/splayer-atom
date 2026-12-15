# SPlayer Atom AI 文档

> 最后更新：2026-12-07

本目录集中管理 SPlayer Atom 的 AI 相关文档：AI 指令索引、可复用技能、非权威分析。
**规则不在这里复制**：长期约束只有根目录 `AGENTS.md` 一份；本目录负责索引与工具适配，避免出现第二套架构、类型或文件清单。

## 权威顺序

1. 根目录 [`AGENTS.md`](../AGENTS.md)：长期约束、边界与工程约定。
2. [`docs/atom-roadmap.md`](../docs/atom-roadmap.md)：产品范围、优先级与验收状态。
3. [`docs/atom-development.md`](../docs/atom-development.md)：开发、提交与验证工作流。
4. 工具适配文件：`CLAUDE.md`、`.github/copilot-instructions.md`、`.github/instructions/review.instructions.md`。
5. 本目录的分析文档：只作参考，不构成需求、优先级或验收结论。

## 文件索引

| 路径                                                                                                      | 作用                    | 位置说明                                 |
| --------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------- |
| [`AGENTS.md`](../AGENTS.md)                                                                               | 长期约束与工程约定      | 必须在仓库根目录，工具会自动读取         |
| [`CLAUDE.md`](../CLAUDE.md)                                                                               | Claude Code 入口        | 必须在仓库根目录                         |
| [`.github/copilot-instructions.md`](../.github/copilot-instructions.md)                                   | GitHub Copilot 入口     | 必须在 `.github/`                        |
| [`.github/instructions/review.instructions.md`](../.github/instructions/review.instructions.md)           | Copilot 审查指引        | 必须在 `.github/instructions/`           |
| [`ai/skills/splayer-atom-build/SKILL.md`](./skills/splayer-atom-build/SKILL.md)                           | 多架构构建技能          | 构建 x86 五变体 + aarch64，并打包/跑闸门 |
| [`ai/skills/splayer-atom-release/SKILL.md`](./skills/splayer-atom-release/SKILL.md)                       | GitHub Release 发布技能 | 按 satld 结构发布构建包、手册与校验资产  |
| [`ai/analysis/rust-migration-analysis.md`](./analysis/rust-migration-analysis.md)                         | Rust 迁移可行性分析     | 非权威；结论以 AGENTS/roadmap 为准       |
| [`ai/analysis/diretta-rev2-compatibility-analysis.md`](./analysis/diretta-rev2-compatibility-analysis.md) | Diretta rev2 兼容性分析 | 非权威；含 REA/satld 对比与可执行方案    |

`.agents/skills` 是本地的技能发现入口，指向 `ai/skills`；`.agents/` 被 `.gitignore` 忽略，不会入库。

## 本地技能发现

新克隆后执行一次，让 ZCode 仍从 `.agents/skills` 发现技能，真实文件只在 `ai/skills/`：

```bash
mkdir -p .agents
ln -sfn ../ai/skills .agents/skills
```

## 维护规则

- 规则变更先改 `AGENTS.md`，再改工具适配文件；不要在本目录新增第二份架构/类型/测试清单。
- 新增 AI 指令或技能时，更新本文件的索引；技能放在 `ai/skills/`，分析文档放在 `ai/analysis/`。
- 技能里不得写入密码或 token；主机与凭据只引用 `~/.dsh-secrets`，发布 token 只从文件读取。
- 分析文档要标明基线 commit 与数据口径；不作为发布或验收证据。
- `AGENTS.md`、`CLAUDE.md` 和 `.github/` 中的入口文件必须留在原路径，否则工具无法发现；本目录只做索引与内容归一。
