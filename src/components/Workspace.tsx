import { Text, token, View } from "nsh";
import { Editor } from "nsh/base";
import {
  activeTabId,
  composedMonoFont,
  currentEditorSearch,
  DEFAULT_APPEARANCE,
  defaultEditorLineHeight,
  editorFontSize,
  editorLineHeight,
  fontWeight,
  isTabSoftWrapped,
  isZoomDisabledForTab,
  newUntitledTab,
  openFilesViaDialog,
  openFindBar,
  registerEditorRef,
  setFindQuery,
  setFindResult,
  tabs,
  updateTabContent,
  updateTabCursor,
  type DocumentTab,
} from "../store/tabs";
import { Button, ButtonText, Icon } from "../ui";
import { FindReplaceBar } from "./FindReplaceBar";
import { GotoLineModal } from "./GotoLineModal";
import { LargeFileViewer } from "./LargeFileViewer";
import { MarkdownReader } from "./MarkdownReader";

const HEAVY_EDITOR_UNMOUNT_BYTES = 256 * 1024;
const DISABLE_FOLDING_BYTES = 1024 * 1024;

function renderEditor(
  tab: () => DocumentTab,
  isSelected: () => boolean,
  isReadMode: () => boolean,
) {
  return (
    <Editor
      ref={(r) => {
        const snapshot = tab();
        registerEditorRef(snapshot.id, r);
        if (snapshot.cursorLine > 1 || snapshot.cursorCol > 1) {
          r.revealPosition({ line: snapshot.cursorLine - 1, column: snapshot.cursorCol - 1 }, false);
        }
      }}
      defaultValue={tab().content}
      language={tab().editorLanguage}
      softWrap={isTabSoftWrapped(tab())}
      fontFamily={composedMonoFont()}
      fontSize={isZoomDisabledForTab(tab()) ? DEFAULT_APPEARANCE.fontSize : editorFontSize()}
      lineHeight={isZoomDisabledForTab(tab()) ? defaultEditorLineHeight() : editorLineHeight()}
      lineNumbers
      folding={tab().sizeBytes <= DISABLE_FOLDING_BYTES}
      activeLine
      indentGuides
      scrollBeyondLastLine={false}
      scrollbarInset={{ top: 4, right: 4, bottom: 4 }}
      diagnostics={tab().diagnostics}
      search={isSelected() && !isReadMode() ? currentEditorSearch() : null}
      styles={{
        activeLine: {
          backgroundColor: String(token("active-line")),
        },
        content: {
          fontWeight: fontWeight(),
        },
        line: {
          fontWeight: fontWeight(),
        },
      }}
      accessibilityLabel={`Editor ${tab().title}`}
      onChange={({ value }) => updateTabContent(tab().id, value)}
      onSelectionChange={({ selections }) => {
        const primary = selections[selections.length - 1];
        if (primary) {
          updateTabCursor(tab().id, primary.head.line + 1, primary.head.column + 1);
        }
      }}
      onSearchChange={({ result }) => {
        if (isSelected()) {
          setFindResult(result);
        }
      }}
      onFindWithSelection={({ query }) => {
        setFindQuery(query);
        void openFindBar(false);
      }}
      class="min-h-0 flex-1"
    />
  );
}

/** Main content viewport (>92% window area), hosting Editor, Markdown TextView, or LargeFileViewer. */
export function Workspace() {
  return (
    <View class="relative min-h-0 flex-1 bg-background">
      <If
        when={tabs().length > 0}
        else={
          <View class="flex-1 items-center justify-center gap-3 px-6">
            <Icon name="fileText" size={28} tone="muted-foreground" />
            <Text class="text-sm font-medium text-foreground">No open files</Text>
            <Text class="text-xs text-muted-foreground">
              拖入文件至此，或按 Ctrl+N 新建空白页 / Ctrl+O 打开文件。
            </Text>
            <View class="flex-row items-center gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                accessibilityLabel="New untitled tab"
                onPress={() => newUntitledTab()}
              >
                <Icon name="plus" size={13} tone="foreground" />
                <ButtonText>新建空白页</ButtonText>
              </Button>
              <Button
                variant="primary"
                size="sm"
                accessibilityLabel="Open file dialog"
                onPress={() => {
                  void openFilesViaDialog();
                }}
              >
                <ButtonText>打开文件</ButtonText>
              </Button>
            </View>
          </View>
        }
      >
        <View class="min-h-0 flex-1">
          <Each of={tabs()} key={(t) => t.id}>
            {(tab) => {
              const isSelected = () => activeTabId() === tab().id;
              const isStreaming = () => tab().readOnlyStream;
              const isReadMode = () => !isStreaming() && tab().kind === "markdown" && tab().viewMode === "read";
              const isHeavy = () =>
                tab().sizeBytes >= HEAVY_EDITOR_UNMOUNT_BYTES ||
                tab().content.length >= HEAVY_EDITOR_UNMOUNT_BYTES;
              return (
                <View
                  class="min-h-0 flex-1"
                  style={{ display: isSelected() ? "flex" : "none" }}
                >
                  <If when={isStreaming()}>
                    <LargeFileViewer tab={tab()} />
                  </If>
                  <If when={!isStreaming()}>
                    <View class="min-h-0 flex-1">
                      <If when={tab().kind === "markdown"}>
                        <View
                          class="min-h-0 flex-1"
                          style={{ display: isReadMode() ? "flex" : "none" }}
                        >
                          <MarkdownReader
                            tabId={tab().id}
                            content={tab().content}
                            title={tab().title}
                            active={isSelected() && isReadMode()}
                            disableZoom={isZoomDisabledForTab(tab())}
                          />
                        </View>
                      </If>
                      <If
                        when={isHeavy()}
                        else={
                          <If when={tab().hasEnteredEdit}>
                            <View
                              class="min-h-0 flex-1"
                              style={{ display: isReadMode() ? "none" : "flex" }}
                            >
                              {renderEditor(tab, isSelected, isReadMode)}
                            </View>
                          </If>
                        }
                      >
                        <If when={isSelected() && !isReadMode()}>
                          <View class="min-h-0 flex-1">{renderEditor(tab, isSelected, isReadMode)}</View>
                        </If>
                      </If>
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <FindReplaceBar />
      <GotoLineModal />
    </View>
  );
}
