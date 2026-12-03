import { colorScheme, Text, View } from "nsh";
import { Command, type CommandItem, Dialog } from "nsh/base";
import {
  activeTab,
  adjustFontSize,
  changeTabEncoding,
  closeCommandPalette,
  commandPaletteOpen,
  formatActiveDocument,
  isActiveTabZoomDisabled,
  newUntitledTab,
  openFilesViaDialog,
  openFindBar,
  openGotoLine,
  openSettings,
  registerWindowsShell,
  requestCloseTab,
  saveTab,
  shellRegistered,
  softWrap,
  SUPPORTED_ENCODINGS,
  toggleColorScheme,
  toggleMarkdownViewMode,
  toggleSoftWrap,
  toggleTabLineEnding,
  unregisterWindowsShell,
} from "../store/tabs";
import { Icon } from "../ui";
import { createPopupMotion } from "../ui/motion";

/** Hidden global fuzzy command palette triggered by `Ctrl+Shift+P` or `F1`. */
export function CommandPalette() {
  const popupMotion = createPopupMotion(commandPaletteOpen);
  const items = (): CommandItem[] => {
    const tab = activeTab();
    const isJsonOrXml = Boolean(tab && !tab.readOnlyStream && (tab.kind === "json" || tab.kind === "xml"));
    const isMarkdown = Boolean(tab && !tab.readOnlyStream && tab.kind === "markdown");
    const isDark = colorScheme() === "dark";

    const base: CommandItem[] = [
      {
        id: "app.settings",
        label: "打开外观与字体设置",
        keywords: ["settings", "appearance", "font", "weight", "设置", "字体", "字重", "外观"],
        group: "外观与视图",
        shortcut: "mod+,",
      },
      {
        id: "theme.toggle",
        label: isDark ? "切换为浅色主题 (Light)" : "切换为深色主题 (Dark)",
        keywords: ["theme", "dark", "light", "外观", "主题"],
        group: "外观与视图",
      },
      {
        id: "view.softWrap",
        label: softWrap() ? "关闭自动折行" : "开启自动折行 (Word Wrap)",
        keywords: ["wrap", "word wrap", "自动换行", "折行"],
        group: "外观与视图",
        shortcut: "alt+z",
        checked: softWrap(),
      },
      {
        id: "view.zoomIn",
        label: "放大编辑器字号",
        keywords: ["font", "zoom in", "放大"],
        group: "外观与视图",
        shortcut: "mod+plus",
        disabled: isActiveTabZoomDisabled(),
      },
      {
        id: "view.zoomOut",
        label: "缩小编辑器字号",
        keywords: ["font", "zoom out", "缩小"],
        group: "外观与视图",
        shortcut: "mod+minus",
        disabled: isActiveTabZoomDisabled(),
      },
      {
        id: "view.zoomReset",
        label: "重置编辑器字号 (13pt)",
        keywords: ["font", "reset", "重置字号"],
        group: "外观与视图",
        shortcut: "mod+0",
        disabled: isActiveTabZoomDisabled(),
      },
      {
        id: "file.new",
        label: "新建临时空白页",
        keywords: ["new", "untitled", "新建"],
        group: "文件与标签",
        shortcut: "mod+n",
      },
      {
        id: "file.open",
        label: "打开本地文件...",
        keywords: ["open", "file", "打开"],
        group: "文件与标签",
        shortcut: "mod+o",
      },
      {
        id: "file.save",
        label: "保存当前文件",
        keywords: ["save", "保存"],
        group: "文件与标签",
        shortcut: "mod+s",
        disabled: !tab || tab.readOnlyStream,
      },
      {
        id: "file.saveAs",
        label: "另存为...",
        keywords: ["save as", "另存为"],
        group: "文件与标签",
        shortcut: "mod+shift+s",
        disabled: !tab || tab.readOnlyStream,
      },
      {
        id: "file.close",
        label: "关闭当前标签页",
        keywords: ["close", "tab", "关闭"],
        group: "文件与标签",
        shortcut: "mod+w",
        disabled: !tab,
      },
      {
        id: "format.pretty",
        label: "格式化美化展开 (JSON / XML Pretty)",
        keywords: ["pretty", "format", "json", "xml", "美化"],
        group: "结构化与阅读",
        shortcut: "mod+shift+f",
        disabled: !isJsonOrXml,
      },
      {
        id: "format.minify",
        label: "紧凑单行压缩 (JSON / XML Minify)",
        keywords: ["minify", "compact", "json", "xml", "压缩"],
        group: "结构化与阅读",
        shortcut: "mod+shift+m",
        disabled: !isJsonOrXml,
      },
      {
        id: "format.toggle",
        label: "切换美化 / 紧凑模式",
        keywords: ["toggle", "format", "pretty", "compact", "翻转"],
        group: "结构化与阅读",
        shortcut: "alt+f",
        disabled: !isJsonOrXml,
      },
      {
        id: "md.toggleView",
        label: tab?.viewMode === "read" ? "Markdown 切换为源码编辑态" : "Markdown 切换为排版阅读态",
        keywords: ["markdown", "preview", "read", "edit", "阅读", "编辑"],
        group: "结构化与阅读",
        shortcut: "mod+e",
        disabled: !isMarkdown,
      },
      {
        id: "edit.find",
        label: "页内查找",
        keywords: ["find", "search", "查找"],
        group: "查找与导航",
        shortcut: "mod+f",
        disabled: !tab,
      },
      {
        id: "edit.replace",
        label: "查找并替换",
        keywords: ["replace", "替换"],
        group: "查找与导航",
        shortcut: "mod+h",
        disabled: !tab || tab.readOnlyStream,
      },
      {
        id: "edit.gotoLine",
        label: "跳转到指定行",
        keywords: ["goto", "line", "跳转"],
        group: "查找与导航",
        shortcut: "mod+g",
        disabled: !tab,
      },
      {
        id: "eol.toggle",
        label: tab?.lineEnding === "CRLF" ? "切换换行符为 LF (\\n)" : "切换换行符为 CRLF (\\r\\n)",
        keywords: ["eol", "crlf", "lf", "换行符"],
        group: "编码与换行",
        disabled: !tab || tab.readOnlyStream,
      },
      ...SUPPORTED_ENCODINGS.map((enc) => ({
        id: `encoding.${enc}`,
        label: `转换/重选编码为 ${enc}`,
        keywords: ["encoding", "charset", "utf8", "gbk", "gb18030", enc],
        group: "编码与换行",
        disabled: !tab,
        checked: tab?.encoding === enc,
      })),
      {
        id: "win.registerShell",
        label: "注册为 Windows 默认文本打开器与右键菜单",
        keywords: ["windows", "context menu", "associate", "registry", "右键菜单", "默认打开", "关联"],
        group: "系统集成 (Windows)",
        checked: Boolean(shellRegistered()),
      },
      {
        id: "win.unregisterShell",
        label: "移除 Windows 右键菜单与文件关联",
        keywords: ["windows", "unregister", "remove", "移除右键菜单"],
        group: "系统集成 (Windows)",
      },
    ];

    return base;
  };

  const execute = (id: string) => {
    closeCommandPalette();
    const tab = activeTab();

    if (id === "app.settings") openSettings();
    else if (id === "theme.toggle") toggleColorScheme();
    else if (id === "view.softWrap") toggleSoftWrap();
    else if (id === "view.zoomIn") adjustFontSize(1);
    else if (id === "view.zoomOut") adjustFontSize(-1);
    else if (id === "view.zoomReset") adjustFontSize(0);
    else if (id === "file.new") newUntitledTab();
    else if (id === "file.open") void openFilesViaDialog();
    else if (id === "file.save" && tab) void saveTab(tab.id);
    else if (id === "file.saveAs" && tab) void saveTab(tab.id, true);
    else if (id === "file.close" && tab) requestCloseTab(tab.id);
    else if (id === "format.pretty") void formatActiveDocument("pretty");
    else if (id === "format.minify") void formatActiveDocument("minify");
    else if (id === "format.toggle") void formatActiveDocument("toggle");
    else if (id === "md.toggleView") void toggleMarkdownViewMode();
    else if (id === "edit.find") void openFindBar(false);
    else if (id === "edit.replace") void openFindBar(true);
    else if (id === "edit.gotoLine") openGotoLine();
    else if (id === "eol.toggle" && tab) toggleTabLineEnding(tab.id);
    else if (id.startsWith("encoding.") && tab) {
      changeTabEncoding(tab.id, id.slice("encoding.".length));
    } else if (id === "win.registerShell") void registerWindowsShell();
    else if (id === "win.unregisterShell") void unregisterWindowsShell();
  };

  return (
    <Dialog
      open={commandPaletteOpen()}
      animation="none"
      accessibilityLabel="全局命令面板"
      closeOnEscape
      closeOnBackdropPress
      onCancel={() => closeCommandPalette()}
      onOpenChange={(e) => {
        if (!e.open) closeCommandPalette();
      }}
      backdropClass="bg-black/35"
      backdropStyle={popupMotion.backdropStyle}
      style={{ marginLeft: "auto", marginRight: "auto", marginTop: 56, ...popupMotion.style }}
      class="mx-auto mt-14 w-[520px] max-w-[92%] overflow-hidden rounded-lg border border-border bg-popover shadow-xl"
    >
      <Command
        items={items()}
        autoFocus
        placeholder="输入命令或关键字..."
        accessibilityLabel="命令列表"
        searchAccessibilityLabel="搜索命令"
        searchBarClass="flex-row items-center gap-2 border-b border-border px-3 py-2"
        searchClass="min-w-0 flex-1 text-sm text-popover-foreground placeholder:text-muted-foreground"
        searchPrefix={<Icon name="search" size={14} tone="muted-foreground" />}
        listClass="max-h-[340px] p-1.5"
        groupClass="px-2 pt-2 pb-1 text-[11px] font-medium text-chrome-muted"
        itemClass="group flex-row items-center justify-between rounded-sm px-2.5 py-1.5 focus:bg-accent hover:bg-tab-hover disabled:opacity-40"
        separatorClass="my-1 h-px bg-border"
        empty={
          <View class="items-center py-6">
            <Text class="text-xs text-chrome-muted">未找到匹配的命令</Text>
          </View>
        }
        renderItem={(entry) => (
          <View class="w-full flex-row items-center justify-between gap-3">
            <View class="flex-row items-center gap-2">
              <Text class="text-xs text-popover-foreground">
                {entry.checked ? `✓ ${entry.label}` : entry.label}
              </Text>
            </View>
            <If when={entry.shortcutLabel}>
              {(hint) => (
                <Text class="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10px] text-chrome-muted">
                  {hint()}
                </Text>
              )}
            </If>
          </View>
        )}
        onSelect={({ id }) => execute(id)}
        onCancel={() => closeCommandPalette()}
      />
    </Dialog>
  );
}
