import { colorScheme, signal, Text, View } from "nsh";
import { Popover } from "nsh/base";
import {
  activeTab,
  adjustFontSize,
  changeTabEncoding,
  editorFontSize,
  formatActiveDocument,
  isActiveTabZoomDisabled,
  jumpToLine,
  openGotoLine,
  openSettings,
  setStatusNotice,
  softWrap,
  statusNotice,
  statusToast,
  SUPPORTED_ENCODINGS,
  toggleColorScheme,
  toggleMarkdownViewMode,
  toggleSoftWrap,
  toggleTabLineEnding,
} from "../store/tabs";
import { Badge, Button, ButtonText, IconButton } from "../ui";

function formatFileSizeKb(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe === 0) return "0 KB";
  const kb = safe / 1024;
  const decimals = kb < 10 ? 2 : 1;
  const fixed = Number(kb.toFixed(decimals));
  const [intPart, fracPart] = String(fixed).split(".");
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fracPart ? `${withCommas}.${fracPart} KB` : `${withCommas} KB`;
}

/** Minimal 24px bottom status bar showing cursor, diagnostics, stream badge, toast, encoding, and theme. */
export function StatusBar() {
  const tab = () => activeTab();
  const isDark = () => colorScheme() === "dark";
  const encodingMenuOpen = signal(false);

  return (
    <View class="h-6 w-full flex-row items-center justify-between border-t border-border bg-chrome px-3">
      <View class="flex-row items-center gap-3">
        <If when={tab()}>
          {(current) => (
            <View class="flex-row items-center gap-2.5">
              <If when={current().viewMode === "edit" || current().readOnlyStream}>
                <Button
                  variant="ghost"
                  size="xs"
                  accessibilityLabel="打开行跳转"
                  onPress={() => openGotoLine()}
                  class="px-1"
                >
                  <Text class="font-mono text-[11px] tabular-nums text-chrome-muted">
                    {current().readOnlyStream
                      ? `Ln ${current().cursorLine} / ${current().totalLines}`
                      : `Ln ${current().cursorLine}, Col ${current().cursorCol}`}
                  </Text>
                </Button>
              </If>
              <Text class="font-mono text-[11px] tabular-nums text-chrome-muted">
                {formatFileSizeKb(current().sizeBytes)}
              </Text>
              <If when={current().readOnlyStream}>
                <Badge
                  label={
                    current().streamReason === "long_line"
                      ? "只读 · 超长行分段模式"
                      : "只读 · 大文件流模式"
                  }
                  variant="accent"
                />
              </If>
              <If when={current().diagnosticMessage}>
                {(errMsg) => (
                  <Button
                    variant="ghost"
                    size="xs"
                    accessibilityLabel="定位语法错误行"
                    onPress={() => {
                      const line = current().diagnosticLine;
                      if (line) jumpToLine(line);
                    }}
                    class="px-1"
                  >
                    <Text class="text-[11px] text-destructive">{errMsg()}</Text>
                  </Button>
                )}
              </If>
            </View>
          )}
        </If>
        <If when={!tab()}>
          <Text class="text-[11px] text-chrome-muted">Ready</Text>
        </If>
        <If when={statusToast()}>
          {(msg) => <Text class="text-[11px] text-primary">{msg()}</Text>}
        </If>
        <If when={statusNotice()}>
          {(notice) => (
            <Button
              variant="ghost"
              size="xs"
              accessibilityLabel="清除状态提示"
              onPress={() => setStatusNotice(null)}
            >
              <Text class="text-[11px] text-destructive">{notice()}</Text>
            </Button>
          )}
        </If>
      </View>

      <View class="flex-row items-center gap-2">
        <If when={tab()}>
          {(current) => (
            <View class="flex-row items-center gap-2">
              <If when={current().kind === "markdown" && !current().readOnlyStream}>
                <Button
                  variant={current().viewMode === "read" ? "primary" : "outline"}
                  size="xs"
                  accessibilityLabel="切换 Markdown 阅读与编辑模式"
                  onPress={() => {
                    void toggleMarkdownViewMode(current().id);
                  }}
                >
                  <ButtonText>
                    {current().viewMode === "read" ? "阅读态 · Ctrl+E 编辑" : "源码编辑 · Ctrl+E 阅读"}
                  </ButtonText>
                </Button>
              </If>
              <If
                when={
                  (current().kind === "json" || current().kind === "xml") &&
                  (!current().readOnlyStream ||
                    (current().streamReason === "long_line" && current().sizeBytes <= 15 * 1024 * 1024))
                }
              >
                <Button
                  variant="outline"
                  size="xs"
                  accessibilityLabel="切换美化与紧凑模式"
                  onPress={() => {
                    void formatActiveDocument("toggle");
                  }}
                >
                  <ButtonText>
                    {current().readOnlyStream || !current().content.includes("\n")
                      ? "Alt+F 美化"
                      : "Alt+F 紧凑"}
                  </ButtonText>
                </Button>
              </If>
              <If when={softWrap() && (current().viewMode === "edit" || current().readOnlyStream)}>
                <Button
                  variant="ghost"
                  size="xs"
                  accessibilityLabel="关闭自动折行"
                  onPress={() => toggleSoftWrap()}
                >
                  <Text class="text-[11px] text-primary">自动换行</Text>
                </Button>
              </If>
              <If when={!isActiveTabZoomDisabled() && editorFontSize() !== 13}>
                <Button
                  variant="ghost"
                  size="xs"
                  accessibilityLabel="重置字体缩放"
                  onPress={() => adjustFontSize(0)}
                >
                  <Text class="font-mono text-[11px] tabular-nums text-primary">
                    {Math.round((editorFontSize() / 13) * 100)}%
                  </Text>
                </Button>
              </If>
              <Text class="text-[11px] text-chrome-muted">{current().indent}</Text>
              <Popover
                open={encodingMenuOpen()}
                onOpenChange={(e) => encodingMenuOpen.set(e.open)}
                placement="top"
                align="end"
                popupClass="w-36 rounded-md border border-border bg-popover p-1 shadow-lg"
                trigger={
                  <Button
                    variant="ghost"
                    size="xs"
                    accessibilityLabel={`字符编码 ${current().encoding}`}
                    onPress={() => encodingMenuOpen.update((v) => !v)}
                  >
                    <Text class="text-[11px] text-chrome-muted">{current().encoding}</Text>
                  </Button>
                }
              >
                <View class="gap-0.5">
                  {SUPPORTED_ENCODINGS.map((enc) => (
                    <Button
                      variant={current().encoding === enc ? "primary" : "ghost"}
                      size="xs"
                      accessibilityLabel={`切换编码 ${enc}`}
                      onPress={() => {
                        changeTabEncoding(current().id, enc);
                        encodingMenuOpen.set(false);
                      }}
                      class="w-full justify-start"
                    >
                      <ButtonText>{enc}</ButtonText>
                    </Button>
                  ))}
                </View>
              </Popover>
              <Button
                variant="ghost"
                size="xs"
                disabled={current().readOnlyStream}
                accessibilityLabel={`切换换行符 当前 ${current().lineEnding}`}
                onPress={() => toggleTabLineEnding(current().id)}
              >
                <Text class="text-[11px] text-chrome-muted">{current().lineEnding}</Text>
              </Button>
              <Badge label={current().formatLabel} variant="subtle" />
            </View>
          )}
        </If>
        <IconButton
          icon={isDark() ? "sun" : "moon"}
          size="xs"
          iconSize={12}
          accessibilityLabel={isDark() ? "Switch to light theme" : "Switch to dark theme"}
          onPress={() => toggleColorScheme()}
        />
        <IconButton
          icon="settings"
          size="xs"
          iconSize={12}
          accessibilityLabel="打开设置"
          onPress={() => openSettings()}
        />
      </View>
    </View>
  );
}
