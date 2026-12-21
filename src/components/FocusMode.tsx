import { Check, Pause, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { checkpointOf, sessionElapsed } from "../lib/session";
import { timeText } from "../lib/time";

export function FocusMode() {
  const { s, now, active, activeTask, busy, run, setFocus, setNotice } = useUI();
  const previous = activeTask ? checkpointOf(s, activeTask.id) : "";
  const [note, setNote] = useState(active?.note || previous);
  const panel = useRef<HTMLElement>(null);
  const leaveRef = useRef<() => void>(() => setFocus(false));
  useEffect(() => {
    setNote(active?.note || previous);
  }, [active?.id, active?.note, previous]);
  useEffect(() => {
    panel.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const field = target?.closest<HTMLInputElement>(
        "input:not([type=checkbox])",
      );
      if (field && field.value) {
        e.preventDefault();
        field.blur();
        return;
      }
      e.preventDefault();
      leaveRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const saveNote = () => {
    if (!active) return Promise.resolve();
    return api("/sessions/" + active.id, "PATCH", { note: note.trim() });
  };
  const leave = () => {
    if (!active || (active.note || "") === note.trim()) {
      setFocus(false);
      return;
    }
    run(saveNote, () => setFocus(false));
  };
  leaveRef.current = leave;
  if (!active || !activeTask) return null;
  const subject =
    s.subjects.find((x) => x.id === activeTask.subject_id)?.name ?? "未分類";
  const topic = s.topics.find((x) => x.id === activeTask.topic_id)?.name;
  const subs = s.subtasks.filter((x) => x.task_id === activeTask.id);
  const running = active.state === "RUNNING";
  const payload = (action: string) => ({
    action,
    ...(note.trim() ? { note: note.trim() } : {}),
  });
  return (
    <section
      ref={panel}
      className="focus-mode"
      aria-label="專注模式"
      tabIndex={-1}
    >
      <header className="focus-top">
        <p className="muted">專注模式</p>
        <button className="text-button" onClick={leave}>
          離開專注
        </button>
      </header>
      <div className="focus-body">
        <p className="focus-subject">
          {subject}
          {topic ? " ／ " + topic : ""}
        </p>
        <h1>{activeTask.title}</h1>
        <p className="focus-timer" aria-live="off">
          {timeText(sessionElapsed(s, active, now))}
        </p>
        <p className="hint">{running ? "正在學習" : "已暫停，時間沒有繼續計算"}</p>
        {previous && <p className="checkpoint-note">上次：{previous}</p>}
        {subs.length > 0 && (
          <div className="subtask-list focus-subs">
            {subs.map((x) => (
              <label className="check-label" key={x.id}>
                <input
                  type="checkbox"
                  checked={x.completed}
                  disabled={busy}
                  onChange={(e) =>
                    run(() =>
                      api("/subtasks/" + x.id, "PATCH", {
                        completed: e.target.checked,
                      }),
                    )
                  }
                />
                <span className={x.completed ? "done" : ""}>{x.title}</span>
              </label>
            ))}
          </div>
        )}
        <label className="focus-note">
          續讀備註（可選）
          <input
            maxLength={200}
            placeholder="例如：做到 P.42 Q3"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => {
              if ((active.note || "") === note.trim()) return;
              void saveNote();
            }}
          />
        </label>
        <div className="focus-actions">
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(() =>
                api("/tasks/" + activeTask.id + "/action", "POST", {
                  action: running ? "pause" : "resume",
                  ...(note.trim() ? { note: note.trim() } : {}),
                }),
              )
            }
          >
            {running ? <Pause size={18} /> : <Play size={18} />}
            {running ? "暫停" : "恢復"}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(
                () =>
                  api("/tasks/" + activeTask.id + "/action", "POST", payload("stop")),
                () => {
                  setFocus(false);
                  setNotice("已保存這次學習，下次可從續讀備註接著做。");
                },
              )
            }
          >
            暫時停止
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(
                () =>
                  api(
                    "/tasks/" + activeTask.id + "/action",
                    "POST",
                    payload("complete"),
                  ),
                () => {
                  setFocus(false);
                  setNotice(`已完成「${activeTask.title}」。`);
                },
              )
            }
          >
            <Check size={16} /> 完成
          </button>
          <button disabled={busy} onClick={leave}>
            <X size={16} /> 離開專注
          </button>
        </div>
        <p className="hint">按 Esc 可離開專注模式，計時會繼續。</p>
      </div>
    </section>
  );
}
