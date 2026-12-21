import { X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { useUI } from "../lib/context";
import {
  ESTIMATE_PRESETS,
  parseEstimate,
  quickCaptureBody,
  topicsForSubject,
  type CapturePlace,
} from "../lib/quickCapture";

export function QuickCapture({
  error,
  onClearError,
  onClose,
}: {
  error: string;
  onClearError: () => void;
  onClose: () => void;
}) {
  const { s, day, busy, run } = useUI();
  const [title, setTitle] = useState("");
  const [place, setPlace] = useState<CapturePlace>("inbox");
  const [subjectId, setSubjectId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [estimate, setEstimate] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [saved, setSaved] = useState<{ title: string; place: CapturePlace } | null>(
    null,
  );
  const [invalid, setInvalid] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const topics = topicsForSubject(s.topics, subjectId);

  useEffect(() => {
    if (saved) continueRef.current?.focus();
    else titleRef.current?.focus();
  }, [saved]);

  useEffect(() => {
    const root = sheet.current;
    if (!root) return;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      if (document.querySelector(".shortcut-sheet")) return;
      const nodes = [
        ...root.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
        ),
      ].filter((node) => !node.closest("[hidden]"));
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

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = custom.trim() ? parseEstimate(custom) : estimate;
    if (parsed === "invalid") {
      setInvalid("預估分鐘請填 1 至 1440 的整數，或留空。");
      return;
    }
    const body = quickCaptureBody({
      title,
      place,
      day,
      subjectId,
      topicId,
      estimated: parsed,
      subjects: s.subjects,
    });
    if (!body.title) {
      setInvalid("請先寫下要做什麼。");
      titleRef.current?.focus();
      return;
    }
    setInvalid("");
    onClearError();
    const savedTitle = body.title;
    const savedPlace = place;
    void run(
      () => api("/tasks", "POST", body),
      () => {
        setSaved({ title: savedTitle, place: savedPlace });
        setTitle("");
        setTopicId("");
        setEstimate(null);
        setCustom("");
      },
    );
  }

  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={sheet}
        className="sheet quick-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-capture-heading"
      >
        <div className="sheet-heading">
          <div>
            <p id="quick-capture-heading" className="muted">
              快速記下
            </p>
            <h2>先記下來，再慢慢安排</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="關閉快速記下"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        {saved && (
          <div className="quick-saved" role="status">
            <p>
              已記下「{saved.title}」。
              {saved.place === "today" ? "已放到今天。" : "先放在待安排。"}
            </p>
            <div className="quick-saved-actions">
              <button
                ref={continueRef}
                type="button"
                className="primary"
                onClick={() => setSaved(null)}
              >
                繼續記下一項
              </button>
              <button type="button" onClick={onClose}>
                完成
              </button>
            </div>
          </div>
        )}
        <form onSubmit={submit} hidden={Boolean(saved)}>
          <label>
            要做什麼？
            <input
              id="quick-capture-title"
              ref={titleRef}
              required
              maxLength={200}
              placeholder="例如：複習文言文第二課"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <fieldset className="quick-place" disabled={busy}>
            <legend>放到哪裡</legend>
            <div className="quick-chips">
              {(
                [
                  ["inbox", "待安排"],
                  ["today", "今天"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="quick-chip">
                  <input
                    type="radio"
                    name="quick-place"
                    value={value}
                    checked={place === value}
                    onChange={() => setPlace(value)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <details className="quick-optional">
            <summary>科目、課題與預估（可選）</summary>
            <div className="form-row">
              <label>
                科目
                <select
                  value={subjectId}
                  onChange={(event) => {
                    setSubjectId(event.target.value);
                    setTopicId("");
                  }}
                >
                  <option value="">未分類</option>
                  {s.subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                課題
                <select
                  value={topicId}
                  disabled={!subjectId}
                  onChange={(event) => setTopicId(event.target.value)}
                >
                  <option value="">暫不分類</option>
                  {topics.map((topic) => (
                    <option key={topic.id} value={topic.id}>
                      {topic.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <fieldset className="quick-estimate" disabled={busy}>
              <legend>預估分鐘</legend>
              <div className="quick-chips">
                {ESTIMATE_PRESETS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={
                      "quick-chip-button" +
                      (estimate === minutes && !custom ? " selected" : "")
                    }
                    aria-pressed={estimate === minutes && !custom}
                    onClick={() => {
                      setCustom("");
                      setEstimate((current) =>
                        current === minutes ? null : minutes,
                      );
                    }}
                  >
                    {minutes}m
                  </button>
                ))}
              </div>
              <label>
                自訂分鐘
                <input
                  type="number"
                  min={1}
                  max={1440}
                  inputMode="numeric"
                  placeholder="可留空"
                  value={custom}
                  onChange={(event) => {
                    setCustom(event.target.value);
                    if (event.target.value) setEstimate(null);
                  }}
                />
              </label>
            </fieldset>
          </details>
          {(invalid || error) && (
            <p className="quick-error" role="alert">
              {invalid || error}
            </p>
          )}
          <div className="sheet-footer">
            <p className="hint">
              {place === "today"
                ? "按 Enter 會放到今天。科目可稍後再補。"
                : "按 Enter 會先存到待安排。科目可稍後再補。"}
            </p>
            <button className="primary" disabled={busy || !title.trim()}>
              記下
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
