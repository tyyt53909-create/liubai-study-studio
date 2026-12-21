import { BookOpen, Pencil, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Snapshot, SubjectColor, Topic } from "../../shared/domain";
import {
  ENGLISH_ROUTINE_KEY,
  latestReviews,
  SUBJECT_COLORS,
} from "../../shared/domain";

import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { humanDate } from "../lib/time";
import { ConfirmDelete } from "./ConfirmDelete";
import { ReviewRows } from "./Reviews";
import { List } from "./Tasks";

const COLOR_LABELS: Record<SubjectColor, string> = {
  green: "松綠",
  teal: "湖青",
  blue: "靛藍",
  purple: "淡紫",
  rose: "藕粉",
  ochre: "赭黃",
  slate: "石灰",
};

function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (c: SubjectColor) => void;
}) {
  return (
    <fieldset className="color-picker">
      <legend>科目顏色</legend>
      {SUBJECT_COLORS.map((c) => (
        <label key={c} className={"swatch " + c} title={COLOR_LABELS[c]}>
          <input
            type="radio"
            name="subject-color"
            value={c}
            checked={value === c}
            onChange={() => onChange(c)}
          />
          <span className="swatch-dot" aria-hidden="true" />
          <span className="sr-only">{COLOR_LABELS[c]}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function Subjects() {
  const { s, busy, open, run, setNotice } = useUI();
  const [subject, setSubject] = useState(s!.subjects[0].id),
    [topic, setTopic] = useState(""),
    [name, setName] = useState(""),
    [addingSubject, setAddingSubject] = useState(false),
    [editingSubject, setEditingSubject] = useState(false),
    [editName, setEditName] = useState(""),
    [editColor, setEditColor] = useState<string>("green");
  const subj =
    s!.subjects.find((x) => x.id === subject) ?? s!.subjects[0];
  const subjectId = subj.id;
  const [reviewData, setReviewData] = useState<{
    latest: Snapshot["reviews"];
    recent: Snapshot["reviews"];
  }>({ latest: [], recent: [] });
  const [reviewError, setReviewError] = useState("");
  useEffect(() => {
    let live = true;
    api("/subjects/" + subjectId + "/reviews")
      .then((r) => {
        if (live) {
          setReviewData(r);
          setReviewError("");
        }
      })
      .catch((e) => live && setReviewError(e.message));
    return () => {
      live = false;
    };
  }, [subjectId]);
  useEffect(() => setEditingSubject(false), [subjectId]);
  const recent = latestReviews(reviewData.latest, subjectId);
  const english = subj.system_key === ENGLISH_ROUTINE_KEY;
  const nextColor =
    SUBJECT_COLORS.find((c) => !s!.subjects.some((x) => x.color === c)) ??
    "green";
  return (
    <>
      <section className="subject-header">
        <div className={"subject-symbol " + subj.color}>
          <BookOpen size={26} />
        </div>
        <div>
          <h2>{subj.name}</h2>
          <p>
            {recent
              ? "上次複習：" + humanDate(recent.reviewed_at)
              : "尚未有複習紀錄"}
            {english && " · 連結每日固定英文時間"}
          </p>
        </div>
        {!editingSubject && (
          <button
            className="small subject-edit-toggle"
            aria-label={"編輯科目：" + subj.name}
            onClick={() => {
              setEditName(subj.name);
              setEditColor(subj.color);
              setEditingSubject(true);
            }}
          >
            <Pencil size={15} /> 編輯
          </button>
        )}
      </section>
      {editingSubject && (
        <form
          className="subject-edit"
          aria-label="編輯科目"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                api("/subjects/" + subjectId, "PATCH", {
                  name: editName,
                  color: editColor,
                }),
              () => {
                setEditingSubject(false);
                setNotice("科目已更新。");
              },
            );
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setEditingSubject(false);
            }
          }}
        >
          <label>
            科目名稱
            <input
              autoFocus
              required
              maxLength={60}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
          </label>
          <ColorPicker value={editColor} onChange={setEditColor} />
          {english && (
            <p className="hint">
              此科目連結每日固定英文 120 分鐘；改名或改色不影響這段時間，亦不能刪除。
            </p>
          )}
          <div className="form-footer">
            {!english && (
              <ConfirmDelete
                label={"刪除科目：" + subj.name}
                disabled={busy}
                onConfirm={() =>
                  run(
                    () => api("/subjects/" + subjectId, "DELETE"),
                    () => {
                      setEditingSubject(false);
                      setNotice(`已刪除科目「${subj.name}」。`);
                    },
                  )
                }
              />
            )}
            <span className="spacer" />
            <button type="button" onClick={() => setEditingSubject(false)}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy || !editName.trim()}
            >
              儲存科目
            </button>
          </div>
        </form>
      )}
      <div className="subject-tabs" aria-label="選擇科目">
        <div className="tabs">
          {s!.subjects.map((x) => (
            <button
              key={x.id}
              className={subjectId === x.id ? "selected" : ""}
              aria-pressed={subjectId === x.id}
              onClick={() => setSubject(x.id)}
            >
              <span className={"subject-dot inline " + x.color} />
              {x.name}
            </button>
          ))}
          <button
            className="icon-button"
            aria-label="新增科目"
            title="新增科目"
            onClick={() => setAddingSubject(true)}
          >
            <Plus size={17} />
          </button>
        </div>
        {addingSubject && (
          <form
            className="inline-form add-subject-form"
            onSubmit={(e) => {
              e.preventDefault();
              let createdId = "";
              run(
                async () => {
                  const created = await api("/subjects", "POST", {
                    name,
                    color: nextColor,
                  });
                  createdId = created.id;
                  setName("");
                  setAddingSubject(false);
                },
                () => setSubject(createdId),
              );
            }}
          >
            <label>
              科目名稱
              <input
                autoFocus
                aria-label="科目名稱"
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：Physics"
              />
            </label>
            <button className="small primary" disabled={busy || !name.trim()}>
              新增
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label="取消新增科目"
              title="取消"
              onClick={() => {
                setName("");
                setAddingSubject(false);
              }}
            >
              <X size={17} />
            </button>
          </form>
        )}
      </div>
      {reviewError && <p role="alert">{reviewError}</p>}
      <h3>Topic 記憶</h3>
      <div className="topic-list">
        {s!.topics
          .filter((x) => x.subject_id === subjectId)
          .map((x) => {
            const last = latestReviews(reviewData.latest, subjectId, x.id);
            return (
              <TopicRow
                key={x.id}
                topic={x}
                last={last ? humanDate(last.reviewed_at) : "尚未複習"}
              />
            );
          })}
      </div>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () =>
              api("/topics", "POST", { subject_id: subjectId, name: topic }),
            () => setTopic(""),
          );
        }}
      >
        <input
          aria-label="新增 Topic"
          maxLength={60}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="新增長期學習分類"
        />
        <button disabled={busy || !topic.trim()}>新增 Topic</button>
      </form>
      <div className="section-heading">
        <h3>未完成任務</h3>
      </div>
      <List tasks={open.filter((t) => t.subject_id === subjectId)} add />
      <div className="section-heading">
        <h3>最近複習</h3>
      </div>
      <ReviewRows
        reviews={[...reviewData.recent]
          .filter((r) => r.subject_id === subjectId)
          .sort((a, b) => b.reviewed_at.localeCompare(a.reviewed_at))
          .slice(0, 10)}
      />
    </>
  );
}

function TopicRow({ topic, last }: { topic: Topic; last: string }) {
  const { busy, run, setNotice } = useUI();
  const [editing, setEditing] = useState(false),
    [value, setValue] = useState(topic.name);
  if (editing)
    return (
      <form
        className="topic-edit"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim() === topic.name) return setEditing(false);
          run(
            () => api("/topics/" + topic.id, "PATCH", { name: value }),
            () => setEditing(false),
          );
        }}
      >
        <input
          autoFocus
          required
          maxLength={60}
          aria-label={"Topic 名稱：" + topic.name}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setValue(topic.name);
              setEditing(false);
            }
          }}
        />
        <button className="small primary" disabled={busy || !value.trim()}>
          儲存
        </button>
        <button
          type="button"
          className="small"
          onClick={() => {
            setValue(topic.name);
            setEditing(false);
          }}
        >
          取消
        </button>
      </form>
    );
  return (
    <div>
      <strong>{topic.name}</strong>
      <span className="topic-meta">
        <span>{last}</span>
        <span className="row-actions">
          <button
            type="button"
            className="icon-button"
            aria-label={"重新命名 Topic：" + topic.name}
            title="重新命名"
            disabled={busy}
            onClick={() => {
              setValue(topic.name);
              setEditing(true);
            }}
          >
            <Pencil size={15} />
          </button>
          <ConfirmDelete
            label={"刪除 Topic：" + topic.name}
            disabled={busy}
            onConfirm={() =>
              run(
                () => api("/topics/" + topic.id, "DELETE"),
                () => setNotice(`已刪除 Topic「${topic.name}」。`),
              )
            }
          />
        </span>
      </span>
    </div>
  );
}
