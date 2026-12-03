import { Text, View } from "nsh";

export type BadgeVariant = "neutral" | "accent" | "subtle";

export interface BadgeProps {
  label: string;
  variant?: BadgeVariant;
  class?: string;
}

const VARIANT_BOX: Record<BadgeVariant, string> = {
  neutral: "bg-muted border border-border",
  accent: "bg-primary/15 border border-primary/30",
  subtle: "bg-accent/60",
};

const VARIANT_TEXT: Record<BadgeVariant, string> = {
  neutral: "text-chrome-muted",
  accent: "text-primary",
  subtle: "text-chrome-muted",
};

/** Compact semantic micro-badge for file format tags and mode pills. */
export function Badge(props: BadgeProps) {
  const variant = () => props.variant ?? "neutral";
  return (
    <View
      class={`items-center justify-center rounded-sm px-1.5 py-0.5 ${VARIANT_BOX[variant()]} ${props.class ?? ""}`}
    >
      <Text class={`font-mono text-[10px] font-medium leading-none ${VARIANT_TEXT[variant()]}`}>
        {props.label}
      </Text>
    </View>
  );
}
