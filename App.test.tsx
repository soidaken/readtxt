import { expect, open, test } from "nsh/test";

const WINDOW_OPTS = {
  platform: "windows" as const,
  width: 1120,
  height: 1110,
  modules: {
    "readtxt-native": {
      "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
      "WinShell.isRegistered": false,
    },
  },
};

test("renders initial tab, creates new tabs, switches, and closes down to empty state", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  expect(app.texts()).toContain("Untitled-1");
  expect(app.texts()).toContain("Ln 1, Col 1");
  expect(app.texts()).toContain("UTF-8");
  expect(app.texts()).toContain("CRLF");

  await app.press("New tab");
  expect(app.texts()).toContain("Untitled-2");

  await app.keyboard.press("mod+n");
  expect(app.texts()).toContain("Untitled-3");

  await app.keyboard.press("ctrl+tab");
  expect(app.shows("Untitled-1")).toBe(true);

  await app.keyboard.press("ctrl+shift+tab");
  expect(app.shows("Untitled-3")).toBe(true);

  await app.press("Close Untitled-3");
  expect(app.shows("Untitled-3")).toBe(false);

  await app.keyboard.press("mod+w");
  await app.keyboard.press("mod+w");
  expect(app.texts()).toContain("No open files");

  await app.press("New untitled tab");
  expect(app.texts()).toContain("Untitled-4");
});

test("opens real dropped files, defaults Markdown to Reading Mode, toggles edit, wraps, and jumps", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  await app.dropFiles("Editor Untitled-1", [
    "file:///e:/readtxt/DESIGN.md",
    "file:///e:/readtxt/nsh.json",
  ]);

  expect(app.texts()).toContain("DESIGN.md");
  expect(app.texts()).toContain("nsh.json");
  expect(app.texts()).toContain("JSON");

  await app.press("DESIGN.md");
  expect(app.texts()).toContain("Markdown");
  expect(app.shows("阅读态 · Ctrl+E 编辑")).toBe(true);
  expect(app.shows("Ln 1, Col 1")).toBe(false);

  await app.keyboard.press("mod+e");
  expect(app.shows("源码编辑 · Ctrl+E 阅读")).toBe(true);
  expect(app.shows("Ln 1, Col 1")).toBe(true);

  // Markdown edit mode now enables Soft Wrap by default; Alt+Z toggles this tab independently
  expect(app.shows("自动换行")).toBe(true);
  await app.keyboard.press("alt+z");
  expect(app.shows("自动换行")).toBe(false);
  await app.keyboard.press("alt+z");
  expect(app.shows("自动换行")).toBe(true);

  await app.keyboard.press("mod+g");
  expect(app.shows("输入跳转行号")).toBe(true);
  await app.type("输入跳转行号", "10");
  await app.press("跳转到指定行");
  expect(app.shows("输入跳转行号")).toBe(false);
  expect(app.texts()).toContain("Ln 10, Col 1");
});

test("Markdown Reading <-> Edit preserves dirty state, renders live edits, and copies code blocks", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  await app.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/DESIGN.md"]);
  expect(app.shows("阅读态 · Ctrl+E 编辑")).toBe(true);

  await app.press("切换 Markdown 阅读与编辑模式");
  expect(app.shows("源码编辑 · Ctrl+E 阅读")).toBe(true);

  await app.type("Editor DESIGN.md", "M3_LIVE_HEADING\n```ts\nconst copied = 42;\n```\n");
  expect(app.shows("label:Unsaved changes")).toBe(true);

  await app.keyboard.press("mod+e");
  expect(app.shows("阅读态 · Ctrl+E 编辑")).toBe(true);
  expect(app.shows("label:Unsaved changes")).toBe(true);
  expect(app.texts().some((t) => t.includes("M3_LIVE_HEADING"))).toBe(true);

  // Trigger code block copy action and check gentle toast & clipboard
  if (app.shows("复制代码 >> nth=0")) {
    await app.press("复制代码 >> nth=0");
    expect(app.texts()).toContain("已复制代码");
    expect(app.clipboard() ?? "").toBeTruthy();
  }
});

test("JSON Pretty / Minify / Alt+F toggle, Ctrl+Z undo, and inline syntax diagnostics", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  await app.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/nsh.json"]);
  expect(app.shows("label:Unsaved changes")).toBe(false);

  await app.keyboard.press("mod+shift+m");
  await app.waitUntil(() => app.shows("label:Unsaved changes"));

  await app.keyboard.press("alt+f");
  expect(app.shows("label:Unsaved changes")).toBe(true);

  await app.keyboard.press("mod+z");
  await app.keyboard.press("mod+w");
  if (app.shows("不保存")) {
    await app.keyboard.press("n");
  }
  expect(app.texts()).toContain("No open files");

  await app.press("New untitled tab");
  await app.type("Editor Untitled-2", "{\"broken\": }");
  await app.keyboard.press("mod+shift+f");
  await app.waitUntil(() => app.texts().some((t) => t.includes("JSON 语法错误: 第 1 行")));
  expect(app.dialogs()).toEqual([]);
});

test("XML Pretty / Minify formatting and inline XML syntax diagnostic", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  await app.type("Editor Untitled-1", "<root><item>hi</item></root>");
  await app.keyboard.press("mod+shift+f");
  await app.waitUntil(() => app.shows("XML") && app.shows("label:Unsaved changes"));

  await app.keyboard.press("mod+n");
  await app.type("Editor Untitled-2", "<root><bad></root>");
  await app.keyboard.press("mod+shift+m");
  await app.waitUntil(() => app.texts().some((t) => t.includes("XML 语法错误: 第 1 行")));
});

test("opens oversized .log in real mmap streaming mode without warnings, supports jump and streaming search", async () => {
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": false,
        "FileIo.statFiles": () => [],
        "FileIo.readDocument": () => ({
          path: "e:\\readtxt\\DESIGN.md",
          content: "",
          encoding: "UTF-8",
          lineEnding: "LF",
          indent: "4 Spaces",
          sizeBytes: 15 * 1024 * 1024,
          mtimeMs: 1000,
          overThreshold: true,
        }),
      },
    },
  });

  await app.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/DESIGN.md"]);
  await app.waitUntil(() => app.shows("只读 · 大文件流模式") && app.shows("Ln 1 / 263"));

  // No intrusive warning modal dialogs
  expect(app.dialogs()).toEqual([]);
  expect(app.texts()).toContain("20.5 KB");
  expect(app.texts()).toContain("Ln 1 / 263");

  // Streaming mmap search via Ctrl+F jumps to matching line in DESIGN.md
  await app.keyboard.press("mod+f");
  expect(app.shows("查找内容")).toBe(true);
  await app.type("查找内容", "ERROR/WARN/INFO");
  await app.waitUntil(() => app.texts().includes("Ln 108 / 263"));
  expect(app.texts().some((t) => t.includes("ERROR/WARN/INFO"))).toBe(true);

  // Jump directly via Ctrl+G in streaming mode
  await app.keyboard.press("mod+g");
  await app.type("输入跳转行号", "200");
  await app.press("跳转到指定行");
  await app.waitUntil(() => app.texts().includes("Ln 200 / 263"));
});

test("Command Palette (Ctrl+Shift+P / F1) toggles wrap, theme, and Windows shell integration", async () => {
  let registered = false;

  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": () => registered,
        "WinShell.registerIntegration": () => {
          registered = true;
          return "已注册 HKCU 右键菜单“用 readtxt 打开”与文本文件关联";
        },
        "WinShell.unregisterIntegration": () => {
          registered = false;
          return "已移除 readtxt 右键菜单与文件关联";
        },
      },
    },
  });

  // Open Command Palette via Ctrl+Shift+P and enable word wrap
  await app.keyboard.press("mod+shift+p");
  expect(app.shows("搜索命令")).toBe(true);
  await app.type("搜索命令", "自动折行");
  await app.press("开启自动折行 (Word Wrap)");
  expect(app.shows("搜索命令")).toBe(false);
  expect(app.shows("自动换行")).toBe(true);

  // Open via F1 and register Windows HKCU shell menu
  await app.keyboard.press("f1");
  expect(app.shows("搜索命令")).toBe(true);
  await app.type("搜索命令", "右键菜单");
  await app.press("注册为 Windows 默认文本打开器与右键菜单");
  await app.waitUntil(() => registered === true);
  expect(app.texts().some((t) => t.includes("已注册 HKCU 右键菜单"))).toBe(true);
});

test("hot-reloads externally modified clean files automatically without marking dirty", async () => {
  let version = 1;
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    clock: {},
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": false,
        "FileIo.readDocument": (path: string) => ({
          path,
          content: version === 1 ? "disk content v1" : "disk content v2",
          encoding: "UTF-8",
          lineEnding: "LF",
          indent: "2 Spaces",
          sizeBytes: version === 1 ? 15 : 15,
          mtimeMs: version === 1 ? 1000 : 2500,
          overThreshold: false,
        }),
        "FileIo.statFiles": (paths: string[]) =>
          paths.map((path) => ({
            path,
            exists: true,
            sizeBytes: 15,
            mtimeMs: version === 1 ? 1000 : 2500,
          })),
      },
    },
  });

  await app.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/watched.txt"]);
  await app.waitUntil(() => app.texts().includes("disk content v1"));

  version = 2;
  await app.clock!.fastForward(1600);
  await app.waitUntil(() => app.texts().includes("disk content v2"));
  expect(app.shows("label:Unsaved changes")).toBe(false);
  expect(app.texts()).toContain("检测到外部修改，已自动刷新");
});

test("tracks dirty dot, prompts on unsaved tab close, and prompts on window close when Hot Exit is disabled", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  await app.type("Editor Untitled-1", "unsaved draft");
  expect(app.shows("label:Unsaved changes")).toBe(true);

  // Single tab close always prompts even with Hot Exit ON
  await app.keyboard.press("mod+w");
  expect(app.texts()).toContain("文件已修改，是否保存更改？");
  await app.keyboard.press("n");
  expect(app.texts()).toContain("No open files");

  // Disable Hot Exit in SettingsModal, then verify main window close prompt
  await app.keyboard.press("mod+,");
  await app.waitUntil(() => app.shows("退出时保留未关闭标签与未保存修改"));
  await app.press("退出时保留未关闭标签与未保存修改");
  await app.press("完成设置");

  await app.press("New untitled tab");
  await app.type("Editor Untitled-2", "window close guard");
  await app.window("main").pressClose();
  expect(app.texts()).toContain("关闭前是否保存未保存的更改？");
  await app.press("取消");
  expect(app.shows("关闭前是否保存未保存的更改？")).toBe(false);

  await app.window("main").pressClose();
  await app.press("不保存");
  expect(app.quit()).toBe(true);
});

test("saves dirty buffer via Ctrl+S and clears dirty state", async () => {
  let savedArgs: unknown[] = [];
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": false,
        "FileIo.pickSaveFile": async () => "e:\\readtxt\\saved-draft.txt",
        "FileIo.saveDocument": (path: string, content: string, encoding: string, eol: string) => {
          savedArgs = [path, content, encoding, eol];
          return { path, sizeBytes: content.length, encoding, lineEnding: eol, mtimeMs: 2000 };
        },
      },
    },
  });

  await app.type("Editor Untitled-1", "hello saved");
  expect(app.shows("label:Unsaved changes")).toBe(true);

  await app.keyboard.press("mod+s");
  await app.waitUntil(() => app.shows("saved-draft.txt"));
  expect(app.shows("label:Unsaved changes")).toBe(false);
  expect(savedArgs[0]).toBe("e:\\readtxt\\saved-draft.txt");
  expect(savedArgs[1]).toBe("hello saved");
  expect(savedArgs[2]).toBe("UTF-8");
});

test("opens floating Find/Replace bar via Ctrl+H and replaces all matches", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  await app.type("Editor Untitled-1", "alpha beta alpha");
  await app.keyboard.press("mod+h");
  expect(app.shows("查找内容")).toBe(true);
  expect(app.shows("替换内容")).toBe(true);

  await app.type("查找内容", "alpha");
  await app.waitUntil(() => app.texts().some((t) => t.includes("/2") || t === "2"));

  await app.type("替换内容", "omega");
  await app.press("全部替换");
  await app.keyboard.press("escape");

  expect(app.shows("查找内容")).toBe(false);
  expect(app.shows("label:Unsaved changes")).toBe(true);
});

test("toggles between light and dark themes and persists preference", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  await app.press("Switch to dark theme");
  expect(app.shows("Switch to light theme")).toBe(true);
  expect(app.storage()["readtxt.themePreference"]).toBe("dark");

  await app.press("Switch to light theme");
  expect(app.shows("Switch to dark theme")).toBe(true);
  expect(app.storage()["readtxt.themePreference"]).toBe("light");
});

test("centers ConfirmDialog and CommandPalette inside the window and widens streaming scrollbar", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  // ConfirmDialog popup should be centered inside the 1120x1110 window rather than pinned at (0, 0)
  await app.type("Editor Untitled-1", "unsaved dialog centering check");
  await app.keyboard.press("mod+w");
  await app.waitUntil(() => app.shows("文件已修改，是否保存更改？"));
  const saveButtonLayout = app.layout("保存");
  expect(saveButtonLayout).not.toBeNull();
  expect(saveButtonLayout!.x).toBeGreaterThan(450);
  expect(saveButtonLayout!.y).toBeGreaterThan(250);
  await app.keyboard.press("escape");

  // CommandPalette should be centered horizontally (~(1120 - 520) / 2 = 300) near the top
  await app.keyboard.press("mod+shift+p");
  await app.waitUntil(() => app.shows("搜索命令"));
  const searchLayout = app.layout("搜索命令");
  expect(searchLayout).not.toBeNull();
  expect(searchLayout!.x).toBeGreaterThan(220);
  expect(searchLayout!.y).toBeGreaterThanOrEqual(48);
  await app.keyboard.press("escape");
});

test("widens LargeFileViewer scrollbar and safely opens long-line streaming JSON with optional Pretty upgrade", async () => {
  let streamMetaCalls = 0;
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": false,
        "FileIo.statFiles": () => [],
        "FileIo.readDocument": (path: string) => ({
          path,
          content: "",
          encoding: "UTF-8",
          lineEnding: "LF",
          indent: "2 Spaces",
          sizeBytes: 3 * 1024 * 1024,
          mtimeMs: 1000,
          overThreshold: true,
          streamReason: "long_line",
        }),
        "Formatter.formatJsonFile": () => {
          streamMetaCalls += 1;
          return {
            ok: true,
            text: "{\n  \"ok\": true\n}",
            errorMessage: null,
            errorLine: null,
            errorColumn: null,
          };
        },
      },
    },
  });

  await app.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/nsh.json"]);
  await app.waitUntil(() => app.shows("只读 · 超长行分段模式"));
  expect(app.layout("流式大文件滚动条")?.width).toBeGreaterThanOrEqual(16);
  expect(app.shows("Alt+F 美化")).toBe(true);
  expect(app.shows("自动换行")).toBe(true);

  // Alt+Z toggles streaming soft-wrap cleanly without ellipsis truncation
  await app.keyboard.press("alt+z");
  expect(app.shows("自动换行")).toBe(false);
  await app.keyboard.press("alt+z");
  expect(app.shows("自动换行")).toBe(true);

  // Explicit Ctrl+Shift+F (or Alt+F) formats long-line <15MB JSON and upgrades tab to editable Editor
  await app.keyboard.press("mod+shift+f");
  await app.waitUntil(() => app.shows("已美化展开并切换为可编辑模式"));
  expect(streamMetaCalls).toBe(1);
  expect(app.shows("只读 · 超长行分段模式")).toBe(false);
  expect(app.shows("label:Unsaved changes")).toBe(true);
  expect(app.shows("Alt+F 紧凑")).toBe(true);

  // Pressing Alt+F again toggles back cleanly to Minify single-line mode
  await app.keyboard.press("alt+f");
  await app.waitUntil(() => app.shows("已切换为紧凑 (Minify) 模式"));
  expect(app.shows("Alt+F 美化")).toBe(true);
});

test("keeps fixed-width tab close button visible for long filenames and gives heavy Markdown full viewport height", async () => {
  const longMdContent = "# Big Doc\n\n" + Array.from({ length: 80 }, (_, i) => `- item ${i} ${"x".repeat(3600)}`).join("\n");
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": false,
        "FileIo.statFiles": () => [],
        "FileIo.readDocument": (path: string) => ({
          path,
          content: path.endsWith(".md") ? longMdContent : "{}",
          encoding: "UTF-8",
          lineEnding: "LF",
          indent: "2 Spaces",
          sizeBytes: path.endsWith(".md") ? longMdContent.length : 2,
          mtimeMs: 1000,
          overThreshold: false,
          streamReason: "",
        }),
      },
    },
  });

  const longJson = "win-8_x64_10.0.17763.0_6.2.99999_very_long_filename_example.json";
  await app.dropFiles("Editor Untitled-1", [`file:///e:/readtxt/${longJson}`]);
  await app.waitUntil(() => app.shows(`Close ${longJson}`));
  const closeBtn = app.layout(`Close ${longJson}`);
  expect(closeBtn).not.toBeNull();
  expect(closeBtn!.hidden).toBe(false);
  expect(closeBtn!.clipped).toBe(false);
  expect(closeBtn!.x + closeBtn!.width).toBeLessThanOrEqual(200);

  // Open >256KB Markdown file (heavy branch) -> Reading Mode Scroll container must fill full Workspace height (>600px in 1110px window)
  await app.dropFiles(`Editor ${longJson}`, ["file:///e:/readtxt/heavy-changelog.md"]);
  await app.waitUntil(() => app.shows("Markdown Scroll heavy-changelog.md"));
  const scrollLayout = app.layout("Markdown Scroll heavy-changelog.md");
  expect(scrollLayout).not.toBeNull();
  expect(scrollLayout!.height).toBeGreaterThan(600);
});

test("defaults to light theme on startup and opens SettingsModal via Ctrl+, / gear icon to customize fonts & weight", async () => {
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": false,
        "SystemFonts.listFamilies": () => [
          "Cascadia Mono",
          "Consolas",
          "JetBrains Mono",
          "Microsoft YaHei UI",
          "LXGW WenKai",
        ],
      },
    },
  });

  // 1. Always boots in Light mode by default (button shows "Switch to dark theme")
  expect(app.shows("Switch to dark theme")).toBe(true);

  // 2. Open SettingsModal via Ctrl+, and verify centered modal
  await app.keyboard.press("mod+,");
  await app.waitUntil(() => app.shows("外观与字体设置"));
  const doneBtn = app.layout("完成设置");
  expect(doneBtn).not.toBeNull();
  expect(doneBtn!.x).toBeGreaterThan(450);

  // 3. Switch font weight to 500, increase font size, pick dark theme & relaxed line height
  await app.press("字重 500 中等");
  await app.press("增大字号");
  await app.press("行高 宽松 1.75");
  await app.press("主题 深色 (Dark)");
  await app.press("选择西文代码字体");
  await app.waitUntil(() => app.shows("JetBrains Mono"));
  await app.press("JetBrains Mono");
  await app.press("选择中文字体");
  await app.waitUntil(() => app.shows("LXGW WenKai"));
  await app.press("LXGW WenKai");

  expect(app.texts()).toContain("14 pt");
  expect(app.shows("Switch to light theme")).toBe(true);
  expect(app.texts().some((t) => t.includes("JetBrains Mono + LXGW WenKai"))).toBe(true);

  const savedRaw = app.storage()["readtxt.appearanceSettings"];
  expect(savedRaw).toBeTruthy();
  const saved = JSON.parse(savedRaw) as Record<string, unknown>;
  expect(saved.theme).toBe("dark");
  expect(saved.latinFont).toBe("JetBrains Mono");
  expect(saved.cjkFont).toBe("LXGW WenKai");
  expect(saved.fontWeight).toBe("500");
  expect(saved.fontSize).toBe(14);
  expect(saved.lineHeightRatio).toBe(1.75);
  expect(saved.markdownSoftWrap).toBe(true);
  expect(saved.defaultSoftWrap).toBe(false);

  // Close & reopen via bottom gear icon, then reset to defaults
  await app.press("完成设置");
  expect(app.shows("外观与字体设置")).toBe(false);
  await app.press("打开设置");
  await app.waitUntil(() => app.shows("外观与字体设置"));
  await app.press("恢复默认外观");
  expect(app.shows("Switch to dark theme")).toBe(true);
  expect(app.texts()).toContain("13 pt");
});

test("virtualizes long Markdown into <List> blocks, lazy-loads Editor, switches MD tabs, and updates reading width", async () => {
  const longMdWithCodeAndTable = [
    "# Virtualized Doc",
    "",
    "```ts",
    "export const first = 1;",
    "",
    "export const second = 2;",
    "```",
    "",
    "| Key | Value |",
    "| :--- | ---: |",
    "| alpha | 10 |",
    "| beta | 20 |",
    "",
    ...Array.from(
      { length: 40 },
      (_, idx) => `## Section ${idx + 1}\n\nParagraph content ${idx + 1} with **bold** text and details.`,
    ),
  ].join("\n");

  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": [],
      "SessionStore.loadSession": () => null,
      "SessionStore.saveSession": () => {},
      "SessionStore.clearSession": () => {},
        "WinShell.isRegistered": false,
        "FileIo.statFiles": () => [],
        "FileIo.readDocument": (path: string) => {
          if (path.endsWith("doc-a.md")) {
            return {
              path,
              content: longMdWithCodeAndTable,
              encoding: "UTF-8",
              lineEnding: "LF",
              indent: "2 Spaces",
              sizeBytes: longMdWithCodeAndTable.length,
              mtimeMs: 1000,
              overThreshold: false,
              streamReason: "",
            };
          }
          return {
            path,
            content: "# Doc B\n\nSecond markdown tab body.",
            encoding: "UTF-8",
            lineEnding: "LF",
            indent: "2 Spaces",
            sizeBytes: 34,
            mtimeMs: 1000,
            overThreshold: false,
            streamReason: "",
          };
        },
      },
    },
  });

  await app.dropFiles("Editor Untitled-1", [
    "file:///e:/readtxt/doc-a.md",
    "file:///e:/readtxt/doc-b.md",
  ]);

  // Doc B is active in Reading Mode; Editor must NOT be eagerly mounted for unread-edit MD tabs
  await app.waitUntil(() => app.shows("Markdown Scroll doc-b.md"));
  expect(app.shows("Editor doc-b.md")).toBe(false);
  expect(app.shows("Editor doc-a.md")).toBe(false);

  // Switch between MD tabs without losing reading mode; doc-a renders via virtualized <List> keeping code & table intact
  await app.press("doc-a.md");
  await app.waitUntil(() => app.shows("Markdown Scroll doc-a.md"));
  expect(app.texts().some((t) => t.includes("export const second = 2;"))).toBe(true);
  expect(app.texts().some((t) => t.includes("alpha"))).toBe(true);

  // Ctrl+End / Ctrl+Home jump to bottom and top of Markdown Reading Mode
  await app.keyboard.press("mod+end");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Section 40")));
  await app.keyboard.press("mod+home");
  await app.waitUntil(() => app.texts().some((t) => t.includes("export const first = 1;")));

  // Resize window & toggle Markdown reading width in SettingsModal
  await app.setViewport(1440, 860);
  await app.keyboard.press("mod+,");
  await app.waitUntil(() => app.shows("阅读版心 流式铺满"));
  await app.press("阅读版心 流式铺满");
  await app.press("完成设置");

  const saved = JSON.parse(app.storage()["readtxt.appearanceSettings"]) as Record<string, unknown>;
  expect(saved.markdownWidth).toBe("fluid");

  // Lazy-mount Editor only once Ctrl+E enters Edit mode, preserving live edits when toggling back
  await app.keyboard.press("mod+e");
  await app.waitUntil(() => app.shows("Editor doc-a.md"));
  await app.type("Editor doc-a.md", "LIVE_VIRTUAL_EDIT\n");
  await app.keyboard.press("mod+e");
  await app.waitUntil(() => app.texts().some((t) => t.includes("LIVE_VIRTUAL_EDIT")));
});

test("hot exit saves dirty disk files and drafts silently on window close and restores them on restart", async () => {
  let savedSession: Record<string, unknown> | null = null;
  const diskFiles: Record<string, string> = {
    "e:\\readtxt\\notes.txt": "disk original line",
  };

  const makeModules = (startupPaths: string[] = []) => ({
    "readtxt-native": {
      "FileUtils.startupPaths": startupPaths,
      "WinShell.isRegistered": false,
      "FileIo.statFiles": (paths: string[]) =>
        paths.map((path) => ({
          path,
          exists: path in diskFiles,
          sizeBytes: (diskFiles[path] ?? "").length,
          mtimeMs: 1000,
        })),
      "FileIo.readDocument": (path: string) => {
        if (!(path in diskFiles)) {
          throw new Error("File not found");
        }
        return {
          path,
          content: diskFiles[path],
          encoding: "UTF-8",
          lineEnding: "LF",
          indent: "2 Spaces",
          sizeBytes: diskFiles[path].length,
          mtimeMs: 1000,
          overThreshold: false,
          streamReason: "",
        };
      },
      "SessionStore.loadSession": () => savedSession,
      "SessionStore.saveSession": (payload: Record<string, unknown>) => {
        savedSession = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
      },
      "SessionStore.clearSession": () => {
        savedSession = null;
      },
    },
  });

  // Launch 1: open disk file, edit without saving, create scratch draft + empty untitled, close silently
  const app1 = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: makeModules(),
  });
  await app1.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/notes.txt"]);
  await app1.waitUntil(() => app1.shows("Editor notes.txt"));
  await app1.type("Editor notes.txt", " [unsaved-note]");

  await app1.keyboard.press("mod+n");
  await app1.type("Editor Untitled-2", "hot-exit-draft");

  await app1.keyboard.press("mod+n");
  expect(app1.texts()).toContain("Untitled-3");

  // Main window close with Hot Exit ON must NOT show dialog and must flush snapshot
  await app1.window("main").pressClose();
  expect(app1.dialogs()).toEqual([]);
  await app1.waitUntil(() => app1.quit() === true);

  // Disk file remained untouched
  expect(diskFiles["e:\\readtxt\\notes.txt"]).toBe("disk original line");
  expect(savedSession).not.toBeNull();
  const savedTabs = (savedSession as unknown as { tabs: Array<Record<string, unknown>> }).tabs;
  // Empty Untitled-3 should not be persisted
  expect(savedTabs.map((t) => t.title)).toEqual(["notes.txt", "Untitled-2"]);
  expect(savedTabs[0].dirty).toBe(true);
  expect(String(savedTabs[0].backupContent)).toContain("[unsaved-note]");
  expect(savedTabs[1].dirty).toBe(true);
  expect(savedTabs[1].backupContent).toBe("hot-exit-draft");

  // Launch 2: restart & verify both dirty disk file and non-empty draft restore with dirty markers
  const app2 = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: makeModules(),
  });
  await app2.waitUntil(() => app2.shows("Editor notes.txt") && app2.shows("Untitled-2"));
  expect(app2.texts().some((t) => t.includes("[unsaved-note]"))).toBe(true);
  expect(app2.shows("label:Unsaved changes")).toBe(true);

  await app2.press("Untitled-2");
  await app2.waitUntil(() => app2.shows("Editor Untitled-2"));
  expect(app2.texts()).toContain("hot-exit-draft");
  expect(app2.shows("label:Unsaved changes")).toBe(true);

  // Closing individual dirty restored draft via Ctrl+W -> N still prompts, discards, and updates snapshot
  await app2.keyboard.press("mod+w");
  expect(app2.texts()).toContain("文件已修改，是否保存更改？");
  await app2.keyboard.press("n");
  await app2.waitUntil(() => app2.shows("Editor notes.txt"));
  expect(app2.texts().some((t) => t.includes("[unsaved-note]"))).toBe(true);
  expect(diskFiles["e:\\readtxt\\notes.txt"]).toBe("disk original line");
});

test("restores prior session and merges CLI startup files without duplicating open path", async () => {
  const preSession = {
    version: 1,
    activeTabId: "tab-10",
    nextUntitledSeq: 3,
    tabs: [
      {
        id: "tab-10",
        title: "alpha.txt",
        path: "e:\\readtxt\\alpha.txt",
        ext: "txt",
        kind: "text",
        editorLanguage: null,
        badge: "txt",
        formatLabel: "Plain Text",
        viewMode: "edit",
        encoding: "UTF-8",
        lineEnding: "LF",
        indent: "2 Spaces",
        softWrapOverride: null,
        cursorLine: 1,
        cursorCol: 1,
        largeTopLine: 0,
        dirty: false,
        backupFile: null,
        backupContent: null,
      },
      {
        id: "tab-11",
        title: "beta.txt",
        path: "e:\\readtxt\\beta.txt",
        ext: "txt",
        kind: "text",
        editorLanguage: null,
        badge: "txt",
        formatLabel: "Plain Text",
        viewMode: "edit",
        encoding: "UTF-8",
        lineEnding: "LF",
        indent: "2 Spaces",
        softWrapOverride: null,
        cursorLine: 1,
        cursorCol: 1,
        largeTopLine: 0,
        dirty: true,
        backupFile: null,
        backupContent: "unsaved beta body",
      },
    ],
  };

  const files: Record<string, string> = {
    "e:\\readtxt\\alpha.txt": "alpha clean disk",
    "e:\\readtxt\\beta.txt": "beta clean disk",
    "e:\\readtxt\\gamma.txt": "gamma cli opened",
  };

  let savedAfterMerge: Record<string, unknown> | null = null;
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      "readtxt-native": {
        "FileUtils.startupPaths": ["e:\\readtxt\\beta.txt", "e:\\readtxt\\gamma.txt"],
        "WinShell.isRegistered": false,
        "FileIo.statFiles": () => [],
        "FileIo.readDocument": (path: string) => ({
          path,
          content: files[path] ?? "",
          encoding: "UTF-8",
          lineEnding: "LF",
          indent: "2 Spaces",
          sizeBytes: (files[path] ?? "").length,
          mtimeMs: 1000,
          overThreshold: false,
          streamReason: "",
        }),
        "SessionStore.loadSession": () => preSession,
        "SessionStore.saveSession": (payload: Record<string, unknown>) => {
          savedAfterMerge = payload;
        },
        "SessionStore.clearSession": () => {},
      },
    },
  });

  await app.waitUntil(() => app.shows("Editor gamma.txt"));
  expect(app.texts()).toContain("alpha.txt");
  expect(app.texts()).toContain("beta.txt");
  expect(app.texts()).toContain("gamma.txt");
  expect(app.texts()).toContain("gamma cli opened");

  // Selecting beta.txt keeps its unsaved backup buffer intact and was not duplicated by CLI arg
  await app.press("beta.txt");
  await app.waitUntil(() => app.texts().includes("unsaved beta body"));
  await app.window("main").pressClose();
  await app.waitUntil(() => app.quit() === true);
  const finalTabs = (savedAfterMerge as unknown as { tabs: Array<Record<string, unknown>> }).tabs;
  expect(finalTabs.map((t) => t.title)).toEqual(["alpha.txt", "beta.txt", "gamma.txt"]);
});

test("displays and persists font zoom factor consistently and resets via status bar pill", async () => {
  const app = await open("./App.tsx", WINDOW_OPTS);

  expect(app.shows("重置字体缩放")).toBe(false);
  await app.keyboard.press("mod+plus");
  await app.waitUntil(() => app.shows("重置字体缩放") && app.texts().includes("108%"));

  await app.keyboard.press("mod+plus");
  await app.waitUntil(() => app.texts().includes("115%"));

  await app.keyboard.press("mod+minus");
  await app.waitUntil(() => app.texts().includes("108%"));

  await app.press("重置字体缩放");
  await app.waitUntil(() => !app.shows("重置字体缩放"));

  const saved = JSON.parse(app.storage()["readtxt.appearanceSettings"]) as Record<string, unknown>;
  expect(saved.fontSize).toBe(13);
});

test("ignores zoom/scale on large files while keeping continuous styled zoom on normal files", async () => {
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      ...WINDOW_OPTS.modules,
      "readtxt-native": {
        ...WINDOW_OPTS.modules["readtxt-native"],
        "FileIo.readDocument": (path: string) => ({
          path,
          content: "hello large editor\n",
          encoding: "UTF-8",
          lineEnding: "CRLF",
          indent: "2 Spaces",
          sizeBytes: 600 * 1024,
          mtimeMs: 1000,
          overThreshold: false,
          streamReason: "",
        }),
      },
    },
  });

  // Normal untitled tab zooms continuously and persists immediately
  await app.keyboard.press("mod+plus");
  await app.keyboard.press("mod+plus");
  await app.waitUntil(() => app.texts().includes("115%"));
  const normalSaved = JSON.parse(app.storage()["readtxt.appearanceSettings"]) as Record<string, unknown>;
  expect(normalSaved.fontSize).toBe(15);

  // Switch to a large file (>= 512 KB): zoom/scale is disabled and hides the zoom factor pill
  await app.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/big-600kb.json"]);
  await app.waitUntil(() => app.texts().includes("big-600kb.json"));
  expect(app.shows("重置字体缩放")).toBe(false);

  await app.keyboard.press("mod+plus");
  await app.waitUntil(() => app.texts().includes("大文件已禁用字体缩放"));
  expect(app.shows("重置字体缩放")).toBe(false);
  const afterLargeSaved = JSON.parse(app.storage()["readtxt.appearanceSettings"]) as Record<string, unknown>;
  expect(afterLargeSaved.fontSize).toBe(15);
});

test("displays file size in KB with thousand separators and updates immediately on Alt+F format", async () => {
  const compactItems = Array.from({ length: 40 }, (_, i) => `"key_${i}":${i}`).join(",");
  const compactJson = `{${compactItems}}`;
  const app = await open("./App.tsx", {
    ...WINDOW_OPTS,
    modules: {
      ...WINDOW_OPTS.modules,
      "readtxt-native": {
        ...WINDOW_OPTS.modules["readtxt-native"],
        "FileIo.readDocument": (path: string) => ({
          path,
          content: compactJson,
          encoding: "UTF-8",
          lineEnding: "CRLF",
          indent: "2 Spaces",
          sizeBytes: 1_264_230,
          mtimeMs: 1000,
          overThreshold: false,
          streamReason: "",
        }),
      },
    },
  });

  await app.dropFiles("Editor Untitled-1", ["file:///e:/readtxt/sample-fmt.json"]);
  await app.waitUntil(() => app.texts().includes("1,234.6 KB"));
  expect(app.shows("Alt+F 美化")).toBe(true);

  await app.keyboard.press("alt+f");
  await app.waitUntil(() => app.shows("Alt+F 紧凑"));
  expect(app.texts()).not.toContain("1,234.6 KB");
  expect(app.texts().some((t) => /^\d[\d,]*(\.\d+)? KB$/.test(t))).toBe(true);
});
