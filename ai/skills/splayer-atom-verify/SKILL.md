---
name: splayer-atom-verify
description: 运行 SPlayer Atom 本地开发门禁与提交前检查。当用户说“跑类型检查/测试/门禁”“提交前检查”“修 CI”“检查文档时间戳”时使用。覆盖 Node/Rust/文档门禁、参考工具链与常见环境坑。
---

# SPlayer Atom 本地验证

权威规则见 `AGENTS.md`、`docs/atom-development.md` 与 `.github/workflows/dev.yml`；本技能只整理可重复执行的验证顺序和本机环境要点。

## 0. 环境

- Node/pnpm/Bun 版本固定在 `mise.toml`（Node `24.22.2`、pnpm `11.5.2`、Bun `1.4.4`）。打包脚本会强制校验参考 Node；本机系统 Node 版本不一致时优先用 `mise` 或显式 PATH。
- `package.json` 的 `version` 固定为 `0.0.0`；版本号用 `pnpm release:version` 读取，不要从 `package.json` 推断。
- 原生模块需要 `libasound2-dev`、`pkg-config`、`clang`/`libclang`。Clang 不在默认路径时设置 `LIBCLANG_PATH`（必要时同时设置 `LD_LIBRARY_PATH` 与 `BINDGEN_EXTRA_CLANG_ARGS`）。
- 手册构建的 Python 依赖只在发布手册时需要：`reportlab`、`pypdf`、Noto CJK 字体；见 `docs/manual/README.md`。

## 1. 必跑门禁

在仓库根目录执行（与 CI 对齐）：

```bash
pnpm typecheck
pnpm lint
pnpm test
cargo clippy --workspace --all-targets
cargo test --workspace
pnpm docs:stamp:check
pnpm docs:build
git diff --check
```

- `pnpm test` = `pnpm test:node`（`core/**`、`src/**`）+ `pnpm test:web`（vitest）。
- 修改了 Diretta 相关 Rust/C++ 时追加：

```bash
DIRETTA_SDK_ROOT=<sdk-root> DIRETTA_CPU_VARIANT=v2 \
  cargo test -p audio-engine-core --features diretta --lib diretta::tests
```

没有 SDK 时不要把无 feature 测试冒充为 Diretta 验证；记录环境限制。

- 修改 `native/diretta-sys/src/bridge.cpp` 后，至少对实际 SDK 和兼容的另一套头布局各做一次
  `g++ -std=c++20 -fsyntax-only -I<sdk>/Host ... bridge.cpp`（Blue/legacy 头布局见
  `docs/build-and-packaging.md` 与 `ai/skills/splayer-atom-diretta/SKILL.md`）。

## 2. 文档门禁

- 修改 `docs/**/*.md` 后运行 `pnpm docs:stamp` 刷新时间戳，再运行 `pnpm docs:stamp:check` 和 `pnpm docs:build`。
- 文档时间戳文件正则只认 `> 最后更新：YYYY-MM-DD` / `> Last updated: YYYY-MM-DD`。
- 新增 `docs/` 文件名优先使用 ASCII，避免 `sync-doc-timestamps.ts` 读取 `git ls-files` 的非 ASCII 转义路径时失败。
- `pnpm docs:build` 会把 `docs/` 下的 Markdown 页面（除配置排除项）全部渲染；新增页面不要留死链。
- 手册 PDF 是二进制文件；提交前检查时不要用针对文本的空白检查扫描 PDF 内容，提交后工作树应保持干净。

## 3. 结果与边界

- 真机播放、Diretta Target 连接、原生 DSD、在线账号权益都不是本技能能代替的；分别转 `splayer-atom-deploy-verify` 与 `docs/live-provider-acceptance.md`。
- 本地构建使用 `--allow-unpublished` 仅限本地试验包；正式发布必须使用已发布提交且 `sourceDirty=false`。
