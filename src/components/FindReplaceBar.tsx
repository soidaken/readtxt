import { Text, View } from "nsh";
import {
  activeTab,
  closeFindBar,
  findCaseSensitive,
  findNextMatch,
  findOpen,
  findPreviousMatch,
  findQuery,
  findRegex,
  findReplaceOpen,
  findResult,
  findWholeWord,
  replaceAllMatches,
  replaceCurrentMatch,
  replaceQuery,
  setFindQuery,
  setReplaceQuery,
  toggleFindCaseSensitive,
  toggleFindRegex,
  toggleFindReplaceRow,
  toggleFindWholeWord,
} from "../store/tabs";
import { Button, ButtonText, Icon, IconButton, TextField } from "../ui";
import { createPopupMotion } from "../ui/motion";

/** Top-right floating Search / Replace card that never shifts editor viewport layout. */
export function FindReplaceBar() {
  const popupMotion = createPopupMotion(findOpen);
  const matchStatus = () => {
    const res = findResult();
    if (res.error) return "正则无效";
    if (!findQuery()) return "";
    if (res.count === 0) return "0/0";
    if (res.current != null) return `${res.current + 1}/${res.count}`;
    return `${res.count}`;
  };

  return (
    <If when={findOpen()}>
      <View
        style={popupMotion.style}
        class="absolute top-2 right-5 z-20 w-[400px] rounded-lg border border-border bg-popover p-2 shadow-lg"
      >
        <View class="flex-row items-center gap-1.5">
          <IconButton
            icon={findReplaceOpen() ? "chevronDown" : "chevronRight"}
            size="xs"
            iconSize={12}
            disabled={Boolean(activeTab()?.readOnlyStream)}
            accessibilityLabel={findReplaceOpen() ? "收起替换栏" : "展开替换栏"}
            onPress={() => toggleFindReplaceRow()}
          />
          <TextField
            value={findQuery()}
            onChange={(val) => setFindQuery(val)}
            onSubmit={() => findNextMatch()}
            placeholder="查找"
            autoFocus
            accessibilityLabel="查找内容"
            class="min-w-0 flex-1"
          />
          <Button
            variant={findCaseSensitive() ? "primary" : "ghost"}
            size="xs"
            accessibilityLabel="区分大小写"
            onPress={() => toggleFindCaseSensitive()}
          >
            <ButtonText>Aa</ButtonText>
          </Button>
          <Button
            variant={findWholeWord() ? "primary" : "ghost"}
            size="xs"
            accessibilityLabel="全词匹配"
            onPress={() => toggleFindWholeWord()}
          >
            <ButtonText>ab</ButtonText>
          </Button>
          <Button
            variant={findRegex() ? "primary" : "ghost"}
            size="xs"
            accessibilityLabel="正则表达式"
            onPress={() => toggleFindRegex()}
          >
            <ButtonText>.*</ButtonText>
          </Button>
          <Text
            class={`min-w-10 text-right font-mono text-[11px] tabular-nums ${
              findResult().error ? "text-destructive" : "text-chrome-muted"
            }`}
          >
            {matchStatus()}
          </Text>
          <IconButton
            icon="chevronUp"
            size="xs"
            iconSize={12}
            accessibilityLabel="上一个匹配"
            onPress={() => findPreviousMatch()}
          />
          <IconButton
            icon="chevronDown"
            size="xs"
            iconSize={12}
            accessibilityLabel="下一个匹配"
            onPress={() => findNextMatch()}
          />
          <IconButton
            icon="close"
            size="xs"
            iconSize={11}
            accessibilityLabel="关闭查找栏"
            onPress={() => closeFindBar()}
          />
        </View>

        <If when={findReplaceOpen() && !activeTab()?.readOnlyStream}>
          <View class="mt-1.5 flex-row items-center gap-1.5 pl-6">
            <TextField
              value={replaceQuery()}
              onChange={(val) => setReplaceQuery(val)}
              onSubmit={() => replaceCurrentMatch()}
              placeholder="替换为"
              accessibilityLabel="替换内容"
              class="min-w-0 flex-1"
            />
            <Button
              variant="outline"
              size="xs"
              accessibilityLabel="替换当前匹配"
              onPress={() => replaceCurrentMatch()}
            >
              <ButtonText>替换</ButtonText>
            </Button>
            <Button
              variant="outline"
              size="xs"
              accessibilityLabel="全部替换"
              onPress={() => {
                void replaceAllMatches();
              }}
            >
              <ButtonText>全部</ButtonText>
            </Button>
          </View>
        </If>
      </View>
    </If>
  );
}
