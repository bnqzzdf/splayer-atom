# SPlayer Atom 使用手册

> 最后更新：2026-12-15

本目录生成 `SPlayer-Atom-使用手册-v2026.12.15-6.pdf`：A4、33 页、19 张 Web Control / AudioSys 截图。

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

`fonts/`、`.build-preview.pdf` 与 `__pycache__/` 是本地生成物，不提交到仓库。截图位于 `assets/`，沿用 1.3.x / 2026.12.4 Web Control 的真实界面；2026.12.15-6 无界面变更，Diretta protocol rev2 兼容说明见正文 0.2 与 6.2 节。示例曲库与设备名仅用于说明。
