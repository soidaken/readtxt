import { platform, Scroll, signal, Text, View } from "nsh";
import { Combobox, Dialog, type OpenChangeReason, type SelectItem, Switch } from "nsh/base";
import {
  adjustFontSize,
  cjkFont,
  closeSettings,
  composedMonoFont,
  defaultSoftWrap,
  editorFontSize,
  editorLineHeight,
  fontWeight,
  type FontWeightValue,
  hotExit,
  latinFont,
  lineHeightRatio,
  markdownSoftWrap,
  markdownWidth,
  type MarkdownWidthMode,
  RECOMMENDED_CJK_FONTS,
  RECOMMENDED_LATIN_FONTS,
  registerWindowsShell,
  resetAppearanceSettings,
  settingsOpen,
  shellRegistered,
  systemFontFamilies,
  themePreference,
  type ThemePreference,
  unregisterWindowsShell,
  updateAppearance,
} from "../store/tabs";
import { Button, ButtonText, Icon, IconButton } from "../ui";
import { createPopupMotion } from "../ui/motion";

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: "light", label: "浅色 (Light)" },
  { value: "dark", label: "深色 (Dark)" },
  { value: "system", label: "跟随系统" },
];

const WEIGHT_OPTIONS: readonly { value: FontWeightValue; label: string }[] = [
  { value: "300", label: "300 细体" },
  { value: "400", label: "400 常规" },
  { value: "500", label: "500 中等" },
  { value: "600", label: "600 半粗" },
];

const LINE_HEIGHT_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 1.4, label: "紧凑 1.4" },
  { value: 1.54, label: "标准 1.54" },
  { value: 1.75, label: "宽松 1.75" },
];

const MARKDOWN_WIDTH_OPTIONS: readonly { value: MarkdownWidthMode; label: string }[] = [
  { value: "narrow", label: "适中 (860px)" },
  { value: "wide", label: "宽屏舒适 (1080px)" },
  { value: "fluid", label: "流式铺满" },
];

interface FontPickerProps {
  label: string;
  hint: string;
  value: string;
  recommended: readonly string[];
  accessibilityLabel: string;
  onSelect: (font: string) => void;
}

function buildFontItems(recommended: readonly string[], query: string): SelectItem[] {
  const seen = new Set<string>();
  const items: SelectItem[] = [];
  const trimmedQuery = query.trim();

  for (const name of recommended) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ value: name, title: name, group: "推荐字体" });
  }

  for (const name of systemFontFamilies()) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ value: name, title: name, group: "系统已安装字体" });
  }

  if (trimmedQuery && !seen.has(trimmedQuery.toLowerCase())) {
    items.unshift({
      value: trimmedQuery,
      title: `自定义字体: ${trimmedQuery}`,
      group: "自定义",
    });
  }

  return items;
}

function FontPicker(props: FontPickerProps) {
  const open = signal(false);
  const query = signal("");
  const items = () => buildFontItems(props.recommended, query());

  return (
    <View class="gap-1.5">
      <View class="flex-row items-baseline justify-between gap-2">
        <Text class="text-xs font-medium text-popover-foreground">{props.label}</Text>
        <Text class="text-[11px] text-chrome-muted">{props.hint}</Text>
      </View>
      <Combobox
        items={items()}
        value={[props.value]}
        open={open()}
        query={query()}
        placeholder={props.value}
        accessibilityLabel={props.accessibilityLabel}
        onOpenChange={(e: { open: boolean; reason: OpenChangeReason }) => {
          open.set(e.open);
          if (!e.open) {
            query.set("");
          }
        }}
        onQueryChange={(e) => query.set(e.query)}
        onChange={({ value }) => {
          const picked = value[0]?.trim();
          if (picked) {
            props.onSelect(picked);
          }
          query.set("");
          open.set(false);
        }}
        class="h-8 flex-row items-center rounded-md border border-border bg-background pl-2.5 pr-1 hover:border-ring/60"
        inputClass="min-w-0 flex-1 text-xs text-foreground placeholder:text-foreground"
        popupClass="rounded-md border border-border bg-popover p-1 shadow-lg"
        listClass="max-h-[210px]"
        groupClass="px-2 pt-1.5 pb-1 text-[10px] font-medium text-chrome-muted"
        itemClass="group flex-row items-center justify-between rounded-sm px-2.5 py-1.5 focus:bg-accent hover:bg-tab-hover selected:bg-primary/10"
        triggerButton={
          <View class="size-6 items-center justify-center rounded-sm hover:bg-tab-hover">
            <Icon name={open() ? "chevronUp" : "chevronDown"} size={13} tone="chrome-muted" />
          </View>
        }
        empty={
          <View class="items-center py-3">
            <Text class="text-xs text-chrome-muted">未找到匹配字体</Text>
          </View>
        }
        renderItem={(entry) => (
          <View class="w-full flex-row items-center justify-between gap-2">
            <Text class="text-xs text-popover-foreground">{entry.title}</Text>
            <If when={entry.value === props.value}>
              <Text class="text-xs font-medium text-primary">✓</Text>
            </If>
          </View>
        )}
      />
    </View>
  );
}

interface WrapSwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  accessibilityLabel: string;
  onChange: (checked: boolean) => void;
}

function WrapSwitchRow(props: WrapSwitchRowProps) {
  return (
    <Switch
      checked={props.checked}
      accessibilityLabel={props.accessibilityLabel}
      onChange={({ checked }) => props.onChange(checked)}
      trackClass="h-5 w-9 justify-center rounded-full bg-accent p-0.5 checked:bg-primary transition-colors"
      thumbClass="size-4 rounded-full bg-background shadow-sm checked:translate-x-4 transition-transform"
      class="flex-row items-center justify-between gap-3 rounded-md border border-border/70 bg-background/60 px-3 py-2"
    >
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-xs font-medium text-popover-foreground">{props.label}</Text>
        <Text class="text-[11px] text-chrome-muted">{props.description}</Text>
      </View>
    </Switch>
  );
}

/** Compact modal appearance & typography settings dialog (`Ctrl+,` or bottom gear icon). */
export function SettingsModal() {
  const popupMotion = createPopupMotion(settingsOpen);

  return (
    <Dialog
      open={settingsOpen()}
      animation="none"
      accessibilityLabel="外观与字体设置"
      closeOnEscape
      closeOnBackdropPress
      onCancel={() => closeSettings()}
      onOpenChange={(e) => {
        if (!e.open) closeSettings();
      }}
      backdropClass="bg-black/35"
      backdropStyle={popupMotion.backdropStyle}
      style={{ margin: "auto", ...popupMotion.style }}
      class="m-auto max-h-[88%] w-[540px] max-w-[92%] overflow-hidden rounded-lg border border-border bg-popover shadow-xl"
    >
      <View class="max-h-full">
        {/* Header */}
        <View class="flex-row items-center justify-between border-b border-border px-4 py-3">
          <View class="flex-row items-center gap-2">
            <Icon name="settings" size={15} tone="primary" />
            <Text class="text-sm font-semibold text-popover-foreground">外观与字体设置</Text>
          </View>
          <IconButton
            icon="close"
            size="xs"
            iconSize={13}
            accessibilityLabel="关闭设置"
            onPress={() => closeSettings()}
          />
        </View>

        {/* Settings body */}
        <Scroll class="max-h-[460px]" contentClass="gap-4 p-4">
          {/* 1. Theme mode */}
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-popover-foreground">主题外观</Text>
            <View class="flex-row items-center gap-1.5 rounded-md border border-border bg-chrome/60 p-1">
              {THEME_OPTIONS.map((opt) => {
                const active = () => themePreference() === opt.value;
                return (
                  <Button
                    variant={active() ? "primary" : "ghost"}
                    size="xs"
                    accessibilityLabel={`主题 ${opt.label}`}
                    onPress={() => updateAppearance({ theme: opt.value })}
                    class="flex-1"
                  >
                    <ButtonText class={active() ? "text-primary-foreground" : "text-chrome-muted"}>
                      {opt.label}
                    </ButtonText>
                  </Button>
                );
              })}
            </View>
          </View>

          {/* 2. Latin + CJK Fonts */}
          <View class="gap-3">
            <FontPicker
              label="西文 / 代码字体"
              hint="优先渲染英文、数字与符号"
              value={latinFont()}
              recommended={RECOMMENDED_LATIN_FONTS}
              accessibilityLabel="选择西文代码字体"
              onSelect={(font) => updateAppearance({ latinFont: font })}
            />
            <FontPicker
              label="中文字体"
              hint="作为西文字体的 CJK 回退渲染中文"
              value={cjkFont()}
              recommended={RECOMMENDED_CJK_FONTS}
              accessibilityLabel="选择中文字体"
              onSelect={(font) => updateAppearance({ cjkFont: font })}
            />
          </View>

          {/* 3. Font Weight */}
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-popover-foreground">全局字重</Text>
            <View class="flex-row items-center gap-1.5 rounded-md border border-border bg-chrome/60 p-1">
              {WEIGHT_OPTIONS.map((opt) => {
                const active = () => fontWeight() === opt.value;
                return (
                  <Button
                    variant={active() ? "primary" : "ghost"}
                    size="xs"
                    accessibilityLabel={`字重 ${opt.label}`}
                    onPress={() => updateAppearance({ fontWeight: opt.value })}
                    class="flex-1"
                  >
                    <ButtonText class={active() ? "text-primary-foreground" : "text-chrome-muted"}>
                      {opt.label}
                    </ButtonText>
                  </Button>
                );
              })}
            </View>
          </View>

          {/* 4. Font Size & Line Height */}
          <View class="flex-row items-start gap-4">
            <View class="gap-1.5">
              <Text class="text-xs font-medium text-popover-foreground">字号大小</Text>
              <View class="flex-row items-center gap-1.5">
                <Button
                  variant="outline"
                  size="xs"
                  accessibilityLabel="减小字号"
                  onPress={() => adjustFontSize(-1, { fromSettings: true })}
                >
                  <ButtonText>−</ButtonText>
                </Button>
                <View class="w-14 items-center justify-center rounded-md border border-border bg-background py-1">
                  <Text class="font-mono text-xs tabular-nums text-foreground">
                    {editorFontSize()} pt
                  </Text>
                </View>
                <Button
                  variant="outline"
                  size="xs"
                  accessibilityLabel="增大字号"
                  onPress={() => adjustFontSize(1, { fromSettings: true })}
                >
                  <ButtonText>+</ButtonText>
                </Button>
              </View>
            </View>

            <View class="min-w-0 flex-1 gap-1.5">
              <Text class="text-xs font-medium text-popover-foreground">行高比例</Text>
              <View class="flex-row items-center gap-1 rounded-md border border-border bg-chrome/60 p-1">
                {LINE_HEIGHT_OPTIONS.map((opt) => {
                  const active = () => Math.abs(lineHeightRatio() - opt.value) < 0.02;
                  return (
                    <Button
                      variant={active() ? "primary" : "ghost"}
                      size="xs"
                      accessibilityLabel={`行高 ${opt.label}`}
                      onPress={() => updateAppearance({ lineHeightRatio: opt.value })}
                      class="flex-1"
                    >
                      <ButtonText class={active() ? "text-primary-foreground" : "text-chrome-muted"}>
                        {opt.label}
                      </ButtonText>
                    </Button>
                  );
                })}
              </View>
            </View>
          </View>

          {/* 5. Default Word Wrap & Markdown Reading Width */}
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-popover-foreground">Markdown 阅读版心宽度</Text>
            <View class="flex-row items-center gap-1 rounded-md border border-border bg-chrome/60 p-1">
              {MARKDOWN_WIDTH_OPTIONS.map((opt) => {
                const active = () => markdownWidth() === opt.value;
                return (
                  <Button
                    variant={active() ? "primary" : "ghost"}
                    size="xs"
                    accessibilityLabel={`阅读版心 ${opt.label}`}
                    onPress={() => updateAppearance({ markdownWidth: opt.value })}
                    class="flex-1"
                  >
                    <ButtonText class={active() ? "text-primary-foreground" : "text-chrome-muted"}>
                      {opt.label}
                    </ButtonText>
                  </Button>
                );
              })}
            </View>
          </View>

          <View class="gap-2">
            <Text class="text-xs font-medium text-popover-foreground">默认自动换行策略</Text>
            <WrapSwitchRow
              label="Markdown 编辑态默认自动换行"
              description="按 Ctrl+E 切入源码编辑时自动折行排版"
              checked={markdownSoftWrap()}
              accessibilityLabel="Markdown 编辑态默认自动换行"
              onChange={(checked) => updateAppearance({ markdownSoftWrap: checked })}
            />
            <WrapSwitchRow
              label="其他文本与代码默认自动换行"
              description="打开 .txt / .json / 源码文件时默认折行"
              checked={defaultSoftWrap()}
              accessibilityLabel="其他文本与代码默认自动换行"
              onChange={(checked) => updateAppearance({ defaultSoftWrap: checked })}
            />
          </View>

          <View class="gap-2">
            <Text class="text-xs font-medium text-popover-foreground">会话与退出行为</Text>
            <WrapSwitchRow
              label="退出时保留未关闭标签与未保存修改 (类 Notepad++ 热退出)"
              description="开启后点击窗口关闭不再弹窗，临时草稿与未保存改动将在下次启动自动恢复；关闭单个标签仍会提示保存"
              checked={hotExit()}
              accessibilityLabel="退出时保留未关闭标签与未保存修改"
              onChange={(checked) => updateAppearance({ hotExit: checked })}
            />
          </View>

          <If when={platform.os === "windows"}>
            <View class="gap-2">
              <Text class="text-xs font-medium text-popover-foreground">Windows 文件关联与右键菜单</Text>
              <WrapSwitchRow
                label="注册右键菜单“用 readtxt 打开”与文本后缀关联"
                description="自动向当前用户注册 23 种文本/代码格式打开方式与“默认应用”支持"
                checked={shellRegistered()}
                accessibilityLabel="注册右键菜单与文本后缀关联"
                onChange={(checked) => {
                  if (checked) {
                    void registerWindowsShell();
                  } else {
                    void unregisterWindowsShell();
                  }
                }}
              />
            </View>
          </If>

          {/* 6. Live Preview */}
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-popover-foreground">实时排版预览</Text>
            <View class="gap-1 rounded-md border border-border bg-background px-3 py-2.5">
              <Text
                style={{
                  fontFamily: composedMonoFont(),
                  fontWeight: fontWeight(),
                  fontSize: editorFontSize(),
                  lineHeight: editorLineHeight(),
                }}
                class="text-primary"
              >
                {`const mode = "${themePreference()}"; // font: ${latinFont()} + ${cjkFont()}`}
              </Text>
              <Text
                style={{
                  fontFamily: composedMonoFont(),
                  fontWeight: fontWeight(),
                  fontSize: editorFontSize(),
                  lineHeight: editorLineHeight(),
                }}
                class="text-foreground"
              >
                The quick brown fox 0123456789 — 敏捷的棕毛狐狸跃过懒狗
              </Text>
            </View>
          </View>
        </Scroll>

        {/* Footer */}
        <View class="flex-row items-center justify-between border-t border-border bg-chrome/40 px-4 py-2.5">
          <Button
            variant="ghost"
            size="sm"
            accessibilityLabel="恢复默认外观"
            onPress={() => resetAppearanceSettings()}
          >
            <ButtonText class="text-chrome-muted">恢复默认外观</ButtonText>
          </Button>
          <Button
            variant="primary"
            size="sm"
            accessibilityLabel="完成设置"
            onPress={() => closeSettings()}
          >
            <ButtonText>完成</ButtonText>
          </Button>
        </View>
      </View>
    </Dialog>
  );
}
