---
name: splayer-atom-release
description: 把 SPlayer Atom Core 构建包与 PDF 使用手册发布到 GitHub Release，并按 satld 的 Release 内容结构排版。当用户说“发布 SPlayer Atom”“上传构建体/手册到 Release”“改 GitHub Release 内容”“参考 satld 的 Releases 排布”“把构建包从仓库改成 Release 资产”“同步发布到仓库”时使用。
---

# SPlayer Atom GitHub Release 发布

目标仓库：`harmonyosnews/splayer-atom-dev`（公开）。
默认分支：`dev`。
Token：`/home/kele/.dsh-secrets/gh-token`（**不要打印、不要写进命令参数、不要用 `ps` 查看带 token 的进程**）。

相关技能：构建见 `splayer-atom-build`，本地门禁见 `splayer-atom-verify`，部署与硬件验收见 `splayer-atom-deploy-verify`，fork/上游同步与 PR 见 `splayer-atom-repo-sync`。

## 0. 输入与前置检查

需要：

- 版本：`pnpm release:version` / `runtime.json` 的 `atomVersion`（不要把 `package.json` 的 `0.0.0` 当版本）
- 构建提交：`runtime.json` 的 `atomCommit`；确认 `sourceDirty=false` 以及 Diretta 变体的 `direttaSdkProfile` / `direttaSdkFingerprint` 与 `build.json` 一致
- 两个包：`out/splayer-atom-core-*-linux-x86_64-multi.tar.gz` 与 `*-linux-aarch64-multi.tar.gz`
- 两个 `.sha256`
- 手册 PDF：`docs/manual/SPlayer-Atom-使用手册-v<version>.pdf` 及对应 `REPORT-<version>.md`
- Release 标签：`v<version>`（指向冻结构建提交，不是之后的文档/台账提交）

发布前先跑 `splayer-atom-verify` 的本地门禁，并完成 `splayer-atom-deploy-verify` 的真机验证；随后核对包闸门：

```bash
cd /home/kele/splayer-atom-core
(cd out && sha256sum -c splayer-atom-core-<version>-<commit8>-<date>-linux-x86_64-multi.tar.gz.sha256)
(cd out && sha256sum -c splayer-atom-core-<version>-<commit8>-<date>-linux-aarch64-multi.tar.gz.sha256)
sh scripts/atom/check-multiarch-package.sh out/*-linux-x86_64-multi.tar.gz
sh scripts/atom/check-multiarch-package.sh out/*-linux-aarch64-multi.tar.gz
```

检查 tag 是否存在：

```bash
git ls-remote --tags git@github.com:harmonyosnews/splayer-atom-dev.git 'refs/tags/v<version>'
```

如果 tag 已存在但指向较早的发布提交，而二进制由 `dev` 的较新提交构建：保留 tag 不动，在 Release 正文注明“标签指向 `<tag-commit>`；二进制由 `<build-commit>` 构建（含 N 个发布后修复）”。不要移动已发布 tag。

## 1. 手册

如果手册还没生成或需要改版本：

1. 更新 `docs/manual/build_manual.py`：
   - `OUT` 文件名
   - 封面/页脚 `DOC v<version>`、日期
   - `document_info()` 的版本、构建身份、修订记录
   - 新增能力、发布链接、构建身份
   - PDF 元数据 `title` / `subject`
   - 同步更新 `docs/manual/README.md` 与 `docs/manual/REPORT-<version>.md`，移除旧版 PDF/REPORT（保留历史版本只在修订记录中）
2. 构建：

```bash
cd docs/manual
python3 prepare_fonts.py   # 首次或字体缺失
python3 build_manual.py
```

3. 检查：
   - 页数（当前基线 33 页，以实际 PDF 为准）
   - `pypdf` 文本扫描：当前版本/commit 存在；旧版本只允许出现在修订记录
   - 封面、目录、新增章节与末页视觉检查；确认封面包大小按实际字节数换算
   - `fonts/`、`.build-preview.pdf`、`__pycache__/` 不提交；手册源码/PDF/报告在冻结构建提交之后单独提交并推送

Release 资产名用 ASCII：

```text
SPlayer-Atom-User-Manual-v<version>.pdf
SPlayer-Atom-User-Manual-v<version>.pdf.sha256
```

## 2. Release 正文（satld 结构）

正文按以下顺序，标题保持原样：

````markdown
**<一句话摘要>（<YYYY-MM-DD> 发布）**：<2–4 句，说明本版最重要的能力/修复、构建源和包矩阵。>

## ✨ 新增功能

- ...

## 🔧 修复与优化

- ...

## What's Changed

- <subject>（[<short-sha>](https://github.com/harmonyosnews/splayer-atom-dev/commit/<full-sha>)）
- ...

### 标签后构建修复

- ...（仅当二进制包含 tag 之后的提交时）

## New Contributors

- 本版本没有新的代码贡献者；发布内容由 @harmonyosnews 汇总。

## 📦 安装包

- **x86_64 multi**：[`<tar.gz>`](https://github.com/harmonyosnews/splayer-atom-dev/releases/download/v<version>/<tar.gz>) — <MiB> MiB；含 v1/v2/v3/v4/zen4（v1 为 ALSA-only）
- **aarch64 multi**：[`<tar.gz>`](.../...) — <MiB> MiB；arm64 原生构建
- **使用手册 PDF**：[`SPlayer-Atom-User-Manual-v<version>.pdf`](.../...) — <MiB> MiB；<页数> 页

三个 `.sha256` 校验资产也在 Release 中，内容与下方发布读数表一致。

## 🚀 一键安装

下载与目标机架构一致的包后，在 root 会话里解包并执行安装器（以 x86_64 包为例）：

```bash
sudo -i
mkdir -p /tmp/splayer-atom-install
tar xzf <tar.gz> -C /tmp/splayer-atom-install --strip-components=1
cd /tmp/splayer-atom-install
./install.sh --cpu auto --init auto
```

`install.sh` 会自动识别 systemd / OpenRC 与 CPU 变体；升级会先停止旧服务、备份程序文件，并保留安装根下的 `data/`。Diretta 需要 root；v1 为 ALSA-only。AudioSys 会检测 `/audiosys` 与 `/dpdk/diretta.sh` 并安装到 `/audiosys/splayer-atom-core`。

**Full Changelog**: [v<prev>...<build-commit>](https://github.com/harmonyosnews/splayer-atom-dev/compare/v<prev>...<build-commit>)

## 📋 发布读数

<details>
<summary>构建提交、资产 sha256 与部署读数（实测回读）</summary>

### 发布记录（<YYYY-MM-DD>，实测回读）

- 构建提交 `<build-commit>`（x86 v1/v2/v3/v4/zen4 + arm64；Diretta SDK 148；Node 24.22.2；better-sqlite3 13.0.3）
- 发布标签 `v<version>` 指向 `<tag-commit>`；二进制包含标签后 N 个修复（<short-shas>）

| 项            | 读数                                                               |
| ------------- | ------------------------------------------------------------------ |
| 包闸门        | `package-multiarch.sh` + `check-multiarch-package.sh` **2/2 PASS** |
| x86_64 glibc  | 所有变体最高 **GLIBC_2.30**（Debian 11.11 容器）                   |
| aarch64 glibc | 最高 **GLIBC_2.38**（ARM 构建机原生构建）                          |
| 使用手册      | <页数> 页；<字节数> B                                              |
| Release       | `v<version>`（id `<release-id>`）                                  |
| 资产回读      | 6 个资产 uploaded；手册公开下载 HTTP 200                           |

| 目标机 | 变体 | 部署读数                                                 |
| ------ | ---- | -------------------------------------------------------- |
| host A | v2   | <version> / <commit>；API/Web 200；恢复原停止状态        |
| host B | v4   | <version> / <commit>；仅部署；恢复原停止状态             |
| host C | v4   | <version> / <commit>；API/Web 200；保持原运行状态        |
| host D | v4   | <version> / <commit>；仅部署；默认 14558；恢复原停止状态 |

| 资产                                      |  字节数 | sha256  |
| ----------------------------------------- | ------: | ------- |
| `...-linux-x86_64-multi.tar.gz`           | <bytes> | `<sha>` |
| `...-linux-aarch64-multi.tar.gz`          | <bytes> | `<sha>` |
| `SPlayer-Atom-User-Manual-v<version>.pdf` | <bytes> | `<sha>` |

三个 `.sha256` 资产分别 <x> B、<y> B、<z> B，校验内容与上表一致。

</details>
````

`What's Changed` 用真实提交生成：

```bash
git log --reverse --format='%H|%s' v<prev>..<build-commit>
```

每个提交：

```text
* <subject>（[<sha 前 9 位>](https://github.com/harmonyosnews/splayer-atom-dev/commit/<full-sha>)）
```

`v<prev>` 用 `git tag --sort=-creatordate | head` / `git ls-remote --tags atomdev` 结合上一 GitHub Release 确定，不要沿用历史基线或猜测版本号；`v<prev>` 不存在时先用 `git tag` 核对。

## 3. 创建或更新 Release

用 Python 读取 token 并发请求；**不要**把 token 放进 `curl -H` 的命令行参数，也不要用 `ps` 查看它。

```python
import json, urllib.request
from pathlib import Path

REPO = "harmonyosnews/splayer-atom-dev"
API = "https://api.github.com"
tok = Path.home().joinpath(".dsh-secrets/gh-token").read_text().strip()

def api(method, path, payload=None):
    data = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
    req = urllib.request.Request(
        API + path, data=data, method=method,
        headers={
            "Authorization": "token " + tok,
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "splayer-atom-release",
        },
    )
    return json.load(urllib.request.urlopen(req, timeout=120))
```

流程：

1. `GET /repos/<repo>/releases/tags/v<version>`
2. 404 → `POST /repos/<repo>/releases`：

```json
{
  "tag_name": "v<version>",
  "target_commitish": "<build-commit>",
  "name": "SPlayer Atom Core <version> (<commit8>)",
  "body": "<正文>",
  "draft": false,
  "prerelease": false,
  "make_latest": "true"
}
```

3. 已存在 → `PATCH /repos/<repo>/releases/<id>`，更新 `name` / `body`。
4. 记下 `id` 与 `upload_url`。

## 4. 上传资产

资产清单（6 个）：

```text
splayer-atom-core-<version>-<commit8>-<date>-linux-x86_64-multi.tar.gz
splayer-atom-core-<version>-<commit8>-<date>-linux-x86_64-multi.tar.gz.sha256
splayer-atom-core-<version>-<commit8>-<date>-linux-aarch64-multi.tar.gz
splayer-atom-core-<version>-<commit8>-<date>-linux-aarch64-multi.tar.gz.sha256
SPlayer-Atom-User-Manual-v<version>.pdf
SPlayer-Atom-User-Manual-v<version>.pdf.sha256
```

上传端点：

```text
POST https://uploads.github.com/repos/harmonyosnews/splayer-atom-dev/releases/<id>/assets?name=<asset-name>
```

用 Python 上传，token 只出现在请求头里，不出现在命令行：

```python
from pathlib import Path
import json, urllib.request

def upload(release_id, asset_path, asset_name, content_type):
    tok = Path.home().joinpath(".dsh-secrets/gh-token").read_text().strip()
    req = urllib.request.Request(
        f"https://uploads.github.com/repos/harmonyosnews/splayer-atom-dev/releases/{release_id}/assets?name={asset_name}",
        data=Path(asset_path).read_bytes(), method="POST",
        headers={
            "Authorization": "token " + tok,
            "Content-Type": content_type,
            "Accept": "application/vnd.github+json",
            "User-Agent": "splayer-atom-release",
        },
    )
    return json.load(urllib.request.urlopen(req, timeout=600))
```

- `Content-Type`：tar.gz 用 `application/gzip`，PDF 用 `application/pdf`，`.sha256` 用 `text/plain`
- 201 且返回 `state=uploaded` 为成功；422 通常是同名资产已存在
- 不要用 `curl -H "Authorization: token ..."`；token 会出现在 `ps`/shell 历史里
- 同名冲突先 `DELETE /repos/<repo>/releases/assets/<asset-id>` 再重传
- 中文文件名会被 GitHub 处理得不稳定；手册资产必须用 ASCII 名

上传后：

```text
GET /repos/<repo>/releases/<id>/assets
```

核对 6 个资产的 `name`、`size`、`state=uploaded`。公开下载 HEAD 应为 200。

## 5. Tag、仓库同步与执行记录

- 本地 tag 应打在冻结构建提交上并推送 `atomdev`：

```bash
git tag v<version> <build-commit>
git push atomdev refs/tags/v<version>
git ls-remote atomdev refs/tags/v<version>
```

- 手册/报告/`docs/audit/<date>-<version>-release-record.md` 可在 tag 之后作为独立文档提交推送 `dev`；不要为了包含文档提交而移动 tag 或重写构建提交。
- 上游 `bnqzzdf/splayer-atom` 与 fork 的权限、compare、PR 流程统一按 `splayer-atom-repo-sync` 执行：上游只有读权限时通过 PR 提交，不能把 PR 当作已合并；有写权限时才 fast-forward 推送上游。
- 不要把构建包提交进 git（100 MB 硬限制）；`releases/` 保持为空，手册源码/PDF 保留在 `docs/manual/`，`fonts/`、`.build-preview.pdf`、`__pycache__/` 不提交。若历史树曾含 `releases/<version>/`，移除需按 `splayer-atom-repo-sync` 与用户确认，不擅自 force-push。
- 发布完成后在 `docs/audit/` 台账记录：构建提交/tag、双包与手册大小/SHA256、部署目标与变体、真机矩阵、Release id、6 资产回读与公开下载结果；不要写入 token、密码、内部凭据或未脱敏日志。

## 6. 常见坑

- **Token 安全**：token 只从文件读取，放在 Python `urllib` 或 curl 配置文件里；不要出现在 `ps` 可见的命令行参数中。如果已经暴露，立即在 GitHub 撤销并重新生成。
- **Tag 与构建提交不一致**：tag 应指向构建提交；若历史原因已指向更早提交，正文必须写清两者，不能假装一致，也不要移动已发布 tag。
- **GitHub 大文件限制**：50 MB 只是推荐上限，100 MB 是硬限制；构建包走 Release，不要走 git。
- **手册页数/字节数**：发布读数里的数字必须从实际 PDF 取，不要沿用旧版本；PDF 资产名必须 ASCII。
- **Full Changelog**：用 `v<prev>...<build-commit>` 与上一已发布 Release 比较；如果 build commit 在 tag 之后，对比链接才能覆盖全部二进制提交。
- **资产顺序**：GitHub 按上传顺序展示；如需固定顺序，先删后按 `📦 安装包` 顺序重传。
- **发布后回读**：至少验证 Release 页面、手册下载、一个构建包下载、compare 链接、6 资产 `state=uploaded` 与远端 dev/tag SHA；文档提交在 tag 之后时区分构建提交与 `dev` HEAD。
