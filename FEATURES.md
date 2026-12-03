# readtxt 当前功能与工程状态总览

> **项目定位**：基于 **Native Shell (`longbridge/nsh`)**（Rust 核心引擎 + TSX 声明式界面 + Windows Win32/Direct2D/DirectWrite 原生后端）打造的极简、高颜值、双击秒开跨平台轻阅读与轻编辑软件。

---

## 1. 核心架构与已完成里程碑

| 阶段 | 状态 | 核心交付成果 |
| :--- | :---: | :--- |
| **Milestone 1：极速骨架与原生窗口** | ✅ 已完成 | Win32 无边框融合式 36px 顶栏横向多 Tab、单实例 `Named Pipe` 毫秒级唤醒、明暗两套高质感主题底座 |
| **Milestone 2：轻读写引擎与编码适配** | ✅ 已完成 | `UTF-8 / BOM / UTF-16 / GB18030` 零乱码自动嗅探、CRLF/LF 保留、NSH `Editor` 集成、右上角悬浮查找/替换、修改状态与关闭确认弹窗 |
| **Milestone 3：JSON / XML / Markdown 专精** | ✅ 已完成 | JSON/JSONC/XML 纯文本 Pretty & Minify 快捷键切换与行内语法诊断；Markdown 默认排版阅读态 + `Ctrl+E` 原地无缝切源码编辑态 |
| **Milestone 4：大文件流式引擎与系统集成** | ✅ 已完成 | `.log > 10MB` / 其他 `> 30MB`（及超长行）`mmap` 稀疏索引流式只读查看与后台检索、全局命令面板、外部修改无感热刷新、HKCU 右键菜单集成 |
| **体验打磨与安装分发闭环** | ✅ 已完成 | 默认日间模式、Markdown 编辑态默认自动换行、中英文字体独立选择与字重调节（`Ctrl+,`）、Markdown 块级 `<List>` 虚拟化、类 Notepad++ 未保存热退出（Hot Exit）、`Ctrl+滚轮` 缩放与大文件保护、底栏实时 KB 大小与快捷胶囊、WiX MSI / NSIS 安装包自动化脚本 |

---

## 2. 当前完整功能清单

### 2.1 极速启动、单实例多 Tab 与类 Notepad++ 热退出
- **双击秒开与单实例唤醒**：基于原生 Win32 + Direct2D/DirectWrite（无 WebView2 包袱），二次双击系统关联文件通过本地 IPC（`< 15ms`）直接在已有主窗口新建或聚焦对应横向 Tab。
- **无边框融合式顶栏（TitleBar + Tabs）**：固定舒适宽度的横向 Tab，支持左右拖拽排序、鼠标中键关闭、新建临时空白草稿页（`Ctrl + N`），以及未保存实心圆点 `•` 与关闭按钮 `×` 智能互切。
- **会话持久化与未保存热退出（Hot Exit）**：
  - **关软件窗口直接秒退不丢稿**：点击右上角窗口 `×`（或 `Alt + F4`）时，零弹窗阻断，通过 Rust `SessionStore`（`%LOCALAPPDATA%\readtxt\session\`）采用 `.tmp + rename` 原子写入保存完整 Tab 列表、激活项、光标位置及所有未按 `Ctrl + S` 的修改备份，**绝不污染磁盘原文件**；下次打开软件时原样恢复（含未保存圆点 `•`）。
  - **运行期防抖快照**：编辑与 Tab 变动后台 `800ms` 防抖自动落盘，防止进程意外终止丢失草稿。
  - **关单 Tab 安全确认**：主动关闭单个未保存 Tab（`Ctrl + W` 或点 Tab 关闭钮）时，弹出轻量确认框（支持键盘 `S/Enter` 保存、`N` 不保存秒关、`Esc` 取消）。

### 2.2 多格式智能阅读与轻量编辑
- **JSON / JSONC / XML 纯文本结构化处理**：
  - `Ctrl + Shift + F` 美化缩进展开（Pretty Print）、`Ctrl + Shift + M` 单行紧凑压缩（Minify）、`Alt + F`（或点击底栏 `Alt+F 美化 / 紧凑` 快捷按钮）一键翻转，并在底栏给出即时模式切换轻提示；
  - 支持因单行超长进入流式保护模式的紧凑 JSON/XML（≤15MB）一键通过 `Alt + F` 展开美化并无缝切回可编辑视图；
  - 支持在 `Untitled` 空白页直接粘贴 JSON/XML 片段自动识别语法高亮并格式化；
  - 格式化触发文件 `dirty` 状态并支持 `Ctrl + Z` 撤销；遇到语法错误不弹窗，直接在对应代码行内高亮诊断并在底栏支持一键跳至报错行。
- **Markdown (`.md`) 双模态无缝切换与块级虚拟化**：
  - 打开 `.md` 默认进入排版阅读态（支持代码块一键复制、表格与引用美化），编辑器按需懒加载零后台冗余开销；
  - 按 `Ctrl + E`（或点底栏胶囊）原地瞬间切换为源码编辑态（**默认开启自动换行**，无需手动按 `Alt + Z`）；
  - Rust `MarkdownChunker` 安全切分顶层块（保护代码块与表格完整性）配合 NSH `<List>` 虚拟化渲染，多 MD Tab 瞬切不卡顿，拖拽窗口边缘缩放丝滑跟手。
- **大文件与超长行 `mmap` 流式只读引擎**：
  - `.log > 10MB`、其他文本 `> 30MB` 或包含超长单行的文件，自动无弹窗进入流式只读模式（底栏明确区分 `只读 · 大文件流模式` 与 `只读 · 超长行分段模式`）；
  - 基于 `memmap2` + 256 行稀疏偏移索引按视口切片，支持 `.log` 时间戳与 `ERROR / WARN / INFO` 等级着色、横向独立滚动与 `Alt + Z` 自动折行切换、百万行比例拖拽滚动条、行号跳转及后台正则/字面量流式检索。
- **零乱码字符编码与外部变更热刷新**：
  - 自动探测 `UTF-8`、`UTF-8 BOM`、`UTF-16 LE/BE`、`GB18030 (GBK)`、`Windows-1252`，支持底栏随时重选编码或切换 `CRLF / LF`。
  - 已打开的干净文件在外部被脚本或日志进程更新时，自动无感热刷新。

### 2.3 外观、中英文字体设置、缩放控制与系统安装包
- **克制的一浅一暗双主题**：首次启动默认使用清爽的**日间浅色主题（Light）**，支持底栏一键切换深色（Dark）或跟随系统。
- **外观与字体设置面板（`Ctrl + ,` 或底栏齿轮按钮）**：
  - 枚举本机 Windows 已安装字体，支持**独立指定西文/代码字体（Latin）与中文字体（CJK）**，底层自动按 DirectWrite 字体回退链合成；
  - 支持全局字重调节（`300 细体 / 400 常规 / 500 中等 / 600 半粗`）、字号步进（`10pt ~ 26pt`）、行高档位（`1.4 / 1.54 / 1.75`）、Markdown 阅读版心宽度（`860px / 1080px / 自适应流式`）、默认自动折行策略、热退出开关及系统右键菜单状态联动，附带实时排版预览。
- **丝滑缩放与底栏实时信息**：
  - 支持 `Ctrl + 鼠标滚轮` 与 `Ctrl + +/-/0` 同步缩放字号，底栏实时展示缩放百分比胶囊（点击一键重置回 `100%`）；大文件与流模式自动锁定字号缩放并给出温和提示，防止重排卡顿；
  - 底栏实时展示带千分位的精确文件 `KB` 体积（随编辑与换行符切换动态重算）。
- **Windows 系统深度集成与安装包自动化**：
  - Rust `WinShell` 免管理员权限注册 `HKCU` 右键菜单「`用 readtxt 打开`」、23 种文本/代码格式 `OpenWithProgids` 与 Windows `RegisteredApplications` 默认应用能力，并调用 `SHChangeNotify` 即刻刷新资源管理器；
  - `scripts/package-installer.ps1` 自动驱动 `nsh package`、随附 `vcruntime140.dll`，并默认通过 WiX Toolset 生成 `readtxt-setup.msi`（支持 `-Format nsis` / `-Format all` 生成 `readtxt-setup.exe`）。

---

## 3. 代码目录结构速览

```text
readtxt/
├── App.tsx                         # 应用根容器、全局快捷键、Ctrl+滚轮缩放、单实例 IPC 与生命周期
├── App.test.tsx                    # TSX 端到端交互自动化测试套件
├── nsh.json / theme.json           # NSH 应用窗口配置、23 种文件类型声明与 Light/Dark 双主题 Token
├── DESIGN.md                       # 初始产品规划与系统架构设计文档
├── FEATURES.md                     # 当前已落地功能与工程状态总览（本文档）
├── README.md                       # 项目简介、核心快捷键与快速上手指南
├── scripts/
│   └── package-installer.ps1       # Windows 发行包与 WiX MSI / NSIS 安装程序一键构建脚本
├── assets/                         # 应用图标与极简 SVG 矢量图标集
├── src/
│   ├── store/tabs.ts               # 核心文档 Tab 状态、外观偏好、缩放保护、热退出与搜索控制流
│   ├── components/
│   │   ├── TitleBar.tsx            # 36px 无边框融合式横向多 Tab 顶栏
│   │   ├── Workspace.tsx           # 主视口调度（Editor / MarkdownReader / LargeFileViewer）
│   │   ├── MarkdownReader.tsx      # 块级虚拟化 Markdown 阅读视图
│   │   ├── LargeFileViewer.tsx     # mmap 大文件虚拟滚动只读视图（支持横向滚动与折行切换）
│   │   ├── FindReplaceBar.tsx      # 右上角悬浮查找与替换卡片
│   │   ├── GotoLineModal.tsx       # 顶部轻量行号跳转框
│   │   ├── CommandPalette.tsx      # 全局模糊搜索命令面板
│   │   ├── SettingsModal.tsx       # 外观、中英文字体、字重、热退出与系统集成设置面板
│   │   └── StatusBar.tsx           # 24px 底部状态栏（行列、实时 KB 体积、格式翻转、缩放比、编码、设置）
│   └── ui/                         # 基于 nsh/base 封装的基础设计组件与动效常量
└── ext/readtxt-native/             # Rust 原生核心扩展模块 (nshm)
    └── src/
        ├── lib.rs                  # 原生模块导出注册入口
        ├── io.rs                   # 编码自动嗅探、CRLF/LF 读写、大小/超长行阈值检测与文件对话框
        ├── large.rs                # memmap2 稀疏行索引、视口切片、日志着色与流式正则检索
        ├── format.rs               # JSON / JSONC / XML 高速 Pretty & Minify 与行列诊断
        ├── markdown.rs             # Markdown 顶层安全结构分块器
        ├── session.rs              # 崩溃安全的原子会话清单与未保存缓冲区独立备份存储
        ├── fonts.rs                # Windows 本机已安装字体族枚举
        ├── ipc.rs                  # Windows Named Pipe 单实例通信
        ├── files.rs                # CLI 参数与 file:// 拖拽路径规范化
        └── win_shell.rs            # Windows HKCU 右键菜单、23 种格式关联与 SHChangeNotify 刷新
```

---

## 4. 常用开发与构建命令

```powershell
# 类型静态检查
nsh check

# 运行 Rust 单元测试 + TSX 端到端测试
nsh test

# 本地开发运行（支持 TSX 热更新）
nsh run --target windows

# 构建 Windows 绿色便携包（产出至 .nsh/dist/readtxt/readtxt.exe）
nsh package --target windows

# 一键构建完整 Windows 安装程序（产出至 .nsh/dist/readtxt-setup.exe）
pwsh -File scripts/package-installer.ps1
```
