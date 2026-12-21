/** Top-level workspace tabs, in the same order as the main navigation. */
export const WORKSPACE_TABS = [
  "today",
  "schedule",
  "tasks",
  "exams",
  "reviews",
  "planning",
  "subjects",
  "history",
  "settings",
] as const;

export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

export type Shortcut =
  | { type: "capture" }
  | { type: "tab"; page: WorkspaceTab }
  | { type: "focus" }
  | { type: "help" };

export type ModalLayer = "none" | "capture" | "help" | "focus";

export type KeyLike = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
};

const TAB_BY_KEY: Record<string, WorkspaceTab> = Object.fromEntries(
  WORKSPACE_TABS.map((page, index) => [String(index + 1), page]),
);

type TypingNode = {
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
};

/** True when a shortcut would steal a key from a field the user is editing. */
export function isTypingTarget(target: EventTarget | TypingNode | null) {
  if (!target || typeof target !== "object") return false;
  const node = target as TypingNode;
  if (node.isContentEditable) return true;
  if (typeof node.closest !== "function") return false;
  return Boolean(
    node.closest(
      "input, textarea, select, [contenteditable='true'], [contenteditable='']",
    ),
  );
}

/**
 * Map a keydown to an app shortcut.
 * Modifier chords other than Ctrl/Cmd+K are left to the browser or OS.
 */
export function shortcutFromEvent(
  event: KeyLike,
  ctx: {
    typing: boolean;
    timerRunning: boolean;
    layer: ModalLayer;
  },
): Shortcut | null {
  if (event.isComposing || event.repeat || event.altKey) return null;

  const command = event.metaKey || event.ctrlKey;
  if (command) {
    if (event.shiftKey || event.key.toLowerCase() !== "k") return null;
    if (ctx.typing) return null;
    return { type: "capture" };
  }

  if (ctx.typing) return null;

  if (event.key === "?" || (event.shiftKey && event.key === "/")) {
    return { type: "help" };
  }
  if (event.shiftKey) return null;

  if (ctx.layer === "capture" || ctx.layer === "help") return null;

  if (event.key.toLowerCase() === "n") return { type: "capture" };
  if (ctx.layer === "focus") return null;

  const page = TAB_BY_KEY[event.key];
  if (page) return { type: "tab", page };
  if (event.key.toLowerCase() === "f" && ctx.timerRunning) return { type: "focus" };
  return null;
}
