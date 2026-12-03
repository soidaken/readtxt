import type { InputHostProps, InputRef } from "nsh";
import { Input } from "nsh/base";

export interface TextFieldProps {
  ref?: InputRef | ((ref: InputRef) => void);
  value: string;
  placeholder?: string;
  autoFocus?: boolean;
  submitBehavior?: InputHostProps["submitBehavior"];
  accessibilityLabel?: string;
  onChange?: (value: string) => void;
  onSubmit?: () => void;
  class?: string;
}

/** Single-line input wrapping `nsh` Input with readtxt semantic border/background tokens. */
export function TextField(props: TextFieldProps) {
  return (
    <Input
      ref={props.ref}
      value={props.value}
      placeholder={props.placeholder}
      autoFocus={props.autoFocus}
      submitBehavior={props.submitBehavior ?? "submit"}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(e) => props.onChange?.(e.value)}
      onSubmit={() => props.onSubmit?.()}
      class={`h-7 rounded-sm border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary ${props.class ?? ""}`}
    />
  );
}
