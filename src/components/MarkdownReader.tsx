import { cleanup, Clipboard, List, type ListRef, Scroll, type ScrollRef, View } from "nsh";
import { TextView, type TextViewClasses, type TextViewStyles } from "nsh/base";
import { MarkdownChunker } from "readtxt-native";
import {
  composedMonoFont,
  composedProseFont,
  DEFAULT_APPEARANCE,
  editorFontSize,
  fontWeight,
  lineHeightRatio,
  markdownMaxWidthPx,
  registerMarkdownScrollHandler,
  showToast,
  unregisterMarkdownScrollHandler,
} from "../store/tabs";

export interface MarkdownReaderProps {
  tabId?: string;
  content: string;
  title: string;
  active?: boolean;
  disableZoom?: boolean;
}

interface MarkdownChunkItem {
  id: string;
  markdown: string;
}

const VIRTUALIZE_MIN_BYTES = 4096;
const VIRTUALIZE_MIN_BLOCKS = 12;

const TEXT_VIEW_CLASSES: TextViewClasses = {
  heading: "mt-5 first:mt-0 font-semibold text-foreground",
  heading1: "text-2xl pb-1.5 border-b border-border",
  heading2: "text-xl",
  heading3: "text-lg",
  blockquote: "border-l-2 border-primary/50 pl-4 text-chrome-muted",
  code: "rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[13px] text-foreground",
  codeBlock: "rounded-lg border border-border bg-chrome",
  codeBlockHeader: "px-3 pt-2",
  codeBlockCode: "p-3 font-mono text-[13px] leading-[20px] text-foreground",
  table: "rounded-lg border border-border",
  tableHead: "bg-chrome",
  tableCell: "border-t border-border px-3 py-2 text-sm",
  tableHeaderCell: "font-medium text-foreground",
  taskMarkerChecked: "text-primary",
  link: "text-primary underline",
  rule: "my-2 border-t border-border",
};

/** Responsive, virtualized (`<List>`) Markdown reading viewport built on NSH `TextView`. */
export function MarkdownReader(props: MarkdownReaderProps) {
  let lastRaw = "\0";
  let lastChunks: MarkdownChunkItem[] = [];
  let listRef: ListRef | undefined;
  let scrollRef: ScrollRef | undefined;
  let shortContentHeight = 0;

  const chunks = (): MarkdownChunkItem[] => {
    if (props.active === false && lastRaw !== "\0") {
      return lastChunks;
    }
    const src = props.content;
    if (src === lastRaw) return lastChunks;
    lastRaw = src;
    const rawBlocks = MarkdownChunker.splitBlocks(src);
    lastChunks =
      rawBlocks.length > 0
        ? rawBlocks.map((markdown, idx) => ({ id: `${idx}`, markdown }))
        : [{ id: "0", markdown: src }];
    return lastChunks;
  };

  const useVirtualList = () => {
    const src = props.content;
    return src.length >= VIRTUALIZE_MIN_BYTES || chunks().length > VIRTUALIZE_MIN_BLOCKS;
  };

  if (props.tabId) {
    const id = props.tabId;
    registerMarkdownScrollHandler(id, (edge) => {
      if (useVirtualList()) {
        if (edge === "top") {
          listRef?.scrollToOffset({ offset: 0, animated: false });
        } else {
          listRef?.scrollToEnd({ animated: false });
        }
      } else if (edge === "top") {
        scrollRef?.scrollTo({ y: 0, animated: false });
      } else {
        scrollRef?.scrollTo({ y: Math.max(0, shortContentHeight), animated: false });
      }
    });
    cleanup(() => unregisterMarkdownScrollHandler(id));
  }

  const readerFontSize = () =>
    Math.max(12, (props.disableZoom ? DEFAULT_APPEARANCE.fontSize : editorFontSize()) + 2);
  const readerLineHeight = () => Math.round(readerFontSize() * Math.max(1.5, lineHeightRatio()));

  const textViewStyles = (): TextViewStyles => ({
    root: {
      fontFamily: composedProseFont(),
      fontWeight: fontWeight(),
      fontSize: readerFontSize(),
      lineHeight: readerLineHeight(),
    },
    code: {
      fontFamily: composedMonoFont(),
    },
    codeBlockCode: {
      fontFamily: composedMonoFont(),
      fontWeight: fontWeight(),
    },
  });

  const renderBlockTextView = (markdownText: string) => (
    <TextView
      markdown={markdownText}
      selectable
      links="open"
      codeBlockActions={[{ id: "copy", label: "复制代码" }]}
      onCodeBlockAction={({ id, code }) => {
        if (id === "copy") {
          void Clipboard.writeText(code.code).catch(() => {});
          showToast("已复制代码");
        }
      }}
      styles={textViewStyles()}
      class="gap-3.5 text-[15px] leading-[26px] text-foreground"
      classes={TEXT_VIEW_CLASSES}
    />
  );

  const centeredContainerStyle = () => ({
    width: "100%" as const,
    maxWidth: markdownMaxWidthPx(),
    marginLeft: "auto" as const,
    marginRight: "auto" as const,
  });

  return (
    <View
      accessibilityLabel={`Markdown Reader ${props.title}`}
      class="min-h-0 flex-1 bg-background"
    >
      <If
        when={useVirtualList()}
        else={
          <Scroll
            ref={(r) => {
              scrollRef = r;
            }}
            accessibilityLabel={`Markdown Scroll ${props.title}`}
            class="min-h-0 flex-1 bg-background"
            contentClass="w-full px-8 py-8"
          >
            <View
              onLayout={(e) => {
                shortContentHeight = e.bounds.size.height;
              }}
              style={centeredContainerStyle()}
            >
              {renderBlockTextView(props.content)}
            </View>
          </Scroll>
        }
      >
        <List
          ref={(r) => {
            listRef = r;
          }}
          accessibilityLabel={`Markdown Scroll ${props.title}`}
          each={chunks()}
          keyExtractor={(item) => item.id}
          estimatedItemSize={120}
          class="min-h-0 flex-1 bg-background"
          contentStyle={{ paddingTop: 24, paddingBottom: 32 }}
        >
          {(item) => (
            <View class="w-full px-8 py-1.5">
              <View style={centeredContainerStyle()}>
                {renderBlockTextView(item().markdown)}
              </View>
            </View>
          )}
        </List>
      </If>
    </View>
  );
}
