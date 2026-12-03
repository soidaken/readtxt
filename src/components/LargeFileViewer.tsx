import { effect, Scroll, signal, Text, View } from "nsh";
import type { LargeLine } from "readtxt-native";
import {
  composedMonoFont,
  DEFAULT_APPEARANCE,
  defaultEditorLineHeight,
  fontWeight,
  getLargeSession,
  handleZoomWheel,
  isTabSoftWrapped,
  largeSearchMatchLine,
  scrollLargeFile,
  type DocumentTab,
} from "../store/tabs";

export interface LargeFileViewerProps {
  tab: DocumentTab;
}

function levelClass(level: string): string {
  if (level === "error") return "text-destructive";
  if (level === "warn") return "text-amber-600 dark:text-amber-400";
  if (level === "info") return "text-primary";
  if (level === "debug") return "text-chrome-muted";
  return "text-foreground";
}

function rowBackgroundClass(lineNumberOneBased: number, level: string, highlightedLine: number | null): string {
  if (highlightedLine !== null && highlightedLine + 1 === lineNumberOneBased) {
    return "bg-primary/15";
  }
  if (level === "error") {
    return "bg-destructive/5";
  }
  return "";
}

/** Windowed virtualized read-only viewer for `mmap`-backed files exceeding size thresholds. */
export function LargeFileViewer(props: LargeFileViewerProps) {
  const lines = signal<LargeLine[]>([]);
  const viewportHeight = signal(640);
  const trackHeight = signal(600);
  const draggingScrollbar = signal(false);

  const rowHeight = () => Math.max(18, defaultEditorLineHeight());
  const visibleRowCount = () => Math.max(20, Math.ceil(viewportHeight() / rowHeight()) + 4);

  effect(() => {
    const tab = props.tab;
    const topLine = tab.largeTopLine;
    const _rev = tab.largeRevision;
    const count = visibleRowCount();
    const session = getLargeSession(tab.id);
    if (!session) {
      lines.set([]);
      return;
    }

    let cancelled = false;
    void session
      .readLines(topLine, count)
      .then((slice) => {
        if (!cancelled) {
          lines.set(slice.lines);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  });

  const maxTopLine = () => Math.max(0, props.tab.totalLines - Math.max(1, visibleRowCount() - 4));
  const thumbFraction = () => {
    const total = Math.max(1, props.tab.totalLines);
    return Math.max(0.04, Math.min(1, visibleRowCount() / total));
  };
  const thumbOffset = () => {
    const max = maxTopLine();
    if (max <= 0) return 0;
    const frac = Math.max(0, Math.min(1, props.tab.largeTopLine / max));
    const usable = Math.max(0, trackHeight() - trackHeight() * thumbFraction());
    return Math.round(frac * usable);
  };

  const wrapped = () => isTabSoftWrapped(props.tab);

  return (
    <View
      accessibilityLabel={`Streaming Viewer ${props.tab.title}`}
      onLayout={(e) => {
        if (e.bounds.size.height > 40) {
          viewportHeight.set(e.bounds.size.height);
        }
      }}
      onWheel={(e) => {
        if (handleZoomWheel(e)) {
          return;
        }
        const deltaLines =
          e.deltaMode === "lines"
            ? Math.round(e.delta.y * 3)
            : Math.round(e.delta.y / Math.max(1, rowHeight()));
        if (deltaLines !== 0) {
          scrollLargeFile(props.tab.id, props.tab.largeTopLine + deltaLines);
        }
      }}
      onKeyDown={(e) => {
        const page = Math.max(5, visibleRowCount() - 4);
        if (e.key === "ArrowDown") {
          scrollLargeFile(props.tab.id, props.tab.largeTopLine + 1);
        } else if (e.key === "ArrowUp") {
          scrollLargeFile(props.tab.id, props.tab.largeTopLine - 1);
        } else if (e.key === "PageDown") {
          scrollLargeFile(props.tab.id, props.tab.largeTopLine + page);
        } else if (e.key === "PageUp") {
          scrollLargeFile(props.tab.id, props.tab.largeTopLine - page);
        } else if (e.key === "Home") {
          scrollLargeFile(props.tab.id, 0);
        } else if (e.key === "End") {
          scrollLargeFile(props.tab.id, Math.max(0, props.tab.totalLines - page));
        }
      }}
      class="min-h-0 flex-1 flex-row overflow-hidden bg-background"
    >
      <If
        when={wrapped()}
        else={
          <View class="min-w-0 flex-1 flex-row overflow-hidden">
            <View class="w-16 border-r border-border/50">
              {lines().map((item) => (
                <View
                  style={{ height: rowHeight() }}
                  class={`items-end justify-center pr-3 ${rowBackgroundClass(item.lineNumber, item.level, largeSearchMatchLine())}`}
                >
                  <Text class="font-mono text-xs tabular-nums text-muted-foreground">
                    {item.lineNumber}
                  </Text>
                </View>
              ))}
            </View>
            <Scroll horizontal class="min-w-0 flex-1">
              <View>
                {lines().map((item) => {
                  const tsEnd = item.timestampLen;
                  const prefix = tsEnd > 0 ? item.text.slice(0, tsEnd) : "";
                  const rest = tsEnd > 0 ? item.text.slice(tsEnd) : item.text;
                  const matchLine = largeSearchMatchLine();

                  return (
                    <View
                      style={{ height: rowHeight() }}
                      class={`flex-row items-center px-3 ${rowBackgroundClass(item.lineNumber, item.level, matchLine)}`}
                    >
                      <If when={tsEnd > 0}>
                        <Text
                          style={{
                            fontSize: DEFAULT_APPEARANCE.fontSize,
                            fontFamily: composedMonoFont(),
                            fontWeight: fontWeight(),
                          }}
                          class="select-text whitespace-nowrap font-mono text-chrome-muted"
                        >
                          {prefix}
                        </Text>
                      </If>
                      <Text
                        style={{
                          fontSize: DEFAULT_APPEARANCE.fontSize,
                          fontFamily: composedMonoFont(),
                          fontWeight: fontWeight(),
                        }}
                        class={`select-text whitespace-nowrap font-mono ${levelClass(item.level)}`}
                      >
                        {rest}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </Scroll>
          </View>
        }
      >
        <View class="min-w-0 flex-1 overflow-hidden">
          {lines().map((item) => {
            const tsEnd = item.timestampLen;
            const prefix = tsEnd > 0 ? item.text.slice(0, tsEnd) : "";
            const rest = tsEnd > 0 ? item.text.slice(tsEnd) : item.text;
            const matchLine = largeSearchMatchLine();

            return (
              <View
                style={{ minHeight: rowHeight() }}
                class={`flex-row items-stretch ${rowBackgroundClass(item.lineNumber, item.level, matchLine)}`}
              >
                <View class="w-16 items-end border-r border-border/50 pt-0.5 pr-3">
                  <Text class="font-mono text-xs tabular-nums text-muted-foreground">
                    {item.lineNumber}
                  </Text>
                </View>
                <View class="min-w-0 flex-1 flex-row items-start px-3 py-0.5">
                  <If when={tsEnd > 0}>
                    <Text
                      style={{
                        fontSize: DEFAULT_APPEARANCE.fontSize,
                        fontFamily: composedMonoFont(),
                        fontWeight: fontWeight(),
                        lineHeight: rowHeight(),
                      }}
                      class="select-text font-mono text-chrome-muted"
                    >
                      {prefix}
                    </Text>
                  </If>
                  <Text
                    style={{
                      fontSize: DEFAULT_APPEARANCE.fontSize,
                      fontFamily: composedMonoFont(),
                      fontWeight: fontWeight(),
                      lineHeight: rowHeight(),
                    }}
                    class={`min-w-0 flex-1 select-text font-mono ${levelClass(item.level)}`}
                  >
                    {rest}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      </If>

      {/* Proportional virtual scrollbar for multi-million-line streaming files */}
      <View
        accessibilityLabel="流式大文件滚动条"
        onLayout={(e) => {
          if (e.bounds.size.height > 20) {
            trackHeight.set(e.bounds.size.height);
          }
        }}
        onPressDown={(e) => {
          draggingScrollbar.set(true);
          const h = Math.max(1, trackHeight());
          const ratio = Math.max(0, Math.min(1, e.position.y / h));
          scrollLargeFile(props.tab.id, Math.round(ratio * maxTopLine()));
        }}
        onMouseMove={(e) => {
          if (!draggingScrollbar()) return;
          const h = Math.max(1, trackHeight());
          const ratio = Math.max(0, Math.min(1, e.position.y / h));
          scrollLargeFile(props.tab.id, Math.round(ratio * maxTopLine()));
        }}
        onMouseUp={() => draggingScrollbar.set(false)}
        onMouseLeave={() => draggingScrollbar.set(false)}
        onPress={(e) => {
          draggingScrollbar.set(false);
          const h = Math.max(1, trackHeight());
          const ratio = Math.max(0, Math.min(1, e.position.y / h));
          scrollLargeFile(props.tab.id, Math.round(ratio * maxTopLine()));
        }}
        class="w-4 items-center bg-chrome/70 px-0.5 py-1"
      >
        <View
          style={{
            marginTop: thumbOffset(),
            height: Math.max(24, Math.round(trackHeight() * thumbFraction())),
          }}
          class={`${draggingScrollbar() ? "w-3 bg-muted-foreground/85" : "w-2.5 bg-muted-foreground/50 hover:w-3 hover:bg-muted-foreground/80"} rounded-full transition-all duration-150`}
        />
      </View>
    </View>
  );
}
