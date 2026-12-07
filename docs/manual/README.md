# SPlayer Atom 使用手册

> 最后更新：2026-12-07

本目录生成 `SPlayer-Atom-使用手册-v2026.12.4.pdf`：A4、33 页、19 张 Web Control / AudioSys 截图。

## 构建

依赖：

- Python 3.11+
- `reportlab`、`pypdf`
- `fonttools`、`cu2qu`、`otf2ttf`
- 系统已安装 Noto Sans CJK（默认读取 `~/.fonts/NotoSansCJK-{Regular,Bold}.ttc`）

首次构建先生成 ReportLab 可嵌入的 TrueType 字体：

```bash
python3 prepare_fonts.py
python3 build_manual.py
```

如字体位于其他目录：

```bash
ATOM_CJK_FONT_DIR=/path/to/fonts python3 prepare_fonts.py
```

`fonts/`、`.build-preview.pdf` 与 `__pycache__/` 是本地生成物，不提交到仓库。截图位于 `assets/`，沿用 1.3.x Web Control 的真实界面；2026.12.4 新增的曲目资料/评论面板见正文 3.5 节文字说明。示例曲库与设备名仅用于说明。
