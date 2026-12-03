import { signal, Text, View } from "nsh";
import { closeGotoLine, gotoOpen, jumpToLine } from "../store/tabs";
import { Button, ButtonText, TextField } from "../ui";
import { createPopupMotion } from "../ui/motion";

/** Lightweight top-center floating Go-to-Line input triggered by Ctrl+G or clicking Ln/Col. */
export function GotoLineModal() {
  const lineText = signal("");
  const popupMotion = createPopupMotion(gotoOpen);

  const submitJump = () => {
    const parsed = Number.parseInt(lineText().trim(), 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      lineText.set("");
      jumpToLine(parsed);
    }
  };

  return (
    <If when={gotoOpen()}>
      <View class="absolute top-3 left-1/2 z-20 -translate-x-1/2">
        <View
          style={popupMotion.style}
          class="w-[260px] flex-row items-center gap-2 rounded-lg border border-border bg-popover p-2 shadow-lg"
        >
        <Text class="text-xs text-chrome-muted">行号</Text>
        <TextField
          value={lineText()}
          onChange={(v) => lineText.set(v)}
          onSubmit={() => submitJump()}
          placeholder="输入行号 (1...)"
          autoFocus
          accessibilityLabel="输入跳转行号"
          class="min-w-0 flex-1 font-mono"
        />
        <Button
          variant="primary"
          size="xs"
          accessibilityLabel="跳转到指定行"
          onPress={() => submitJump()}
        >
          <ButtonText>跳转</ButtonText>
        </Button>
        <Button
          variant="ghost"
          size="xs"
          accessibilityLabel="关闭行跳转"
          onPress={() => {
            lineText.set("");
            closeGotoLine();
          }}
        >
          <ButtonText>Esc</ButtonText>
        </Button>
        </View>
      </View>
    </If>
  );
}
