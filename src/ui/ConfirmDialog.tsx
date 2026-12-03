import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { Button, ButtonText } from "./Button";
import { createPopupMotion } from "./motion";

export interface ConfirmSaveDialogProps {
  open: boolean;
  title: string;
  description: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
  children?: JSX.Element;
}

/** Lightweight modal confirmation dialog for unsaved tabs/window close. */
export function ConfirmDialog(props: ConfirmSaveDialogProps) {
  const popupMotion = createPopupMotion(() => props.open);

  return (
    <Dialog
      open={props.open}
      animation="none"
      role="alertdialog"
      accessibilityLabel={props.title}
      accessibilityDescription={props.description}
      closeOnEscape
      closeOnBackdropPress
      onCancel={props.onCancel}
      onOpenChange={(e) => {
        if (!e.open) {
          props.onCancel();
        }
      }}
      backdropClass="bg-black/35"
      backdropStyle={popupMotion.backdropStyle}
      style={{ margin: "auto", ...popupMotion.style }}
      class="m-auto w-[380px] max-w-[90%] rounded-lg border border-border bg-popover p-4 shadow-lg"
    >
      <View class="gap-3">
        <View class="gap-1.5">
          <Text class="text-sm font-medium text-popover-foreground">{props.title}</Text>
          <Text class="text-xs leading-5 text-chrome-muted">{props.description}</Text>
        </View>
        {props.children}
        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            variant="ghost"
            size="sm"
            accessibilityLabel="取消"
            onPress={props.onCancel}
          >
            <ButtonText>取消 (Esc)</ButtonText>
          </Button>
          <Button
            variant="outline"
            size="sm"
            accessibilityLabel="不保存"
            onPress={props.onDiscard}
          >
            <ButtonText>不保存 (N)</ButtonText>
          </Button>
          <Button
            variant="primary"
            size="sm"
            accessibilityLabel="保存"
            onPress={props.onSave}
          >
            <ButtonText>保存 (S)</ButtonText>
          </Button>
        </View>
      </View>
    </Dialog>
  );
}
