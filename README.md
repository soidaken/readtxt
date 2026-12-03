# readtxt

> 一款基于 **Native Shell (`longbridge/nsh`)** 打造的**极简、高颜值、双击秒开**跨平台轻阅读与轻编辑工具（Windows 优先的现代版 Notepad++ 核心平替 + 优雅 Markdown 阅读器）。

---

## 核心特性一览

- **原生级双击秒开与单实例多 Tab**：基于 Windows 原生 `Win32 + Direct2D + DirectWrite` 渲染（无 WebView2 包袱），36px 无边框融合式顶栏横向多 Tab，二次打开文件通过本地 IPC 毫秒级唤醒新 Tab。
- **类 Notepad++ 热退出与会话持久化（Hot Exit）**：点击窗口右上角 `×` 零弹窗直接秒退，通过 Rust 原子快照（`%LOCALAPPDATA%\readtxt\session\`）保留所有未关闭标签页、光标位置与**未按 `Ctrl + S` 保存的编辑草稿**（绝不污染磁盘原文件），下次打开完整恢复；主动关闭单个未保存 Tab（`Ctrl + W`）依然安全提示确认。
- **JSON / JSONC / XML 纯文本结构化切换**：
  - `Ctrl + Shift + F` 美化缩进展开（Pretty）、`Ctrl + Shift + M` 紧凑单行压缩（Minify）、`Alt + F`（或底栏按钮）一键翻转；
  - 支持超长单行紧凑 JSON/XML（≤15MB）一键从流模式展开美化回编辑器；
  - 语法错误零弹窗打断，直接在行内标红诊断并支持底栏一键跳至报错行。
- **Markdown (`.md`) 双模态无缝切换与块级虚拟化**：
  - 默认进入排版阅读态（支持代码块一键复制、表格与引用美化）；按 `Ctrl + E` 原地瞬切源码编辑态（**默认开启自动换行**）；
  - Rust 顶层结构分块器 + NSH `<List>` 虚拟化渲染，多 MD 标签页瞬切零卡顿，拖拽窗口边缘缩放丝滑跟手。
- **大文件与超长行 `mmap` 流式只读引擎**：
  - `.log > 10MB`、其他文本 `> 30MB` 或含超长单行的文件自动进入流式只读模式；
  - 基于 `memmap2` 稀疏行索引切片，支持 `.log` 时间戳与 `ERROR/WARN/INFO` 等级着色、横向滚动与自动折行切换、大文件缩放保护、以及后台正则/字面量流式检索。
- **精致的外观与中英文字体独立设置（`Ctrl + ,`）**：
  - 默认清爽日间浅色模式（Light），内置精心调校的一浅一暗双主题；
  - 枚举本机已安装字体，支持**分别指定西文/代码字体与中文字体**、调节全局字重（`300 ~ 600`）、行高比例、阅读版心宽度，支持 `Ctrl + 鼠标滚轮` 与 `Ctrl + +/-/0` 缩放及底栏实时百分比重置、实时 KB 体积展示。
- **Windows 系统集成与安装器一键打包**：
  - 支持免管理员权限一键注册/移除 `HKCU` 资源管理器右键菜单「`用 readtxt 打开`」及 23 种常见文本/代码后缀关联（同步通知 Shell 刷新图标与默认应用列表）；
  - 内置 `scripts/package-installer.ps1` 一键生成带 VC++ 运行库的绿色便携包（`readtxt.zip`）与 WiX Windows 安装包（`readtxt-setup.msi`，可选 `-Format nsis` 生成 `readtxt-setup.exe`）。

详细设计架构见 [DESIGN.md](./DESIGN.md)，完整功能模块清单见 [FEATURES.md](./FEATURES.md)。

---

## 常用快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Ctrl + N` / `Ctrl + O` | 新建临时空白页 / 打开本地文件 |
| `Ctrl + S` / `Ctrl + Shift + S` | 保存 / 另存为 |
| `Ctrl + W` / `Ctrl + Tab` | 关闭当前 Tab / 循环切换 Tab |
| `Ctrl + E` | Markdown「排版阅读态」与「源码编辑态」原地互切 |
| `Ctrl + Shift + F` / `Ctrl + Shift + M` | JSON / XML 美化展开 (Pretty) / 紧凑压缩 (Minify) |
| `Alt + F` | JSON / XML 在美化与紧凑模式之间一键翻转 |
| `Alt + Z` | 切换当前文件自动折行（Word Wrap） |
| `Ctrl + F` / `Ctrl + H` / `Ctrl + G` | 右上角悬浮查找 / 查找替换 / 行号跳转 |
| `Ctrl + 滚轮` / `Ctrl + +` / `-` / `0` | 缩放字号（10pt ~ 26pt，底栏显示百分比，大文件自动锁定保护） |
| `Ctrl + ,` | 打开外观、中英文字体与行为设置面板 |
| `Ctrl + Shift + P` / `F1` | 打开全局模糊搜索命令面板 |

---

## 开发与打包命令

```powershell
# 静态类型检查
nsh check

# 运行全量测试（Rust 单元测试 + TSX 端到端测试）
nsh test

# 本地开发运行（支持 TSX 热重载）
nsh run --target windows

# 一键构建 Windows 独立发行包 + WiX MSI 安装包 (.nsh/dist/readtxt-setup.msi)
pwsh -File scripts/package-installer.ps1

# 如需同时生成 NSIS EXE 安装包
pwsh -File scripts/package-installer.ps1 -Format all
```

---

## Code Signing Policy

Free code signing is provided by [SignPath.io](https://signpath.io/), using a certificate by the [SignPath Foundation](https://signpath.org/) (pending project enrollment). Official signed releases are built and signed automatically via GitHub Actions from this repository.

## License

[MIT](./LICENSE)
