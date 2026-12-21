import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import type { Session, Task } from "../../shared/domain";
import { fmtMin } from "../../shared/domain";
import { ConfirmDelete } from "./ConfirmDelete";
import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { humanDate } from "../lib/time";

export function SessionLog({ task }: { task: Task }) {
  const { busy, run, setNotice, day } = useUI();
  const [items, setItems] = useState<Session[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(day);
  const [start, setStart] = useState("");
  const [duration, setDuration] = useState("");
  const [note, setNote] = useState("");
  const cancelled = task.status === "CANCELLED";
  const load = () =>
    api("/tasks/" + task.id + "/sessions")
      .then((r) => {
        setItems(r.items);
        setError("");
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    if (!open) return;
    load();
  }, [open, task.id, task.updated_at]);
  return (
    <details
      className="session-log"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>學習時段</summary>
      {error && <p role="alert">{error}</p>}
      {!cancelled && (
        <form
          className="manual-session"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                api("/tasks/" + task.id + "/sessions", "POST", {
                  duration: Number(duration),
                  ...(start ? { date, start_time: start } : {}),
                  note,
                }),
              () => {
                setDuration("");
                setNote("");
                setNotice("已補錄學習時段。");
                load();
              },
            );
          }}
        >
          <p className="hint">
            忘記開始計時，或用紙本作練習時，可在這裡補上實際分鐘。
          </p>
          <div className="form-row">
            <label>
              日期
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              開始時間（可選）
              <input
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label>
              分鐘
              <input
                type="number"
                min="0.1"
                max="1440"
                step="0.1"
                required
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              />
            </label>
          </div>
          <label>
            續讀備註（可選）
            <input
              maxLength={200}
              placeholder="例如：做到 P.42 Q3"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button className="primary" disabled={busy || !duration}>
            補錄時段
          </button>
        </form>
      )}
      {items
        .filter((x) => x.state === "STOPPED" || x.state === "COMPLETED")
        .map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            onChanged={load}
          />
        ))}
      {open && !items.some((x) => x.state === "STOPPED" || x.state === "COMPLETED") && (
        <p className="muted">尚未有已保存的學習時段。</p>
      )}
    </details>
  );
}

function SessionRow({
  session,
  onChanged,
}: {
  session: Session;
  onChanged: () => void;
}) {
  const { busy, run, setNotice } = useUI();
  const [editing, setEditing] = useState(false);
  const [duration, setDuration] = useState(String(session.duration ?? 0));
  const [note, setNote] = useState(session.note ?? "");
  const minutes = session.duration ?? 0;
  if (editing)
    return (
      <form
        className="session-row editing"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () =>
              api("/sessions/" + session.id, "PATCH", {
                duration: Number(duration),
                note,
              }),
            () => {
              setEditing(false);
              setNotice("已更新學習時段。");
              onChanged();
            },
          );
        }}
      >
        <label>
          分鐘
          <input
            type="number"
            min="0.1"
            max="1440"
            step="0.1"
            required
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
        </label>
        <label>
          續讀備註
          <input
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <button className="small primary" disabled={busy}>
          儲存
        </button>
        <button
          type="button"
          className="small"
          onClick={() => {
            setDuration(String(session.duration ?? 0));
            setNote(session.note ?? "");
            setEditing(false);
          }}
        >
          取消
        </button>
      </form>
    );
  return (
    <article className="session-row">
      <div>
        <strong>
          {fmtMin(minutes)} 分鐘
          {session.source === "MANUAL" ? " · 手動補錄" : ""}
        </strong>
        <p className="muted">
          {humanDate(session.started_at)}
          {session.ended_at ? " – " + humanDate(session.ended_at) : ""}
        </p>
        {session.note && <p className="checkpoint-note">{session.note}</p>}
      </div>
      <span className="row-actions">
        <button
          type="button"
          className="icon-button"
          aria-label={"調整學習時段 " + fmtMin(minutes) + " 分鐘"}
          title="調整時段"
          disabled={busy}
          onClick={() => {
            setDuration(String(session.duration ?? 0));
            setNote(session.note ?? "");
            setEditing(true);
          }}
        >
          <Pencil size={15} />
        </button>
        <ConfirmDelete
          label={"刪除學習時段 " + fmtMin(minutes) + " 分鐘"}
          disabled={busy}
          onConfirm={() =>
            run(
              () => api("/sessions/" + session.id, "DELETE"),
              () => {
                setNotice("已刪除這段學習時段。");
                onChanged();
              },
            )
          }
        />
      </span>
    </article>
  );
}
