import { Scroll, signal, Text, View } from "nsh";
import { titleBar } from "nsh/desktop";
import {
  activeTabId,
  moveTab,
  newUntitledTab,
  requestCloseTab,
  selectTab,
  tabs,
} from "../store/tabs";
import { Badge, DocumentTabItem, IconButton, MOTION, TabStrip } from "../ui";

/** Integrated 36px frameless top bar with horizontal tabs and native window drag/controls. */
export function TitleBar() {
  const hoveredTabId = signal<string | null>(null);
  const draggingTabId = signal<string | null>(null);
  const dragStartX = signal(0);
  const isDraggingTab = signal(false);

  const barHeight = () => Math.max(titleBar().height || 36, 36);
  const leftInset = () => titleBar().left;
  const rightInset = () => titleBar().right;

  const endDrag = () => {
    draggingTabId.set(null);
    isDraggingTab.set(false);
  };

  return (
    <View
      desktop={{ windowDrag: true }}
      onMouseUp={() => endDrag()}
      onMouseLeave={() => endDrag()}
      class="w-full flex-row items-center border-b border-border bg-chrome"
      style={{
        height: barHeight(),
        paddingLeft: leftInset(),
        paddingRight: rightInset(),
      }}
    >
      <View
        desktop={{ windowDrag: false }}
        class="h-full min-w-0 shrink flex-row items-center"
      >
        <Scroll horizontal scrollbar={false} class="h-full min-w-0 shrink">
          <TabStrip class="h-full">
            <Each of={tabs()} key={(t) => t.id}>
              {(tab) => {
                const isSelected = () => activeTabId() === tab().id;
                const isHovered = () => hoveredTabId() === tab().id;
                const showDot = () => tab().dirty && !isHovered();
                const showClose = () => isHovered() || isSelected();

                return (
                  <View
                    onMouseEnter={() => {
                      const id = tab().id;
                      hoveredTabId.set(id);
                      const dragging = draggingTabId();
                      if (dragging && isDraggingTab() && dragging !== id) {
                        moveTab(dragging, id);
                      }
                    }}
                    onMouseLeave={() => {
                      if (hoveredTabId() === tab().id) {
                        hoveredTabId.set(null);
                      }
                    }}
                    onPressDown={(e) => {
                      draggingTabId.set(tab().id);
                      dragStartX.set(e.pagePosition.x);
                      isDraggingTab.set(false);
                    }}
                    onMouseMove={(e) => {
                      if (draggingTabId() === tab().id && !isDraggingTab()) {
                        if (Math.abs(e.pagePosition.x - dragStartX()) > 8) {
                          isDraggingTab.set(true);
                        }
                      }
                    }}
                    onMouseUp={() => endDrag()}
                    class="h-full"
                  >
                    <DocumentTabItem
                      selected={isSelected()}
                      accessibilityLabel={tab().title}
                      accessibilityDescription={tab().path ?? "Unsaved temporary document"}
                      onSelect={() => selectTab(tab().id)}
                      onMiddleClose={() => requestCloseTab(tab().id)}
                      class="w-[184px]"
                    >
                      <View class="shrink-0">
                        <Badge
                          label={tab().badge}
                          variant={isSelected() ? "accent" : "neutral"}
                        />
                      </View>
                      <Text
                        class={`min-w-0 flex-1 truncate text-xs ${
                          isSelected()
                            ? "font-medium text-foreground"
                            : "font-normal text-chrome-muted"
                        }`}
                      >
                        {tab().title}
                      </Text>
                      <View class="ml-0.5 size-4 shrink-0 items-center justify-center">
                        <If when={showDot()}>
                          <View
                            accessibilityLabel="Unsaved changes"
                            class="size-2 rounded-full bg-primary"
                          />
                        </If>
                        <If when={!showDot() && showClose()}>
                          <IconButton
                            icon="close"
                            size="xs"
                            iconSize={11}
                            accessibilityLabel={`Close ${tab().title}`}
                            onPress={() => requestCloseTab(tab().id)}
                            class={MOTION.washClass}
                          />
                        </If>
                      </View>
                    </DocumentTabItem>
                  </View>
                );
              }}
            </Each>
          </TabStrip>
        </Scroll>

        <View class="h-full items-center justify-center px-1.5">
          <IconButton
            icon="plus"
            size="sm"
            iconSize={14}
            accessibilityLabel="New tab"
            onPress={() => newUntitledTab()}
          />
        </View>
      </View>

      {/* Native drag region filling the remaining width up to the Windows caption buttons. */}
      <View class="h-full min-w-12 flex-1" />
    </View>
  );
}
