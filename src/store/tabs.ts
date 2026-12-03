import { colorScheme, setColorScheme, signal, Storage } from "nsh";
import type { EditorDiagnostic, EditorRef, EditorSearch, EditorSearchResult } from "nsh/base";
import type { WindowRef } from "nsh/desktop";
import {
  FileIo,
  FileUtils,
  Formatter,
  LargeFileSession,
  SessionStore,
  type SessionTabPayload,
  SystemFonts,
  WinShell,
} from "readtxt-native";

export type FileKind = "text" | "json" | "xml" | "markdown" | "log" | "config" | "code";

export type ThemePreference = "system" | "light" | "dark";
export type FontWeightValue = "300" | "400" | "500" | "600";
export type MarkdownWidthMode = "narrow" | "wide" | "fluid";

export interface AppearanceSettings {
  theme: ThemePreference;
  latinFont: string;
  cjkFont: string;
  fontWeight: FontWeightValue;
  fontSize: number;
  lineHeightRatio: number;
  markdownSoftWrap: boolean;
  defaultSoftWrap: boolean;
  markdownWidth: MarkdownWidthMode;
  hotExit: boolean;
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: "light",
  latinFont: "Cascadia Mono",
  cjkFont: "Microsoft YaHei UI",
  fontWeight: "400",
  fontSize: 13,
  lineHeightRatio: 1.54,
  markdownSoftWrap: true,
  defaultSoftWrap: false,
  markdownWidth: "wide",
  hotExit: true,
};

export const RECOMMENDED_LATIN_FONTS = [
  "Cascadia Mono",
  "JetBrains Mono",
  "Consolas",
  "Fira Code",
  "Segoe UI Variable",
  "Segoe UI",
  "Courier New",
] as const;

export const RECOMMENDED_CJK_FONTS = [
  "Microsoft YaHei UI",
  "Microsoft YaHei",
  "SimHei",
  "SimSun",
  "KaiTi",
  "LXGW WenKai",
  "HarmonyOS Sans SC",
  "Source Han Sans SC",
  "PingFang SC",
] as const;

export const SUPPORTED_ENCODINGS = [
  "UTF-8",
  "UTF-8 BOM",
  "UTF-16 LE",
  "UTF-16 BE",
  "GB18030",
  "Windows-1252",
] as const;

export interface DocumentTab {
  id: string;
  title: string;
  path: string | null;
  ext: string;
  editorLanguage: string | null;
  badge: string;
  formatLabel: string;
  kind: FileKind;
  viewMode: "read" | "edit";
  hasEnteredEdit: boolean;
  encoding: string;
  lineEnding: "CRLF" | "LF";
  indent: string;
  sizeBytes: number;
  mtimeMs: number;
  content: string;
  savedContent: string;
  dirty: boolean;
  readOnlyStream: boolean;
  streamReason: "" | "size" | "long_line";
  softWrapOverride: boolean | null;
  totalLines: number;
  largeTopLine: number;
  largeRevision: number;
  cursorLine: number;
  cursorCol: number;
  diagnostics: EditorDiagnostic[];
  diagnosticMessage: string | null;
  diagnosticLine: number | null;
}

export interface ConfirmPromptState {
  mode: "close-tab" | "close-window";
  tabId: string | null;
  title: string;
  description: string;
}

const THEME_STORAGE_KEY = "readtxt.themePreference";
const APPEARANCE_STORAGE_KEY = "readtxt.appearanceSettings";

const tabsSignal = signal<DocumentTab[]>([]);
const activeTabIdSignal = signal<string | null>(null);
const themePrefSignal = signal<ThemePreference>(DEFAULT_APPEARANCE.theme);
const latinFontSignal = signal<string>(DEFAULT_APPEARANCE.latinFont);
const cjkFontSignal = signal<string>(DEFAULT_APPEARANCE.cjkFont);
const fontWeightSignal = signal<FontWeightValue>(DEFAULT_APPEARANCE.fontWeight);
const editorFontSizeSignal = signal<number>(DEFAULT_APPEARANCE.fontSize);
const lineHeightRatioSignal = signal<number>(DEFAULT_APPEARANCE.lineHeightRatio);
const markdownSoftWrapSignal = signal<boolean>(DEFAULT_APPEARANCE.markdownSoftWrap);
const defaultSoftWrapSignal = signal<boolean>(DEFAULT_APPEARANCE.defaultSoftWrap);
const markdownWidthSignal = signal<MarkdownWidthMode>(DEFAULT_APPEARANCE.markdownWidth);
const hotExitSignal = signal<boolean>(DEFAULT_APPEARANCE.hotExit);
const systemFontFamiliesSignal = signal<string[]>([]);
let systemFontsLoaded = false;

const findOpenSignal = signal<boolean>(false);
const findReplaceOpenSignal = signal<boolean>(false);
const findQuerySignal = signal<string>("");
const replaceQuerySignal = signal<string>("");
const findCaseSensitiveSignal = signal<boolean>(false);
const findWholeWordSignal = signal<boolean>(false);
const findRegexSignal = signal<boolean>(false);
const findResultSignal = signal<EditorSearchResult>({ count: 0 });
const largeSearchMatchLineSignal = signal<number | null>(null);

const gotoOpenSignal = signal<boolean>(false);
const commandPaletteOpenSignal = signal<boolean>(false);
const settingsOpenSignal = signal<boolean>(false);
const confirmPromptSignal = signal<ConfirmPromptState | null>(null);
const statusNoticeSignal = signal<string | null>(null);
const statusToastSignal = signal<string | null>(null);
const shellRegisteredSignal = signal<boolean>(false);

const editorRefs = new Map<string, EditorRef>();
const largeSessions = new Map<string, LargeFileSession>();
const markdownScrollHandlers = new Map<string, (edge: "top" | "bottom") => void>();
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let sessionSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCloseWindow: WindowRef | null = null;
let lastExternalKey = "";
let lastExternalAt = 0;

let nextUntitledSeq = 1;
let nextTabIdSeq = 1;
let initialBootDone = false;
let restoringSession = false;

function estimateTextBytes(text: string, lineEnding: "CRLF" | "LF"): number {
  if (text.length === 0) return 0;
  let bytes = 0;
  const extraCr = lineEnding === "CRLF" ? 1 : 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10) {
      bytes += 1 + extraCr;
    } else if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function nextId(): string {
  return `tab-${nextTabIdSeq++}`;
}

function bumpTabIdSeqFrom(id: string) {
  const match = /^tab-(\d+)$/.exec(id);
  if (match) {
    const n = Number.parseInt(match[1], 10);
    if (Number.isFinite(n) && n >= nextTabIdSeq) {
      nextTabIdSeq = n + 1;
    }
  }
}

export function scheduleSessionSave() {
  if (!initialBootDone || restoringSession) return;
  if (sessionSaveTimer) {
    clearTimeout(sessionSaveTimer);
  }
  sessionSaveTimer = setTimeout(() => {
    sessionSaveTimer = null;
    void flushSessionSnapshot(false);
  }, 800);
}

async function syncActiveEditorIntoTab(): Promise<void> {
  const tab = activeTab();
  if (!tab || tab.readOnlyStream) return;
  const ref = editorRefs.get(tab.id);
  if (!ref) return;
  try {
    const value = await ref.value();
    if (value !== tab.content) {
      const dirty = value !== tab.savedContent;
      tabsSignal.update((list) =>
        list.map((t) => (t.id === tab.id ? { ...t, content: value, dirty } : t)),
      );
    }
  } catch {
    // Ignore if editor has unmounted.
  }
}

export async function flushSessionSnapshot(syncActive = false, dropDirty = false): Promise<void> {
  if (sessionSaveTimer) {
    clearTimeout(sessionSaveTimer);
    sessionSaveTimer = null;
  }
  if (syncActive) {
    await syncActiveEditorIntoTab();
  }
  const sourceTabs = (
    dropDirty ? tabsSignal().filter((t) => !t.dirty && t.path !== null) : tabsSignal()
  ).filter((t) => t.path !== null || t.dirty || t.content.length > 0);
  const currentActive = activeTabIdSignal();
  const payload = {
    version: 1,
    activeTabId: sourceTabs.some((t) => t.id === currentActive)
      ? currentActive
      : (sourceTabs[0]?.id ?? null),
    nextUntitledSeq,
    tabs: sourceTabs.map(
      (t): SessionTabPayload => ({
        id: t.id,
        title: t.title,
        path: t.path,
        ext: t.ext,
        kind: t.kind,
        editorLanguage: t.editorLanguage,
        badge: t.badge,
        formatLabel: t.formatLabel,
        viewMode: t.viewMode,
        encoding: t.encoding,
        lineEnding: t.lineEnding,
        indent: t.indent,
        softWrapOverride: t.softWrapOverride,
        cursorLine: t.cursorLine,
        cursorCol: t.cursorCol,
        largeTopLine: t.largeTopLine,
        dirty: t.dirty,
        backupFile: null,
        backupContent:
          !dropDirty && (t.dirty || (t.path === null && t.content.length > 0)) ? t.content : null,
      }),
    ),
  };

  try {
    await Promise.resolve(SessionStore.saveSession(payload, null));
  } catch {
    // Ignore transient persistence errors during shutdown.
  }
}

async function restoreTabFromSessionEntry(saved: SessionTabPayload): Promise<DocumentTab | null> {
  bumpTabIdSeqFrom(saved.id);
  const viewMode: "read" | "edit" = saved.viewMode === "read" ? "read" : "edit";
  const lineEnding: "CRLF" | "LF" = saved.lineEnding === "LF" ? "LF" : "CRLF";
  const hasBackup = saved.backupContent !== null && saved.backupContent !== undefined;
  const kind = (
    ["text", "json", "xml", "markdown", "log", "config", "code"].includes(saved.kind)
      ? saved.kind
      : "text"
  ) as FileKind;

  if (saved.dirty && hasBackup) {
    let savedContent = "";
    let sizeBytes = saved.backupContent!.length;
    let mtimeMs = 0;

    if (saved.path) {
      try {
        const disk = await Promise.resolve(FileIo.readDocument(saved.path, saved.encoding));
        if (!disk.overThreshold) {
          savedContent = disk.content;
        }
        sizeBytes = disk.sizeBytes;
        mtimeMs = disk.mtimeMs;
      } catch {
        // Original disk file missing; preserve backup content with dirty=true and savedContent="".
      }
    }

    return {
      id: saved.id,
      title: saved.title,
      path: saved.path ?? null,
      ext: saved.ext,
      editorLanguage: saved.editorLanguage ?? null,
      badge: saved.badge,
      formatLabel: saved.formatLabel,
      kind,
      viewMode,
      hasEnteredEdit: viewMode === "edit" || kind !== "markdown",
      encoding: saved.encoding,
      lineEnding,
      indent: saved.indent,
      sizeBytes,
      mtimeMs,
      content: saved.backupContent!,
      savedContent,
      dirty: true,
      readOnlyStream: false,
      streamReason: "",
      softWrapOverride: saved.softWrapOverride ?? null,
      totalLines: 1,
      largeTopLine: saved.largeTopLine || 0,
      largeRevision: 0,
      cursorLine: Math.max(1, saved.cursorLine || 1),
      cursorCol: Math.max(1, saved.cursorCol || 1),
      diagnostics: [],
      diagnosticMessage: null,
      diagnosticLine: null,
    };
  }

  if (saved.path) {
    try {
      const loaded = await Promise.resolve(FileIo.readDocument(saved.path, saved.encoding));
      const readOnlyStream = Boolean(loaded.overThreshold);
      const streamReason: "" | "size" | "long_line" = readOnlyStream
        ? loaded.streamReason === "long_line"
          ? "long_line"
          : "size"
        : "";
      const effectiveViewMode: "read" | "edit" =
        !readOnlyStream && kind === "markdown" ? viewMode : "edit";
      const restored: DocumentTab = {
        id: saved.id,
        title: saved.title,
        path: loaded.path,
        ext: saved.ext,
        editorLanguage: saved.editorLanguage ?? null,
        badge: saved.badge,
        formatLabel: saved.formatLabel,
        kind,
        viewMode: effectiveViewMode,
        hasEnteredEdit: effectiveViewMode === "edit" || kind !== "markdown",
        encoding: loaded.encoding,
        lineEnding: loaded.lineEnding === "LF" ? "LF" : "CRLF",
        indent: loaded.indent,
        sizeBytes: loaded.sizeBytes,
        mtimeMs: loaded.mtimeMs,
        content: loaded.content,
        savedContent: loaded.content,
        dirty: false,
        readOnlyStream,
        streamReason,
        softWrapOverride: saved.softWrapOverride ?? null,
        totalLines: 1,
        largeTopLine: saved.largeTopLine || 0,
        largeRevision: 0,
        cursorLine: Math.max(1, saved.cursorLine || 1),
        cursorCol: Math.max(1, saved.cursorCol || 1),
        diagnostics: [],
        diagnosticMessage: null,
        diagnosticLine: null,
      };
      return restored;
    } catch {
      // Clean historical disk file was deleted externally; skip silently.
      return null;
    }
  }

  // Untitled empty or draft without dirty flag
  const text = saved.backupContent ?? "";
  return {
    id: saved.id,
    title: saved.title,
    path: null,
    ext: saved.ext || "txt",
    editorLanguage: saved.editorLanguage ?? null,
    badge: saved.badge || "txt",
    formatLabel: saved.formatLabel || "Plain Text",
    kind,
    viewMode,
    hasEnteredEdit: true,
    encoding: saved.encoding || "UTF-8",
    lineEnding,
    indent: saved.indent || "2 Spaces",
    sizeBytes: estimateTextBytes(text, lineEnding),
    mtimeMs: 0,
    content: text,
    savedContent: "",
    dirty: text.length > 0,
    readOnlyStream: false,
    streamReason: "",
    softWrapOverride: saved.softWrapOverride ?? null,
    totalLines: 1,
    largeTopLine: 0,
    largeRevision: 0,
    cursorLine: Math.max(1, saved.cursorLine || 1),
    cursorCol: Math.max(1, saved.cursorCol || 1),
    diagnostics: [],
    diagnosticMessage: null,
    diagnosticLine: null,
  };
}

async function restoreStartupSession(startupPaths: readonly string[]): Promise<void> {
  restoringSession = true;
  try {
    const saved = await Promise.resolve(SessionStore.loadSession(null));
    if (saved && saved.tabs.length > 0) {
      if (saved.nextUntitledSeq > nextUntitledSeq) {
        nextUntitledSeq = saved.nextUntitledSeq;
      }
      const restoredTabs: DocumentTab[] = [];
      for (const entry of saved.tabs) {
        const tab = await restoreTabFromSessionEntry(entry);
        if (tab) {
          restoredTabs.push(tab);
        }
      }
      if (restoredTabs.length > 0) {
        tabsSignal.set(restoredTabs);
        const targetActive =
          saved.activeTabId && restoredTabs.some((t) => t.id === saved.activeTabId)
            ? saved.activeTabId
            : restoredTabs[0].id;
        activeTabIdSignal.set(targetActive);

        for (const tab of restoredTabs) {
          if (tab.readOnlyStream && tab.path) {
            void initLargeStreamSession(tab.id, tab.path, tab.encoding);
          }
        }
      }
    }

    if (startupPaths.length > 0) {
      await openFiles(startupPaths);
    } else if (tabsSignal().length === 0) {
      newUntitledTab();
    }
  } finally {
    restoringSession = false;
  }
}

/** Initializes initial tab / restores saved session + CLI startup files once without subscribing callers. */
export function ensureInitialTabs(startupPaths: readonly string[]) {
  if (initialBootDone) return;
  initialBootDone = true;
  void refreshShellRegistrationState();
  void restoreStartupSession(startupPaths);
}

export function registerEditorRef(tabId: string, ref: EditorRef) {
  editorRefs.set(tabId, ref);
}

export function unregisterEditorRef(tabId: string) {
  editorRefs.delete(tabId);
}

export function registerMarkdownScrollHandler(
  tabId: string,
  handler: (edge: "top" | "bottom") => void,
) {
  markdownScrollHandlers.set(tabId, handler);
}

export function unregisterMarkdownScrollHandler(tabId: string) {
  markdownScrollHandlers.delete(tabId);
}

export function scrollActiveDocumentEdge(edge: "top" | "bottom") {
  const tab = activeTab();
  if (!tab) return;
  if (tab.readOnlyStream) {
    scrollLargeFile(tab.id, edge === "top" ? 0 : Math.max(0, tab.totalLines - 1));
    return;
  }
  if (tab.kind === "markdown" && tab.viewMode === "read") {
    markdownScrollHandlers.get(tab.id)?.(edge);
  }
}

export function getLargeSession(tabId: string): LargeFileSession | null {
  return largeSessions.get(tabId) ?? null;
}

export function activeEditor(): EditorRef | null {
  const id = activeTabIdSignal();
  return id ? (editorRefs.get(id) ?? null) : null;
}

export function focusActiveEditor() {
  activeEditor()?.focus();
}

export function classifyPath(
  path: string,
): Pick<DocumentTab, "title" | "ext" | "editorLanguage" | "badge" | "formatLabel" | "kind"> {
  const normalized = path.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  const title = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
  const dot = title.lastIndexOf(".");
  const ext = dot > 0 ? title.slice(dot + 1).toLowerCase() : "";
  const lowerTitle = title.toLowerCase();

  if (ext === "json" || ext === "jsonc") {
    return {
      title,
      ext,
      editorLanguage: "json",
      badge: "json",
      formatLabel: ext === "jsonc" ? "JSONC" : "JSON",
      kind: "json",
    };
  }
  if (ext === "xml" || ext === "svg" || ext === "plist") {
    return {
      title,
      ext,
      editorLanguage: "xml",
      badge: ext,
      formatLabel: ext.toUpperCase(),
      kind: "xml",
    };
  }
  if (ext === "md" || ext === "markdown") {
    return {
      title,
      ext,
      editorLanguage: "markdown",
      badge: "md",
      formatLabel: "Markdown",
      kind: "markdown",
    };
  }
  if (ext === "log") {
    return {
      title,
      ext,
      editorLanguage: null,
      badge: "log",
      formatLabel: "Log",
      kind: "log",
    };
  }
  if (ext === "ini" || ext === "toml" || ext === "yaml" || ext === "yml" || ext === "env" || ext === "conf") {
    const editorLanguage =
      ext === "yml" ? "yaml" : ext === "env" || ext === "conf" ? "ini" : ext;
    return {
      title,
      ext,
      editorLanguage,
      badge: ext === "yaml" ? "yml" : ext,
      formatLabel: ext.toUpperCase(),
      kind: "config",
    };
  }
  if (ext === "csv" || ext === "tsv") {
    return {
      title,
      ext,
      editorLanguage: null,
      badge: ext,
      formatLabel: ext.toUpperCase(),
      kind: "text",
    };
  }
  if (
    [
      "rs",
      "ts",
      "tsx",
      "js",
      "jsx",
      "py",
      "go",
      "c",
      "cpp",
      "h",
      "hpp",
      "cs",
      "java",
      "sql",
      "sh",
      "ps1",
      "html",
      "css",
    ].includes(ext) ||
    lowerTitle === "dockerfile" ||
    lowerTitle === "makefile"
  ) {
    const badge = ext || (lowerTitle === "dockerfile" ? "doc" : "mk");
    const editorLanguage = ext || title;
    return {
      title,
      ext,
      editorLanguage,
      badge,
      formatLabel: ext ? ext.toUpperCase() : title,
      kind: "code",
    };
  }
  return {
    title: title || "Untitled",
    ext,
    editorLanguage: null,
    badge: ext || "txt",
    formatLabel: "Plain Text",
    kind: "text",
  };
}

function buildFontStack(primary: string, secondary: string, fallbacks: readonly string[]): string {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const raw of [primary, secondary, ...fallbacks]) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push(clean);
  }
  return ordered.join(", ");
}

export function isTabSoftWrapped(tab: DocumentTab | null): boolean {
  if (!tab) return defaultSoftWrapSignal();
  if (tab.softWrapOverride !== null) return tab.softWrapOverride;
  if (tab.readOnlyStream && tab.streamReason === "long_line") return true;
  return tab.kind === "markdown" ? markdownSoftWrapSignal() : defaultSoftWrapSignal();
}

export const tabs = () => tabsSignal();
export const activeTabId = () => activeTabIdSignal();
export const themePreference = () => themePrefSignal();
export const latinFont = () => latinFontSignal();
export const cjkFont = () => cjkFontSignal();
export const composedMonoFont = () =>
  buildFontStack(latinFontSignal(), cjkFontSignal(), ["Consolas", "Microsoft YaHei UI"]);
export const composedProseFont = () =>
  buildFontStack(latinFontSignal(), cjkFontSignal(), ["Segoe UI Variable", "Microsoft YaHei UI"]);
export const fontWeight = () => fontWeightSignal();
export const editorFontSize = () => editorFontSizeSignal();
export const lineHeightRatio = () => lineHeightRatioSignal();
export const editorLineHeight = () => Math.max(16, Math.round(editorFontSizeSignal() * lineHeightRatioSignal()));
export const defaultEditorLineHeight = () =>
  Math.max(16, Math.round(DEFAULT_APPEARANCE.fontSize * lineHeightRatioSignal()));

/** Byte threshold above which font zoom/scale is disabled to avoid large-file stutters. */
export const LARGE_ZOOM_DISABLED_BYTES = 512 * 1024;

export function isZoomDisabledForTab(tab: DocumentTab | null | undefined): boolean {
  if (!tab) return false;
  return (
    tab.readOnlyStream ||
    tab.sizeBytes >= LARGE_ZOOM_DISABLED_BYTES ||
    tab.content.length >= LARGE_ZOOM_DISABLED_BYTES
  );
}

export const isActiveTabZoomDisabled = (): boolean => isZoomDisabledForTab(activeTab());
export const markdownSoftWrap = () => markdownSoftWrapSignal();
export const defaultSoftWrap = () => defaultSoftWrapSignal();
export const hotExit = () => hotExitSignal();
export const markdownWidth = () => markdownWidthSignal();
export const markdownMaxWidthPx = (): number | undefined => {
  const mode = markdownWidthSignal();
  if (mode === "narrow") return 860;
  if (mode === "wide") return 1080;
  return undefined;
};
export const softWrap = () => isTabSoftWrapped(activeTab());
export const systemFontFamilies = () => systemFontFamiliesSignal();
export const settingsOpen = () => settingsOpenSignal();
export const findOpen = () => findOpenSignal();
export const findReplaceOpen = () => findReplaceOpenSignal();
export const findQuery = () => findQuerySignal();
export const replaceQuery = () => replaceQuerySignal();
export const findCaseSensitive = () => findCaseSensitiveSignal();
export const findWholeWord = () => findWholeWordSignal();
export const findRegex = () => findRegexSignal();
export const findResult = () => findResultSignal();
export const largeSearchMatchLine = () => largeSearchMatchLineSignal();
export const gotoOpen = () => gotoOpenSignal();
export const commandPaletteOpen = () => commandPaletteOpenSignal();
export const confirmPrompt = () => confirmPromptSignal();
export const statusNotice = () => statusNoticeSignal();
export const statusToast = () => statusToastSignal();
export const shellRegistered = () => shellRegisteredSignal();

export function currentEditorSearch(): EditorSearch | null {
  if (!findOpenSignal()) return null;
  const query = findQuerySignal();
  if (!query) return null;
  return {
    query,
    caseSensitive: findCaseSensitiveSignal(),
    wholeWord: findWholeWordSignal(),
    regex: findRegexSignal(),
  };
}

export function activeTab(): DocumentTab | null {
  const id = activeTabIdSignal();
  if (!id) return null;
  return tabsSignal().find((t) => t.id === id) ?? null;
}

export function setStatusNotice(message: string | null) {
  statusNoticeSignal.set(message);
}

/** Shows a brief, non-blocking confirmation message in the bottom status bar. */
export function showToast(message: string) {
  statusToastSignal.set(message);
  if (toastTimer) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    statusToastSignal.set(null);
    toastTimer = null;
  }, 2200);
}

/** Creates a new `Untitled-N` temporary tab and activates it. */
export function newUntitledTab(): DocumentTab {
  const seq = nextUntitledSeq++;
  const tab: DocumentTab = {
    id: nextId(),
    title: `Untitled-${seq}`,
    path: null,
    ext: "txt",
    editorLanguage: null,
    badge: "txt",
    formatLabel: "Plain Text",
    kind: "text",
    viewMode: "edit",
    hasEnteredEdit: true,
    encoding: "UTF-8",
    lineEnding: "CRLF",
    indent: "2 Spaces",
    sizeBytes: 0,
    mtimeMs: 0,
    content: "",
    savedContent: "",
    dirty: false,
    readOnlyStream: false,
    streamReason: "",
    softWrapOverride: null,
    totalLines: 1,
    largeTopLine: 0,
    largeRevision: 0,
    cursorLine: 1,
    cursorCol: 1,
    diagnostics: [],
    diagnosticMessage: null,
    diagnosticLine: null,
  };
  tabsSignal.update((list) => [...list, tab]);
  activeTabIdSignal.set(tab.id);
  scheduleSessionSave();
  return tab;
}

async function initLargeStreamSession(tabId: string, path: string, encoding: string) {
  try {
    const session = await LargeFileSession.open(path, encoding);
    const meta = await session.meta();
    if (!tabsSignal().some((t) => t.id === tabId)) {
      session.dispose();
      return;
    }
    largeSessions.get(tabId)?.dispose();
    largeSessions.set(tabId, session);
    tabsSignal.update((list) =>
      list.map((t) => {
        if (t.id !== tabId) return t;
        const clampedTop = Math.max(0, Math.min(Math.max(0, meta.totalLines - 1), t.largeTopLine));
        return {
          ...t,
          totalLines: meta.totalLines,
          sizeBytes: meta.sizeBytes,
          mtimeMs: meta.mtimeMs,
          encoding: meta.encoding,
          lineEnding: meta.lineEnding === "LF" ? "LF" : "CRLF",
          largeTopLine: clampedTop,
          cursorLine: clampedTop > 0 ? clampedTop + 1 : t.cursorLine,
          largeRevision: t.largeRevision + 1,
        };
      }),
    );
  } catch (err) {
    statusNoticeSignal.set(String(err));
  }
}

/** Opens a local file from disk (switching automatically to `mmap` stream when over threshold). */
export async function openFileTab(
  rawPath: string,
  preferredEncoding?: string,
): Promise<DocumentTab | null> {
  const resolvedList = await Promise.resolve(FileUtils.resolvePaths([rawPath], null));
  const resolved = resolvedList[0] ?? normalizeFileUri(rawPath);
  const existing = tabsSignal().find(
    (t) => t.path !== null && t.path.toLowerCase() === resolved.toLowerCase(),
  );
  if (existing && !preferredEncoding) {
    activeTabIdSignal.set(existing.id);
    return existing;
  }

  let content = "";
  let encoding = preferredEncoding ?? "UTF-8";
  let lineEnding: "CRLF" | "LF" = "CRLF";
  let indent = "2 Spaces";
  let sizeBytes = 0;
  let mtimeMs = 0;
  let readOnlyStream = false;
  let streamReason: "" | "size" | "long_line" = "";

  try {
    const loaded = await Promise.resolve(
      FileIo.readDocument(resolved, preferredEncoding ?? null),
    );
    content = loaded.content;
    encoding = loaded.encoding;
    lineEnding = loaded.lineEnding === "LF" ? "LF" : "CRLF";
    indent = loaded.indent;
    sizeBytes = loaded.sizeBytes;
    mtimeMs = loaded.mtimeMs;
    readOnlyStream = Boolean(loaded.overThreshold);
    streamReason = readOnlyStream
      ? loaded.streamReason === "long_line"
        ? "long_line"
        : "size"
      : "";
    statusNoticeSignal.set(null);
  } catch (err) {
    statusNoticeSignal.set(String(err));
    return existing ?? null;
  }

  if (existing) {
    tabsSignal.update((list) =>
      list.map((t) =>
        t.id === existing.id
          ? {
              ...t,
              content,
              savedContent: content,
              encoding,
              lineEnding,
              indent,
              sizeBytes,
              mtimeMs,
              dirty: false,
              readOnlyStream,
              streamReason,
              diagnostics: [],
              diagnosticMessage: null,
              diagnosticLine: null,
            }
          : t,
      ),
    );
    if (readOnlyStream) {
      await initLargeStreamSession(existing.id, resolved, encoding);
    } else {
      largeSessions.get(existing.id)?.dispose();
      largeSessions.delete(existing.id);
      editorRefs.get(existing.id)?.setValue(content);
    }
    activateTabId(existing.id);
    scheduleSessionSave();
    return existing;
  }

  const meta = classifyPath(resolved);
  const tabId = nextId();
  const tab: DocumentTab = {
    id: tabId,
    title: meta.title,
    path: resolved,
    ext: meta.ext,
    editorLanguage: meta.editorLanguage,
    badge: meta.badge,
    formatLabel: meta.formatLabel,
    kind: meta.kind,
    viewMode: !readOnlyStream && meta.kind === "markdown" ? "read" : "edit",
    hasEnteredEdit: !(!readOnlyStream && meta.kind === "markdown"),
    encoding,
    lineEnding,
    indent,
    sizeBytes,
    mtimeMs,
    content,
    savedContent: content,
    dirty: false,
    readOnlyStream,
    streamReason,
    softWrapOverride: null,
    totalLines: 1,
    largeTopLine: 0,
    largeRevision: 0,
    cursorLine: 1,
    cursorCol: 1,
    diagnostics: [],
    diagnosticMessage: null,
    diagnosticLine: null,
  };

  const current = tabsSignal();
  if (current.length === 1 && current[0].path === null && !current[0].dirty && current[0].content === "") {
    tabsSignal.set([tab]);
  } else {
    tabsSignal.update((list) => [...list, tab]);
  }
  activateTabId(tab.id);

  if (readOnlyStream) {
    await initLargeStreamSession(tabId, resolved, encoding);
  }
  scheduleSessionSave();
  return tab;
}

export async function openFiles(paths: readonly string[]) {
  for (const path of paths) {
    if (path.trim().length > 0) {
      await openFileTab(path);
    }
  }
}

/** Deduplicates identical external open requests fired simultaneously by OS + Named Pipe. */
export async function openExternalLaunch(rawPaths: readonly string[], cwd: string | null) {
  const resolved = await Promise.resolve(FileUtils.resolvePaths([...rawPaths], cwd));
  if (resolved.length === 0) return;

  const key = resolved.map((p) => p.toLowerCase()).sort().join("|");
  const now = Date.now();
  if (key === lastExternalKey && now - lastExternalAt < 500) {
    return;
  }
  lastExternalKey = key;
  lastExternalAt = now;
  await openFiles(resolved);
}

export async function openFilesViaDialog() {
  const picked = await FileIo.pickOpenFiles();
  if (picked.length > 0) {
    openFiles(picked);
  }
}

/** Checks open clean files on disk and hot-reloads any modified externally. */
export async function checkExternalFileChanges() {
  const cleanDiskTabs = tabsSignal().filter((t) => t.path !== null && !t.dirty);
  if (cleanDiskTabs.length === 0) return;

  let stats;
  try {
    stats = await Promise.resolve(
      FileIo.statFiles(cleanDiskTabs.map((t) => t.path as string)),
    );
  } catch {
    return;
  }

  let reloadedAny = false;
  for (const stat of stats) {
    if (!stat.exists) continue;
    const tab = tabsSignal().find(
      (t) =>
        !t.dirty &&
        t.path !== null &&
        t.path.toLowerCase() === stat.path.toLowerCase(),
    );
    if (!tab) continue;

    const changed =
      stat.sizeBytes !== tab.sizeBytes || Math.abs(stat.mtimeMs - tab.mtimeMs) >= 1;
    if (!changed) continue;

    if (tab.readOnlyStream) {
      const session = largeSessions.get(tab.id);
      if (session) {
        try {
          const meta = await session.refresh(tab.encoding);
          tabsSignal.update((list) =>
            list.map((t) =>
              t.id === tab.id
                ? {
                    ...t,
                    totalLines: meta.totalLines,
                    sizeBytes: meta.sizeBytes,
                    mtimeMs: meta.mtimeMs,
                    largeRevision: t.largeRevision + 1,
                  }
                : t,
            ),
          );
          reloadedAny = true;
        } catch {
          // Skip transient lock while external writer finishes flushing.
        }
      }
      continue;
    }

    try {
      const loaded = await Promise.resolve(
        FileIo.readDocument(tab.path as string, tab.encoding),
      );
      if (loaded.overThreshold) {
        tabsSignal.update((list) =>
          list.map((t) =>
            t.id === tab.id
              ? {
                  ...t,
                  readOnlyStream: true,
                  content: "",
                  savedContent: "",
                  dirty: false,
                  sizeBytes: loaded.sizeBytes,
                  mtimeMs: loaded.mtimeMs,
                }
              : t,
          ),
        );
        void initLargeStreamSession(tab.id, tab.path as string, loaded.encoding);
      } else if (loaded.content !== tab.savedContent) {
        tabsSignal.update((list) =>
          list.map((t) =>
            t.id === tab.id
              ? {
                  ...t,
                  content: loaded.content,
                  savedContent: loaded.content,
                  sizeBytes: loaded.sizeBytes,
                  mtimeMs: loaded.mtimeMs,
                  dirty: false,
                  diagnostics: [],
                  diagnosticMessage: null,
                  diagnosticLine: null,
                }
              : t,
          ),
        );
        editorRefs.get(tab.id)?.setValue(loaded.content);
      } else {
        tabsSignal.update((list) =>
          list.map((t) =>
            t.id === tab.id
              ? { ...t, sizeBytes: loaded.sizeBytes, mtimeMs: loaded.mtimeMs }
              : t,
          ),
        );
      }
      reloadedAny = true;
    } catch {
      // Ignore transient lock during external write.
    }
  }

  if (reloadedAny) {
    showToast("检测到外部修改，已自动刷新");
  }
}

const HEAVY_EDITOR_UNMOUNT_BYTES = 256 * 1024;

function activateTabId(nextId: string | null) {
  const prevId = activeTabIdSignal();
  if (prevId && prevId !== nextId) {
    const prevTab = tabsSignal().find((t) => t.id === prevId);
    if (prevTab && (prevTab.sizeBytes >= HEAVY_EDITOR_UNMOUNT_BYTES || prevTab.content.length >= HEAVY_EDITOR_UNMOUNT_BYTES)) {
      editorRefs.delete(prevId);
    }
  }
  activeTabIdSignal.set(nextId);
  if (prevId !== nextId) {
    scheduleSessionSave();
  }
}

export function selectTab(id: string) {
  if (tabsSignal().some((t) => t.id === id)) {
    activateTabId(id);
  }
}

export function scrollLargeFile(tabId: string, nextTopLine: number) {
  let changed = false;
  tabsSignal.update((list) =>
    list.map((t) => {
      if (t.id !== tabId) return t;
      const clamped = Math.max(0, Math.min(Math.max(0, t.totalLines - 1), Math.floor(nextTopLine)));
      if (t.largeTopLine === clamped) return t;
      changed = true;
      return {
        ...t,
        largeTopLine: clamped,
        cursorLine: clamped + 1,
        cursorCol: 1,
      };
    }),
  );
  if (changed) {
    scheduleSessionSave();
  }
}

export function updateTabContent(id: string, value: string) {
  let changed = false;
  tabsSignal.update((list) =>
    list.map((t) => {
      if (t.id !== id) return t;
      const dirty = value !== t.savedContent;
      if (
        t.content === value &&
        t.dirty === dirty &&
        t.diagnostics.length === 0 &&
        t.diagnosticMessage === null
      ) {
        return t;
      }
      changed = true;
      return {
        ...t,
        content: value,
        sizeBytes: estimateTextBytes(value, t.lineEnding),
        dirty,
        diagnostics: [],
        diagnosticMessage: null,
        diagnosticLine: null,
      };
    }),
  );
  if (changed) {
    scheduleSessionSave();
  }
}

export function updateTabCursor(id: string, lineOneBased: number, colOneBased: number) {
  tabsSignal.update((list) =>
    list.map((t) =>
      t.id === id && (t.cursorLine !== lineOneBased || t.cursorCol !== colOneBased)
        ? { ...t, cursorLine: lineOneBased, cursorCol: colOneBased }
        : t,
    ),
  );
}

export function toggleTabLineEnding(id: string) {
  tabsSignal.update((list) =>
    list.map((t) => {
      if (t.id !== id || t.readOnlyStream) return t;
      const next: "CRLF" | "LF" = t.lineEnding === "CRLF" ? "LF" : "CRLF";
      return {
        ...t,
        lineEnding: next,
        sizeBytes: estimateTextBytes(t.content, next),
        dirty: t.path !== null || t.content.length > 0,
      };
    }),
  );
  scheduleSessionSave();
}

export function changeTabEncoding(id: string, encoding: string) {
  const tab = tabsSignal().find((t) => t.id === id);
  if (!tab) return;

  if (tab.readOnlyStream && tab.path) {
    void initLargeStreamSession(tab.id, tab.path, encoding);
    scheduleSessionSave();
    return;
  }

  if (tab.path && !tab.dirty) {
    void openFileTab(tab.path, encoding);
    return;
  }

  tabsSignal.update((list) =>
    list.map((t) =>
      t.id === id
        ? {
            ...t,
            encoding,
            dirty: t.path !== null || t.content.length > 0,
          }
        : t,
    ),
  );
  scheduleSessionSave();
}

/** Formats (`pretty` | `minify` | `toggle`) the active JSON/JSONC/XML buffer via Rust Formatter. */
export async function formatActiveDocument(mode: "pretty" | "minify" | "toggle") {
  const tab = activeTab();
  if (!tab) return;

  if (tab.readOnlyStream) {
    if (
      tab.streamReason === "long_line" &&
      tab.path &&
      tab.sizeBytes <= 15 * 1024 * 1024 &&
      (tab.kind === "json" || tab.kind === "xml") &&
      (mode === "pretty" || mode === "toggle")
    ) {
      try {
        const indentSpaces = tab.indent === "4 Spaces" ? 4 : 2;
        const outcome =
          tab.kind === "json"
            ? await Promise.resolve(
                Formatter.formatJsonFile(tab.path, "pretty", indentSpaces, tab.ext === "jsonc", tab.encoding),
              )
            : await Promise.resolve(
                Formatter.formatXmlFile(tab.path, "pretty", indentSpaces, tab.encoding),
              );
        if (!outcome.ok) {
          statusNoticeSignal.set(outcome.errorMessage ?? "语法错误");
          return;
        }
        largeSessions.get(tab.id)?.dispose();
        largeSessions.delete(tab.id);
        tabsSignal.update((list) =>
          list.map((t) =>
            t.id === tab.id
              ? {
                  ...t,
                  readOnlyStream: false,
                  streamReason: "",
                  content: outcome.text,
                  sizeBytes: estimateTextBytes(outcome.text, t.lineEnding),
                  dirty: true,
                  cursorLine: 1,
                  cursorCol: 1,
                  diagnostics: [],
                  diagnosticMessage: null,
                  diagnosticLine: null,
                }
              : t,
          ),
        );
        showToast("已美化展开并切换为可编辑模式");
        scheduleSessionSave();
      } catch (err) {
        statusNoticeSignal.set(String(err));
      }
    }
    return;
  }

  let text = tab.content;
  const ref = editorRefs.get(tab.id);
  if (ref) {
    try {
      text = await ref.value();
    } catch {
      text = tab.content;
    }
  }

  let targetKind = tab.kind;
  let updatedMeta: Partial<DocumentTab> = {};
  if (targetKind === "text" && tab.path === null) {
    const trimmed = text.trimStart();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      targetKind = "json";
      updatedMeta = {
        kind: "json",
        ext: "json",
        badge: "json",
        formatLabel: "JSON",
        editorLanguage: "json",
      };
    } else if (trimmed.startsWith("<")) {
      targetKind = "xml";
      updatedMeta = {
        kind: "xml",
        ext: "xml",
        badge: "xml",
        formatLabel: "XML",
        editorLanguage: "xml",
      };
    }
  }

  if (targetKind !== "json" && targetKind !== "xml") return;

  const indentSpaces = tab.indent === "4 Spaces" ? 4 : 2;
  const outcome =
    targetKind === "json"
      ? await Promise.resolve(Formatter.formatJson(text, mode, indentSpaces, tab.ext === "jsonc"))
      : await Promise.resolve(Formatter.formatXml(text, mode, indentSpaces));

  if (outcome.ok) {
    if (Object.keys(updatedMeta).length > 0) {
      tabsSignal.update((list) =>
        list.map((t) => (t.id === tab.id ? { ...t, ...updatedMeta } : t)),
      );
    }
    if (outcome.text !== text) {
      editorRefs.get(tab.id)?.setValue(outcome.text);
      updateTabContent(tab.id, outcome.text);
      showToast(outcome.text.includes("\n") ? "已切换为美化 (Pretty) 模式" : "已切换为紧凑 (Minify) 模式");
    } else {
      tabsSignal.update((list) =>
        list.map((t) =>
          t.id === tab.id
            ? { ...t, diagnostics: [], diagnosticMessage: null, diagnosticLine: null }
            : t,
        ),
      );
      if (Object.keys(updatedMeta).length > 0) {
        scheduleSessionSave();
      }
    }
    return;
  }

  const errLine = outcome.errorLine ?? 1;
  const errCol = outcome.errorColumn ?? 1;
  const message = outcome.errorMessage ?? "语法错误";
  const line0 = Math.max(0, errLine - 1);
  const col0 = Math.max(0, errCol - 1);
  const diag: EditorDiagnostic = {
    range: {
      start: { line: line0, column: col0 },
      end: { line: line0, column: col0 + 1 },
    },
    severity: "error",
    source: targetKind === "json" ? "JSON" : "XML",
    message,
  };

  tabsSignal.update((list) =>
    list.map((t) =>
      t.id === tab.id
        ? {
            ...t,
            ...updatedMeta,
            diagnostics: [diag],
            diagnosticMessage: message,
            diagnosticLine: errLine,
          }
        : t,
    ),
  );
  editorRefs.get(tab.id)?.revealPosition({ line: line0, column: col0 }, true);
}

/** Switches a Markdown tab in-place between `read` (TextView) and `edit` (Editor) modes. */
export async function toggleMarkdownViewMode(tabId?: string) {
  const targetId = tabId ?? activeTabIdSignal();
  if (!targetId) return;
  const tab = tabsSignal().find((t) => t.id === targetId);
  if (!tab || tab.kind !== "markdown" || tab.readOnlyStream) return;

  if (tab.viewMode === "edit") {
    let latest = tab.content;
    const ref = editorRefs.get(tab.id);
    if (ref) {
      try {
        latest = await ref.value();
      } catch {
        latest = tab.content;
      }
    }
    findOpenSignal.set(false);
    findReplaceOpenSignal.set(false);
    gotoOpenSignal.set(false);
    tabsSignal.update((list) =>
      list.map((t) =>
        t.id === tab.id
          ? {
              ...t,
              content: latest,
              dirty: latest !== t.savedContent,
              viewMode: "read",
            }
          : t,
      ),
    );
  } else {
    tabsSignal.update((list) =>
      list.map((t) => (t.id === tab.id ? { ...t, viewMode: "edit", hasEnteredEdit: true } : t)),
    );
    focusActiveEditor();
  }
  scheduleSessionSave();
}

export async function saveTab(id: string, forceSaveAs = false): Promise<boolean> {
  const tab = tabsSignal().find((t) => t.id === id);
  if (!tab || tab.readOnlyStream) return false;

  let latestContent = tab.content;
  const ref = editorRefs.get(id);
  if (ref) {
    try {
      latestContent = await ref.value();
    } catch {
      latestContent = tab.content;
    }
  }

  let targetPath = forceSaveAs ? null : tab.path;
  if (!targetPath) {
    const suggested = tab.path
      ? tab.title
      : tab.title.includes(".")
        ? tab.title
        : `${tab.title}.${tab.ext || "txt"}`;
    const parentDir =
      tab.path && tab.path.includes("\\")
        ? tab.path.slice(0, tab.path.lastIndexOf("\\"))
        : null;
    targetPath = await FileIo.pickSaveFile(suggested, parentDir);
    if (!targetPath) {
      return false;
    }
  }

  try {
    const saved = await Promise.resolve(
      FileIo.saveDocument(targetPath, latestContent, tab.encoding, tab.lineEnding),
    );
    const meta = classifyPath(saved.path);
    tabsSignal.update((list) =>
      list.map((t) =>
        t.id === id
          ? {
              ...t,
              path: saved.path,
              title: meta.title,
              ext: meta.ext,
              editorLanguage: meta.editorLanguage,
              badge: meta.badge,
              formatLabel: meta.formatLabel,
              kind: meta.kind,
              encoding: saved.encoding,
              lineEnding: saved.lineEnding === "LF" ? "LF" : "CRLF",
              sizeBytes: saved.sizeBytes,
              mtimeMs: saved.mtimeMs,
              content: latestContent,
              savedContent: latestContent,
              dirty: false,
            }
          : t,
      ),
    );
    statusNoticeSignal.set(null);
    void flushSessionSnapshot(false, false);
    return true;
  } catch (err) {
    statusNoticeSignal.set(String(err));
    return false;
  }
}

export function closeTab(id: string) {
  editorRefs.delete(id);
  markdownScrollHandlers.delete(id);
  largeSessions.get(id)?.dispose();
  largeSessions.delete(id);

  const list = tabsSignal();
  const idx = list.findIndex((t) => t.id === id);
  if (idx < 0) return;

  const nextList = list.filter((t) => t.id !== id);
  tabsSignal.set(nextList);

  if (activeTabIdSignal() === id) {
    if (nextList.length === 0) {
      activeTabIdSignal.set(null);
    } else {
      const nextIndex = Math.min(idx, nextList.length - 1);
      activeTabIdSignal.set(nextList[nextIndex].id);
    }
  }
  void flushSessionSnapshot(false, false);
}

/** Requests closing a tab, prompting for confirmation if the buffer has unsaved edits. */
export function requestCloseTab(id: string) {
  const tab = tabsSignal().find((t) => t.id === id);
  if (!tab) return;
  if (!tab.dirty) {
    closeTab(id);
    return;
  }
  activeTabIdSignal.set(id);
  confirmPromptSignal.set({
    mode: "close-tab",
    tabId: id,
    title: "文件已修改，是否保存更改？",
    description: `“${tab.title}” 有尚未保存的修改。`,
  });
}

/** Handles main window close requests with optional Notepad++-style Hot Exit snapshot. */
export async function requestCloseWindow(win: WindowRef | null) {
  if (hotExitSignal()) {
    await flushSessionSnapshot(true, false);
    win?.close();
    return;
  }
  const dirtyTabs = tabsSignal().filter((t) => t.dirty);
  if (dirtyTabs.length === 0) {
    await flushSessionSnapshot(false, false);
    win?.close();
    return;
  }
  pendingCloseWindow = win;
  activeTabIdSignal.set(dirtyTabs[0].id);
  const description =
    dirtyTabs.length === 1
      ? `“${dirtyTabs[0].title}” 有尚未保存的修改。`
      : `当前有 ${dirtyTabs.length} 个标签页包含未保存修改。`;
  confirmPromptSignal.set({
    mode: "close-window",
    tabId: dirtyTabs[0].id,
    title: "关闭前是否保存未保存的更改？",
    description,
  });
}

export async function resolveConfirmPrompt(choice: "save" | "discard" | "cancel") {
  const prompt = confirmPromptSignal();
  if (!prompt) return;

  if (choice === "cancel") {
    confirmPromptSignal.set(null);
    pendingCloseWindow = null;
    focusActiveEditor();
    return;
  }

  if (prompt.mode === "close-tab" && prompt.tabId) {
    const targetId = prompt.tabId;
    if (choice === "discard") {
      confirmPromptSignal.set(null);
      closeTab(targetId);
      return;
    }
    const ok = await saveTab(targetId);
    if (ok) {
      confirmPromptSignal.set(null);
      closeTab(targetId);
    }
    return;
  }

  if (prompt.mode === "close-window") {
    const win = pendingCloseWindow;
    if (choice === "discard") {
      confirmPromptSignal.set(null);
      pendingCloseWindow = null;
      await flushSessionSnapshot(false, true);
      win?.close();
      return;
    }
    const dirtyTabs = tabsSignal().filter((t) => t.dirty);
    for (const dirtyTab of dirtyTabs) {
      activeTabIdSignal.set(dirtyTab.id);
      const ok = await saveTab(dirtyTab.id);
      if (!ok) {
        return;
      }
    }
    confirmPromptSignal.set(null);
    pendingCloseWindow = null;
    await flushSessionSnapshot(false, false);
    win?.close();
  }
}

export function cycleTab(delta: 1 | -1) {
  const list = tabsSignal();
  if (list.length <= 1) return;
  const currentId = activeTabIdSignal();
  const idx = list.findIndex((t) => t.id === currentId);
  const currentIdx = idx >= 0 ? idx : 0;
  const nextIdx = (currentIdx + delta + list.length) % list.length;
  activateTabId(list[nextIdx].id);
}

export function moveTab(fromId: string, toId: string) {
  if (fromId === toId) return;
  tabsSignal.update((list) => {
    const fromIdx = list.findIndex((t) => t.id === fromId);
    const toIdx = list.findIndex((t) => t.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return list;
    const copy = [...list];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    return copy;
  });
  scheduleSessionSave();
}

export function toggleSoftWrap(tabId?: string) {
  const targetId = tabId ?? activeTabIdSignal();
  if (!targetId) return;
  tabsSignal.update((list) =>
    list.map((t) => {
      if (t.id !== targetId) return t;
      const next = !isTabSoftWrapped(t);
      return { ...t, softWrapOverride: next };
    }),
  );
  scheduleSessionSave();
}

const LARGE_ZOOM_NOTICE_COOLDOWN_MS = 1500;
let wheelZoomAccum = 0;
let lastWheelZoomAt = 0;
let lastLargeZoomNoticeAt = 0;

function notifyLargeZoomDisabled() {
  const now = Date.now();
  if (now - lastLargeZoomNoticeAt >= LARGE_ZOOM_NOTICE_COOLDOWN_MS) {
    lastLargeZoomNoticeAt = now;
    showToast("大文件已禁用字体缩放");
  }
}

export function adjustFontSize(delta: number, options?: { fromSettings?: boolean }) {
  if (!options?.fromSettings && isActiveTabZoomDisabled()) {
    notifyLargeZoomDisabled();
    return;
  }

  if (delta === 0) {
    editorFontSizeSignal.set(DEFAULT_APPEARANCE.fontSize);
  } else {
    const step = Math.trunc(delta);
    if (step !== 0) {
      editorFontSizeSignal.update((size) => Math.max(10, Math.min(26, size + step)));
    }
  }
  persistAppearanceSettings();
}

/** Handles `Ctrl + Wheel` zooming in lockstep with `Ctrl + +/-` (`10..26 pt`); ignores large files. */
export function handleZoomWheel(event: {
  delta: { x: number; y: number };
  deltaMode: "points" | "lines";
  modifiers: { control: boolean };
}): boolean {
  if (!event.modifiers.control) return false;
  if (isActiveTabZoomDisabled()) {
    wheelZoomAccum = 0;
    if (event.delta.y !== 0) {
      notifyLargeZoomDisabled();
    }
    return true;
  }
  const dy = event.delta.y;
  if (dy === 0) return true;

  const now = Date.now();
  if (
    now - lastWheelZoomAt > 350 ||
    (wheelZoomAccum !== 0 && Math.sign(wheelZoomAccum) !== Math.sign(dy))
  ) {
    wheelZoomAccum = 0;
  }
  lastWheelZoomAt = now;

  let steps = 0;
  if (event.deltaMode === "lines") {
    steps = dy < 0 ? 1 : -1;
  } else {
    wheelZoomAccum += dy;
    const stepPoints = 48;
    while (Math.abs(wheelZoomAccum) >= stepPoints) {
      steps += wheelZoomAccum < 0 ? 1 : -1;
      wheelZoomAccum += wheelZoomAccum < 0 ? stepPoints : -stepPoints;
    }
  }

  if (steps !== 0) {
    adjustFontSize(steps);
    const size = editorFontSizeSignal();
    const pct = Math.round((size / DEFAULT_APPEARANCE.fontSize) * 100);
    showToast(`缩放 ${pct}% (${size} pt)`);
  }
  return true;
}

export async function openFindBar(withReplace: boolean) {
  const tab = activeTab();
  if (!tab) return;
  if (!tab.readOnlyStream && tab.kind === "markdown" && tab.viewMode === "read") {
    await toggleMarkdownViewMode(tab.id);
  }
  commandPaletteOpenSignal.set(false);
  settingsOpenSignal.set(false);
  gotoOpenSignal.set(false);
  findOpenSignal.set(true);
  findReplaceOpenSignal.set(!tab.readOnlyStream && withReplace);
  if (!tab.readOnlyStream) {
    const editor = activeEditor();
    if (editor) {
      try {
        const selected = await editor.selectedText();
        if (selected && !selected.includes("\n") && selected.length <= 120) {
          findQuerySignal.set(selected);
        }
      } catch {
        // Ignore if editor has not been laid out yet.
      }
    }
  } else {
    void runLargeSearch();
  }
}

export function closeFindBar() {
  findOpenSignal.set(false);
  findReplaceOpenSignal.set(false);
  largeSearchMatchLineSignal.set(null);
  focusActiveEditor();
}

export function toggleFindReplaceRow() {
  if (activeTab()?.readOnlyStream) return;
  findReplaceOpenSignal.update((v) => !v);
}

export function setFindQuery(query: string) {
  findQuerySignal.set(query);
  if (activeTab()?.readOnlyStream) {
    void runLargeSearch();
  }
}

export function setReplaceQuery(query: string) {
  replaceQuerySignal.set(query);
}

export function toggleFindCaseSensitive() {
  findCaseSensitiveSignal.update((v) => !v);
  if (activeTab()?.readOnlyStream) void runLargeSearch();
}

export function toggleFindWholeWord() {
  findWholeWordSignal.update((v) => !v);
  if (activeTab()?.readOnlyStream) void runLargeSearch();
}

export function toggleFindRegex() {
  findRegexSignal.update((v) => !v);
  if (activeTab()?.readOnlyStream) void runLargeSearch();
}

export function setFindResult(result: EditorSearchResult) {
  findResultSignal.set(result);
}

export async function runLargeSearch() {
  const tab = activeTab();
  if (!tab || !tab.readOnlyStream) return;
  const session = largeSessions.get(tab.id);
  if (!session) return;

  const query = findQuerySignal();
  if (!query) {
    largeSearchMatchLineSignal.set(null);
    findResultSignal.set({ count: 0 });
    return;
  }

  const summary = await session.search(
    query,
    findCaseSensitiveSignal(),
    findWholeWordSignal(),
    findRegexSignal(),
  );
  findResultSignal.set({
    count: summary.totalMatches,
    current: summary.totalMatches > 0 ? 0 : null,
    error: summary.error,
  });
  if (summary.firstLine != null) {
    largeSearchMatchLineSignal.set(summary.firstLine);
    scrollLargeFile(tab.id, summary.firstLine);
  } else {
    largeSearchMatchLineSignal.set(null);
  }
}

export function findNextMatch() {
  const tab = activeTab();
  if (tab?.readOnlyStream) {
    const session = largeSessions.get(tab.id);
    if (session) {
      void session.findNext(largeSearchMatchLineSignal() ?? tab.largeTopLine).then((hit) => {
        if (!hit) return;
        largeSearchMatchLineSignal.set(hit.line);
        findResultSignal.set({ count: hit.totalMatches, current: hit.matchIndex });
        scrollLargeFile(tab.id, hit.line);
      });
    }
    return;
  }
  activeEditor()?.run("findNext");
}

export function findPreviousMatch() {
  const tab = activeTab();
  if (tab?.readOnlyStream) {
    const session = largeSessions.get(tab.id);
    if (session) {
      void session.findPrev(largeSearchMatchLineSignal() ?? tab.largeTopLine).then((hit) => {
        if (!hit) return;
        largeSearchMatchLineSignal.set(hit.line);
        findResultSignal.set({ count: hit.totalMatches, current: hit.matchIndex });
        scrollLargeFile(tab.id, hit.line);
      });
    }
    return;
  }
  activeEditor()?.run("findPrevious");
}

export function replaceCurrentMatch() {
  const editor = activeEditor();
  if (!editor || activeTab()?.readOnlyStream) return;
  editor.replace(replaceQuerySignal());
}

export async function replaceAllMatches() {
  const editor = activeEditor();
  if (!editor || activeTab()?.readOnlyStream) return;
  await editor.replaceAll(replaceQuerySignal());
}

export function openGotoLine() {
  const tab = activeTab();
  if (!tab) return;
  if (!tab.readOnlyStream && tab.kind === "markdown" && tab.viewMode === "read") {
    tabsSignal.update((list) =>
      list.map((t) => (t.id === tab.id ? { ...t, viewMode: "edit", hasEnteredEdit: true } : t)),
    );
  }
  commandPaletteOpenSignal.set(false);
  findOpenSignal.set(false);
  gotoOpenSignal.set(true);
}

export function closeGotoLine() {
  gotoOpenSignal.set(false);
  focusActiveEditor();
}

export function jumpToLine(oneBasedLine: number) {
  const tab = activeTab();
  if (!tab || !Number.isFinite(oneBasedLine)) return;
  const target = Math.max(0, Math.floor(oneBasedLine) - 1);
  if (tab.readOnlyStream) {
    scrollLargeFile(tab.id, target);
    gotoOpenSignal.set(false);
    return;
  }
  const editor = activeEditor();
  if (!editor) return;
  editor.goToLine(target);
  gotoOpenSignal.set(false);
  editor.focus();
}

export function openCommandPalette() {
  findOpenSignal.set(false);
  gotoOpenSignal.set(false);
  settingsOpenSignal.set(false);
  void refreshShellRegistrationState();
  commandPaletteOpenSignal.set(true);
}

export function closeCommandPalette() {
  commandPaletteOpenSignal.set(false);
  focusActiveEditor();
}

export async function loadSystemFontFamilies() {
  if (systemFontsLoaded) return;
  try {
    const list = await Promise.resolve(SystemFonts.listFamilies());
    if (Array.isArray(list) && list.length > 0) {
      systemFontFamiliesSignal.set(list);
      systemFontsLoaded = true;
    }
  } catch {
    // Keep recommended presets when native font enumeration is unavailable.
  }
}

export function openSettings() {
  findOpenSignal.set(false);
  gotoOpenSignal.set(false);
  commandPaletteOpenSignal.set(false);
  void loadSystemFontFamilies();
  void refreshShellRegistrationState();
  settingsOpenSignal.set(true);
}

export function closeSettings() {
  settingsOpenSignal.set(false);
  focusActiveEditor();
}

export function toggleSettings() {
  if (settingsOpenSignal()) {
    closeSettings();
  } else {
    openSettings();
  }
}

function currentAppearanceSnapshot(): AppearanceSettings {
  return {
    theme: themePrefSignal(),
    latinFont: latinFontSignal(),
    cjkFont: cjkFontSignal(),
    fontWeight: fontWeightSignal(),
    fontSize: editorFontSizeSignal(),
    lineHeightRatio: lineHeightRatioSignal(),
    markdownSoftWrap: markdownSoftWrapSignal(),
    defaultSoftWrap: defaultSoftWrapSignal(),
    markdownWidth: markdownWidthSignal(),
    hotExit: hotExitSignal(),
  };
}

function persistAppearanceSettings() {
  const snapshot = currentAppearanceSnapshot();
  Storage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(snapshot)).catch(() => {});
  Storage.setItem(THEME_STORAGE_KEY, snapshot.theme).catch(() => {});
}

export function updateAppearance(partial: Partial<AppearanceSettings>) {
  if (partial.theme !== undefined) {
    themePrefSignal.set(partial.theme);
    setColorScheme(partial.theme);
  }
  if (partial.latinFont !== undefined) {
    const clean = partial.latinFont.trim();
    if (clean) latinFontSignal.set(clean);
  }
  if (partial.cjkFont !== undefined) {
    const clean = partial.cjkFont.trim();
    if (clean) cjkFontSignal.set(clean);
  }
  if (partial.fontWeight !== undefined) {
    fontWeightSignal.set(partial.fontWeight);
  }
  if (partial.fontSize !== undefined && Number.isFinite(partial.fontSize)) {
    editorFontSizeSignal.set(Math.max(10, Math.min(26, Math.round(partial.fontSize))));
  }
  if (partial.lineHeightRatio !== undefined && Number.isFinite(partial.lineHeightRatio)) {
    lineHeightRatioSignal.set(partial.lineHeightRatio);
  }
  if (partial.markdownSoftWrap !== undefined) {
    markdownSoftWrapSignal.set(partial.markdownSoftWrap);
  }
  if (partial.defaultSoftWrap !== undefined) {
    defaultSoftWrapSignal.set(partial.defaultSoftWrap);
  }
  if (partial.markdownWidth !== undefined) {
    markdownWidthSignal.set(partial.markdownWidth);
  }
  if (partial.hotExit !== undefined) {
    hotExitSignal.set(partial.hotExit);
  }
  persistAppearanceSettings();
}

export function resetAppearanceSettings() {
  updateAppearance(DEFAULT_APPEARANCE);
  showToast("已恢复默认外观设置");
}

export async function refreshShellRegistrationState() {
  try {
    const registered = await Promise.resolve(WinShell.isRegistered());
    shellRegisteredSignal.set(Boolean(registered));
  } catch {
    shellRegisteredSignal.set(false);
  }
}

export async function registerWindowsShell() {
  try {
    const msg = await Promise.resolve(WinShell.registerIntegration(null));
    shellRegisteredSignal.set(true);
    showToast(msg);
  } catch (err) {
    statusNoticeSignal.set(String(err));
  }
}

export async function unregisterWindowsShell() {
  try {
    const msg = await Promise.resolve(WinShell.unregisterIntegration());
    shellRegisteredSignal.set(false);
    showToast(msg);
  } catch (err) {
    statusNoticeSignal.set(String(err));
  }
}

export function toggleColorScheme() {
  const next: "light" | "dark" = colorScheme() === "dark" ? "light" : "dark";
  themePrefSignal.set(next);
  setColorScheme(next);
  persistAppearanceSettings();
}

export async function restoreThemePreference() {
  // Always ensure light mode on cold startup before reading optional saved preferences.
  themePrefSignal.set(DEFAULT_APPEARANCE.theme);
  setColorScheme(DEFAULT_APPEARANCE.theme);

  try {
    const raw = await Storage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
      if (parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system") {
        themePrefSignal.set(parsed.theme);
        setColorScheme(parsed.theme);
      }
      if (typeof parsed.latinFont === "string" && parsed.latinFont.trim()) {
        latinFontSignal.set(parsed.latinFont.trim());
      }
      if (typeof parsed.cjkFont === "string" && parsed.cjkFont.trim()) {
        cjkFontSignal.set(parsed.cjkFont.trim());
      }
      if (
        parsed.fontWeight === "300" ||
        parsed.fontWeight === "400" ||
        parsed.fontWeight === "500" ||
        parsed.fontWeight === "600"
      ) {
        fontWeightSignal.set(parsed.fontWeight);
      }
      if (typeof parsed.fontSize === "number" && Number.isFinite(parsed.fontSize)) {
        editorFontSizeSignal.set(Math.max(10, Math.min(26, Math.round(parsed.fontSize))));
      }
      if (typeof parsed.lineHeightRatio === "number" && Number.isFinite(parsed.lineHeightRatio)) {
        lineHeightRatioSignal.set(parsed.lineHeightRatio);
      }
      if (typeof parsed.markdownSoftWrap === "boolean") {
        markdownSoftWrapSignal.set(parsed.markdownSoftWrap);
      }
      if (typeof parsed.defaultSoftWrap === "boolean") {
        defaultSoftWrapSignal.set(parsed.defaultSoftWrap);
      }
      if (
        parsed.markdownWidth === "narrow" ||
        parsed.markdownWidth === "wide" ||
        parsed.markdownWidth === "fluid"
      ) {
        markdownWidthSignal.set(parsed.markdownWidth);
      }
      if (typeof parsed.hotExit === "boolean") {
        hotExitSignal.set(parsed.hotExit);
      }
      return;
    }

    const saved = await Storage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") {
      themePrefSignal.set(saved);
      setColorScheme(saved);
    }
  } catch {
    // Keep default light appearance when storage is unavailable.
  }
}

export const restoreAppearanceSettings = restoreThemePreference;

function normalizeFileUri(input: string): string {
  const trimmed = input.trim();
  if (!trimmed.startsWith("file://")) return trimmed;
  let rest = trimmed.slice("file://".length);
  if (rest.startsWith("/") && rest.length >= 3 && rest[2] === ":") {
    rest = rest.slice(1);
  }
  try {
    return decodeURIComponent(rest).replace(/\//g, "\\");
  } catch {
    return rest.replace(/\//g, "\\");
  }
}
