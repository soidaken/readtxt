import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { MOTION } from "./motion";

export type ButtonVariant = "default" | "primary" | "outline" | "ghost" | "danger";
export type ButtonSize = "xs" | "sm" | "md";

export interface ButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
  tooltip?: JSX.Element;
  onPress?: () => void;
  class?: string;
  children?: JSX.Element;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  default:
    "bg-secondary border border-border hover:bg-accent active:bg-accent/80 selected:bg-accent",
  primary:
    "bg-primary hover:bg-primary/90 active:bg-primary/80",
  outline:
    "border border-border bg-transparent hover:bg-muted active:bg-accent selected:bg-accent",
  ghost:
    "bg-transparent hover:bg-tab-hover active:bg-accent selected:bg-accent",
  danger:
    "bg-destructive hover:bg-destructive/90 active:bg-destructive/80",
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  xs: "h-5 px-1.5 rounded-sm gap-1",
  sm: "h-6 px-2 rounded-(--radius) gap-1.5",
  md: "h-8 px-3 rounded-(--radius) gap-2",
};

const TEXT_COLOR: Record<ButtonVariant, string> = {
  default: "text-foreground",
  primary: "text-primary-foreground",
  outline: "text-foreground",
  ghost: "text-chrome-foreground",
  danger: "text-primary-foreground",
};

/** Styled button wrapping `nsh/base` Button with semantic variants and motion. */
export function Button(props: ButtonProps) {
  const variant = () => props.variant ?? "default";
  const size = () => props.size ?? "sm";
  return (
    <BaseButton
      disabled={props.disabled}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      tooltip={props.tooltip}
      onPress={props.onPress}
      class={`flex-row items-center justify-center focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 ${MOTION.pressClass} ${VARIANT_CLASS[variant()]} ${SIZE_CLASS[size()]} ${props.class ?? ""}`}
    >
      <View class={`flex-row items-center gap-1.5 ${TEXT_COLOR[variant()]}`}>
        {props.children}
      </View>
    </BaseButton>
  );
}

export interface IconButtonProps {
  icon: IconName;
  accessibilityLabel: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconSize?: number;
  disabled?: boolean;
  selected?: boolean;
  tooltip?: JSX.Element;
  onPress?: () => void;
  class?: string;
}

const ICON_BOX_CLASS: Record<ButtonSize, string> = {
  xs: "size-5 rounded-sm",
  sm: "size-6 rounded-(--radius)",
  md: "size-7 rounded-(--radius)",
};

const ICON_TONE: Record<ButtonVariant, "foreground" | "primary-foreground" | "chrome-foreground"> = {
  default: "foreground",
  primary: "primary-foreground",
  outline: "foreground",
  ghost: "chrome-foreground",
  danger: "primary-foreground",
};

/** Square icon-only button wrapping `nsh/base` Button. */
export function IconButton(props: IconButtonProps) {
  const variant = () => props.variant ?? "ghost";
  const size = () => props.size ?? "sm";
  const iconSize = () => props.iconSize ?? (size() === "xs" ? 11 : size() === "sm" ? 13 : 15);
  return (
    <BaseButton
      disabled={props.disabled}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      tooltip={props.tooltip}
      onPress={props.onPress}
      class={`items-center justify-center focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 ${MOTION.iconPressClass} ${VARIANT_CLASS[variant()]} ${ICON_BOX_CLASS[size()]} ${props.class ?? ""}`}
    >
      <Icon name={props.icon} size={iconSize()} tone={ICON_TONE[variant()]} />
    </BaseButton>
  );
}

/** Standard label inside a `Button`. */
export function ButtonText(props: { children: string; class?: string }) {
  return <Text class={`text-xs font-medium leading-none ${props.class ?? ""}`}>{props.children}</Text>;
}
