import type { JSX, MouseEvent } from "nsh";
import { View } from "nsh";
import { Tab as BaseTab, Tabs as BaseTabs } from "nsh/base";
import { MOTION } from "./motion";

export interface TabStripProps {
  accessibilityLabel?: string;
  class?: string;
  children?: JSX.Element;
}

/** Horizontal document tab list wrapping `nsh/base` Tabs. */
export function TabStrip(props: TabStripProps) {
  return (
    <BaseTabs
      orientation="horizontal"
      accessibilityLabel={props.accessibilityLabel ?? "Open documents"}
      class={`flex-row items-stretch ${props.class ?? ""}`}
    >
      {props.children}
    </BaseTabs>
  );
}

export interface DocumentTabItemProps {
  selected: boolean;
  accessibilityLabel: string;
  accessibilityDescription?: string;
  onSelect: () => void;
  onMiddleClose?: () => void;
  class?: string;
  children?: JSX.Element;
}

/** Single document tab wrapping `nsh/base` Tab with integrated Light/Dark active surface. */
export function DocumentTabItem(props: DocumentTabItemProps) {
  const handleMouseUp = (e: MouseEvent) => {
    if (e.button === "middle") {
      props.onMiddleClose?.();
    }
  };
  return (
    <View
      onMouseUp={handleMouseUp}
      class="h-full"
    >
      <BaseTab
        selected={props.selected}
        onPress={props.onSelect}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityDescription={props.accessibilityDescription}
        class={`group h-full flex-row items-center gap-2 overflow-hidden border-r border-border px-3 focus-visible:ring-2 focus-visible:ring-ring ${MOTION.washClass} bg-chrome hover:bg-tab-hover selected:bg-background selected:hover:bg-background ${props.class ?? ""}`}
      >
        {props.children}
      </BaseTab>
    </View>
  );
}
