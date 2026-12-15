---
name: splayer-atom-repo-sync
description: 比较、同步 SPlayer Atom 的本地仓库、fork（harmonyosnews/splayer-atom-dev）与上游仓库（bnqzzdf/splayer-atom），处理分支/tag、发布身份与上游 PR。当用户说“比较仓库”“同步提交到上游”“同步 fork”“提 PR”“检查远端权限/差异”时使用。
---

# SPlayer Atom 仓库比较与同步

## 0. 仓库拓扑与权限

- `origin`：`https://github.com/bnqzzdf/splayer-atom.git`（上游；`harmonyosnews` 账号通常只有读权限）。
- `atomdev`：`git@github.com:harmonyosnews/splayer-atom-dev.git`（fork，推送目标；`default_branch=dev`）。
- `fork`：`git@github.com:harmonyosnews/splayer-atom.git`（另一 fork remote；不要与 `atomdev` 混淆）。
- GitHub token：`~/.dsh-secrets/gh-token`，属于 `harmonyosnews`；不要打印 token，也不要出现在命令行参数中。HTTPS git 可用 `GIT_ASKPASS=~/.dsh-secrets/git-askpass.sh` 与外层环境变量，token 只在请求头/askpass 读取。

权限必须实时核验，不能从 Contributors 图或历史合并提交推断：

```bash
python3 - <<'PY'
import json, urllib.request
from pathlib import Path
tok = Path.home().joinpath(".dsh-secrets/gh-token").read_text().strip()
for repo in ["bnqzzdf/splayer-atom", "harmonyosnews/splayer-atom-dev"]:
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}",
        headers={"Authorization": "token " + tok, "User-Agent": "repo-sync"},
    )
    data = json.load(urllib.request.urlopen(req, timeout=30))
    print(repo, data["permissions"])
PY
GIT_ASKPASS=/home/kele/.dsh-secrets/git-askpass.sh GIT_TERMINAL_PROMPT=0 \
  git push --dry-run origin refs/heads/dev
```

## 1. 只读比较

```bash
cd /home/kele/splayer-atom-core
git fetch origin dev --tags
git fetch atomdev dev --tags
git rev-parse origin/dev atomdev/dev
git log --oneline --decorate origin/dev..atomdev/dev   # fork 领先提交
git log --oneline --decorate atomdev/dev..origin/dev   # fork 落后提交
git diff --stat origin/dev...atomdev/dev               # 树差异
git diff --name-status origin/dev...atomdev/dev
git ls-remote --tags --refs origin | sort -k2
git ls-remote --tags --refs atomdev | sort -k2
```

- 用 GitHub API 读 `releases`、`pulls` 与 `compare` 结果时，token 只从文件读取；对比报告分别列出 commit 差异、tag 差异、Release 资产差异、PR 状态与当前权限。
- `Contributors` 图只统计历史作者，不代表当前 `push` 权限；以 `permissions` 与 `git push --dry-run` 为准。

## 2. 同步本地到 fork

```bash
git push atomdev refs/heads/dev
git push atomdev refs/tags/<new-tag>
```

- 标签指向冻结构建提交（不是之后的台账/手册文档提交）；不要移动已发布 tag；保留 `v<version>` 与 `runtime.json` 的 `atomCommit` 一致。
- `pnpm release:tag --push` 默认推 `origin`（上游），在 fork 发布时先在本地打 tag，再显式推 `atomdev`（或在上游有写权限时再推 `origin`）。
- 正式构建要求提交可从网络远端解析为 published；在构建机克隆中需要存在 `refs/remotes/<network-remote>/<branch>` 包含该提交（例如 `git fetch atomdev dev` 或 `git fetch https://github.com/harmonyosnews/splayer-atom-dev.git dev:refs/remotes/atomdev/dev`）。否则 staging 会报未发布提交。
- 构建包、手册 PDF 与 `.sha256` 只作为 GitHub Release 资产；不要提交进 git（100MB 硬限制）。仓库 `releases/` 保持为空。

## 3. 同步到上游

- 先用上面的权限检查/dry-run 确认 `bnqzzdf/splayer-atom` 可写。
- **有写权限**：确认 `origin/dev` 是当前 `dev` 的祖先，再 fast-forward 推送 `dev` 与需要同步的新 tag；不要 force-push 或重写他人历史。
- **只有读权限**：从 fork 提交上游 PR（Python 使用 token 文件，token 不进命令行）：

```python
import json, urllib.request
from pathlib import Path
tok = Path.home().joinpath(".dsh-secrets/gh-token").read_text().strip()
payload = {"title": "<摘要>", "head": "harmonyosnews:dev", "base": "dev", "body": "<变更与验证>"}
req = urllib.request.Request(
    "https://api.github.com/repos/bnqzzdf/splayer-atom/pulls",
    data=json.dumps(payload, ensure_ascii=False).encode(), method="POST",
    headers={"Authorization": "token " + tok, "Accept": "application/vnd.github+json",
             "Content-Type": "application/json", "User-Agent": "repo-sync"},
)
print(json.load(urllib.request.urlopen(req, timeout=60))["html_url"])
```

- PR 创建后读取 `GET /repos/bnqzzdf/splayer-atom/pulls/<n>` 与 `/commits` 核对提交列表和 `mergeable_state`；页面显示 `Merge is blocked — User does not have push access` 时由上游维护者合并，不要尝试绕过权限。
- 上游无法写时明确报告“PR 已提交但无法合并”，不要把 PR 当作已同步到上游 `dev`。
- 合并后再 `git fetch origin dev` 核对远端 `dev` 包含全部提交；若上游有新提交，先比较再处理，不覆盖上游历史。
