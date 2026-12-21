import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { WORKSPACE_TABS } from "../lib/shortcuts";

const TAB_NAMES: Record<(typeof WORKSPACE_TABS)[number], string> = {
  today: "今天",
  schedule: "日程",
  tasks: "任務池",
  exams: "考試",
  reviews: "複習",
  planning: "本週安排",
  subjects: "科目",
  history: "紀錄",
  settings: "日常設定",
};

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    close.current?.focus();
  }, []);

  useEffect(() => {
    const root = sheet.current;
    if (!root) return;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const nodes = [
        ...root.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href]",
        ),
      ];
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !root.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !root.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", trap, true);
    return () => window.removeEventListener("keydown", trap, true);
  }, []);

  const rows: [string, string][] = [
    ["N", "開啟快速記下"],
    ["Ctrl + K 或 ⌘ K", "開啟快速記下"],
    [
      "1 – 9",
      WORKSPACE_TABS.map((tab, index) => `${index + 1} ${TAB_NAMES[tab]}`).join(
        " · ",
      ),
    ],
    ["F", "計時進行中時，進入專注模式"],
    ["?", "開啟或關閉這個說明"],
    ["Esc", "關閉視窗。不會停止正在進行的計時"],
  ];

  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={sheet}
        className="sheet shortcut-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-help-heading"
      >
        <div className="sheet-heading">
          <div>
            <p className="muted">只在沒有輸入文字時生效</p>
            <h2 id="shortcut-help-heading">鍵盤快捷鍵</h2>
          </div>
          <button
            ref={close}
            type="button"
            className="icon-button"
            aria-label="關閉鍵盤快捷鍵"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <dl className="shortcut-list">
          {rows.map(([keys, meaning]) => (
            <div key={keys}>
              <dt>
                <kbd>{keys}</kbd>
              </dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
        <p className="hint">輸入文字時，這些按鍵會留給欄位本身。</p>
      </div>
    </div>
  );
}
