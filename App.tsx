import { effect, keymap, mount, platform, View } from "nsh";
import { Scrollbar } from "nsh/base";
import { Application, currentWindow, Window } from "nsh/desktop";
import { FileUtils, SingleInstancePipe } from "readtxt-native";
import { CommandPalette } from "./src/components/CommandPalette";
import { SettingsModal } from "./src/components/SettingsModal";
import { StatusBar } from "./src/components/StatusBar";
import { TitleBar } from "./src/components/TitleBar";
import { Workspace } from "./src/components/Workspace";
import {
  activeTab,
  adjustFontSize,
  checkExternalFileChanges,
  closeFindBar,
  closeGotoLine,
  confirmPrompt,
  cycleTab,
  ensureInitialTabs,
  findOpen,
  formatActiveDocument,
  gotoOpen,
  handleZoomWheel,
  newUntitledTab,
  openCommandPalette,
  openExternalLaunch,
  openFiles,
  openFilesViaDialog,
  openFindBar,
  openGotoLine,
  requestCloseTab,
  requestCloseWindow,
  resolveConfirmPrompt,
  restoreThemePreference,
  saveTab,
  scrollActiveDocumentEdge,
  toggleMarkdownViewMode,
  toggleSettings,
  toggleSoftWrap,
} from "./src/store/tabs";
import { ConfirmDialog } from "./src/ui";

/** Root application shell assembled inside the native frameless desktop window. */
function App() {
  const win = currentWindow();
  const focusMainWindow = () => {
    try {
      win?.focus();
    } catch {
      // Headless runs without an OS window ignore focus requests.
    }
  };

  // Run once on component setup without reading reactive signals inside `App()`.
  try {
    Scrollbar.setTheme({
      mode: "always",
      vertical: {
        class: "absolute inset-y-0 right-0 w-4 items-center p-0.5",
        thumbClass:
          "w-2.5 rounded-full bg-muted-foreground/45 hover:w-3 hover:bg-muted-foreground/75 active:w-3 active:bg-muted-foreground/90 transition-all duration-150",
      },
      horizontal: {
        class: "absolute inset-x-0 bottom-0 h-4 justify-center p-0.5",
        thumbClass:
          "h-2.5 rounded-full bg-muted-foreground/45 hover:h-3 hover:bg-muted-foreground/75 active:h-3 active:bg-muted-foreground/90 transition-all duration-150",
      },
    });
  } catch {
    // Headless test harnesses without scrollbar theme hook ignore styling.
  }
  void restoreThemePreference();
  ensureInitialTabs(FileUtils.startupPaths());

  // Global keyboard shortcuts & single-instance/OS launch wiring (zero signal reads inside effect).
  effect(() => {
    const unbindKeys = keymap.bind({
      "mod+n": () => {
        newUntitledTab();
      },
      "mod+o": () => {
        void openFilesViaDialog();
      },
      "mod+s": () => {
        const cur = activeTab();
        if (cur) void saveTab(cur.id);
      },
      "mod+shift+s": () => {
        const cur = activeTab();
        if (cur) void saveTab(cur.id, true);
      },
      "mod+w": () => {
        const cur = activeTab();
        if (cur) requestCloseTab(cur.id);
      },
      "ctrl+tab": () => {
        cycleTab(1);
      },
      "ctrl+shift+tab": () => {
        cycleTab(-1);
      },
      "mod+f": () => {
        void openFindBar(false);
      },
      "mod+h": () => {
        void openFindBar(true);
      },
      "mod+g": () => {
        openGotoLine();
      },
      "alt+z": () => {
        toggleSoftWrap();
      },
      "mod+shift+f": () => {
        void formatActiveDocument("pretty");
      },
      "mod+shift+m": () => {
        void formatActiveDocument("minify");
      },
      "alt+f": () => {
        void formatActiveDocument("toggle");
      },
      "mod+e": () => {
        void toggleMarkdownViewMode();
      },
      "mod+plus": () => {
        adjustFontSize(1);
      },
      "mod+minus": () => {
        adjustFontSize(-1);
      },
      "mod+0": () => {
        adjustFontSize(0);
      },
      "mod+shift+p": () => {
        openCommandPalette();
      },
      "mod+,": () => {
        toggleSettings();
      },
      f1: () => {
        openCommandPalette();
      },
    }, { when: "always", overFocused: true });

    const offOpenFiles = Application.on("openFiles", (event) => {
      openExternalLaunch(event.paths, null);
      focusMainWindow();
    });

    const offSecondInstance = Application.on("secondInstance", (event) => {
      openExternalLaunch(event.args, event.cwd ?? null);
      focusMainWindow();
    });

    const offReopen = Application.on("reopen", () => {
      focusMainWindow();
    });

    const offClosePress = win.on("closePress", () => {
      void requestCloseWindow(win);
    });

    const offFocusChange = win.on("focusChange", (event) => {
      if (event.focused) {
        void checkExternalFileChanges();
      }
    });

    const pollTimer = setInterval(() => {
      void checkExternalFileChanges();
    }, 1500);

    let disposed = false;
    let pipe: SingleInstancePipe | null = null;
    if (platform.os === "windows") {
      try {
        pipe = new SingleInstancePipe();
        if (pipe.start()) {
          const activePipe = pipe;
          void (async () => {
            while (!disposed) {
              const launch = await activePipe.nextLaunch();
              if (!launch || disposed) break;
              openExternalLaunch(launch.files, launch.cwd || null);
              focusMainWindow();
            }
          })();
        }
      } catch {
        pipe = null;
      }
    }

    return () => {
      disposed = true;
      clearInterval(pollTimer);
      unbindKeys();
      offOpenFiles();
      offSecondInstance();
      offReopen();
      offClosePress();
      offFocusChange();
      pipe?.stop();
    };
  });

  // Bind Esc only while search or Go-to-Line overlays are visible so normal Editor Esc keeps multi-cursor/selection clear behavior.
  effect(() => {
    const overlayActive = findOpen() || gotoOpen();
    if (!overlayActive) return;

    const unbindEsc = keymap.bind("escape", () => {
      if (gotoOpen()) {
        closeGotoLine();
      } else if (findOpen()) {
        closeFindBar();
      }
    }, { when: "always", overFocused: true });
    return () => unbindEsc();
  });

  // Bind Ctrl+Home / Ctrl+End for Markdown Reading Mode and Streaming Viewer without shadowing Editor caret shortcuts.
  effect(() => {
    const tab = activeTab();
    const isReaderOrStream = Boolean(
      tab && (tab.readOnlyStream || (tab.kind === "markdown" && tab.viewMode === "read")),
    );
    if (!isReaderOrStream) return;

    const unbindEdgeKeys = keymap.bind(
      {
        "mod+home": () => scrollActiveDocumentEdge("top"),
        "mod+end": () => scrollActiveDocumentEdge("bottom"),
      },
      { when: "always", overFocused: true },
    );
    return () => unbindEdgeKeys();
  });

  // Bind S / N / Enter / Esc while unsaved confirmation dialog is open (`Ctrl+W` + `N` fast close).
  effect(() => {
    if (!confirmPrompt()) return;
    const unbindDialogKeys = keymap.bind({
      s: () => {
        void resolveConfirmPrompt("save");
      },
      enter: () => {
        void resolveConfirmPrompt("save");
      },
      n: () => {
        void resolveConfirmPrompt("discard");
      },
      escape: () => {
        void resolveConfirmPrompt("cancel");
      },
    }, { when: "always", overFocused: true });
    return () => unbindDialogKeys();
  });

  return (
    <View
      onWheel={(e) => {
        handleZoomWheel(e);
      }}
      onFileDrop={(e) => {
        if (e.uris.length > 0) {
          openFiles(FileUtils.resolvePaths(e.uris, null));
        }
      }}
      class="flex-1 bg-background text-foreground"
    >
      <TitleBar />
      <Workspace />
      <StatusBar />
      <CommandPalette />
      <SettingsModal />

      <If when={confirmPrompt()}>
        {(prompt) => (
          <ConfirmDialog
            open
            title={prompt().title}
            description={prompt().description}
            onSave={() => {
              void resolveConfirmPrompt("save");
            }}
            onDiscard={() => {
              void resolveConfirmPrompt("discard");
            }}
            onCancel={() => {
              void resolveConfirmPrompt("cancel");
            }}
          />
        )}
      </If>
    </View>
  );
}

mount(() => (
  <Window id="main" closeOnPress={false}>
    {App}
  </Window>
));
