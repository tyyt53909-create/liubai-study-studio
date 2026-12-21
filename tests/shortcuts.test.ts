import assert from "node:assert/strict";
import { test } from "node:test";
import { ENGLISH_ROUTINE_KEY, type Subject } from "../shared/domain.ts";
import {
  isNetworkFailure,
  OFFLINE_FETCH_MESSAGE,
} from "../src/lib/api.ts";
import {
  parseEstimate,
  quickCaptureBody,
  topicsForSubject,
} from "../src/lib/quickCapture.ts";
import {
  isTypingTarget,
  shortcutFromEvent,
  WORKSPACE_TABS,
} from "../src/lib/shortcuts.ts";

const subjects: Subject[] = [
  { id: "eng", name: "English", color: "blue", system_key: ENGLISH_ROUTINE_KEY },
  { id: "chi", name: "中文", color: "rose", system_key: null },
];

const key = (
  partial: Partial<Parameters<typeof shortcutFromEvent>[0]> & { key: string },
) => ({
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...partial,
});

const idle = { typing: false, timerRunning: false, layer: "none" as const };

test("workspace tabs match the nine main pages", () => {
  assert.deepEqual([...WORKSPACE_TABS], [
    "today",
    "schedule",
    "tasks",
    "exams",
    "reviews",
    "planning",
    "subjects",
    "history",
    "settings",
  ]);
});

test("N and Ctrl/Cmd+K open quick capture when not typing", () => {
  assert.deepEqual(shortcutFromEvent(key({ key: "n" }), idle), {
    type: "capture",
  });
  assert.deepEqual(shortcutFromEvent(key({ key: "k", ctrlKey: true }), idle), {
    type: "capture",
  });
  assert.deepEqual(shortcutFromEvent(key({ key: "K", metaKey: true }), idle), {
    type: "capture",
  });
});

test("shortcuts stay quiet while typing, composing, or repeating", () => {
  assert.equal(
    shortcutFromEvent(key({ key: "n" }), { ...idle, typing: true }),
    null,
  );
  assert.equal(
    shortcutFromEvent(key({ key: "k", ctrlKey: true }), {
      ...idle,
      typing: true,
    }),
    null,
  );
  assert.equal(
    shortcutFromEvent(key({ key: "1" }), { ...idle, typing: true }),
    null,
  );
  assert.equal(shortcutFromEvent(key({ key: "n", isComposing: true }), idle), null);
  assert.equal(shortcutFromEvent(key({ key: "n", repeat: true }), idle), null);
  assert.equal(shortcutFromEvent(key({ key: "n", metaKey: true }), idle), null);
  assert.equal(shortcutFromEvent(key({ key: "1", ctrlKey: true }), idle), null);
});

test("number keys switch the nine workspace tabs", () => {
  WORKSPACE_TABS.forEach((page, index) => {
    assert.deepEqual(
      shortcutFromEvent(key({ key: String(index + 1) }), idle),
      { type: "tab", page },
    );
  });
  assert.equal(shortcutFromEvent(key({ key: "0" }), idle), null);
  assert.equal(
    shortcutFromEvent(key({ key: "1", shiftKey: true }), idle),
    null,
  );
});

test("F enters focus only while a timer is running, and ? toggles help", () => {
  assert.equal(shortcutFromEvent(key({ key: "f" }), idle), null);
  assert.deepEqual(
    shortcutFromEvent(key({ key: "f" }), { ...idle, timerRunning: true }),
    { type: "focus" },
  );
  assert.deepEqual(shortcutFromEvent(key({ key: "?" }), idle), { type: "help" });
  assert.deepEqual(
    shortcutFromEvent(key({ key: "/", shiftKey: true }), idle),
    { type: "help" },
  );
  assert.deepEqual(
    shortcutFromEvent(key({ key: "?" }), { ...idle, layer: "help" }),
    { type: "help" },
  );
});

test("open dialogs block tab switching, and focus mode still allows N", () => {
  assert.equal(
    shortcutFromEvent(key({ key: "2" }), { ...idle, layer: "capture" }),
    null,
  );
  assert.equal(
    shortcutFromEvent(key({ key: "n" }), { ...idle, layer: "capture" }),
    null,
  );
  assert.deepEqual(
    shortcutFromEvent(key({ key: "n" }), {
      ...idle,
      layer: "focus",
      timerRunning: true,
    }),
    { type: "capture" },
  );
  assert.equal(
    shortcutFromEvent(key({ key: "f" }), {
      ...idle,
      layer: "focus",
      timerRunning: true,
    }),
    null,
  );
});

test("typing targets include fields and contenteditable, not plain buttons", () => {
  assert.equal(isTypingTarget(null), false);
  assert.equal(
    isTypingTarget({
      closest: (selector) => (selector.includes("input") ? {} : null),
    }),
    true,
  );
  assert.equal(isTypingTarget({ isContentEditable: true }), true);
  assert.equal(
    isTypingTarget({
      closest: () => null,
    }),
    false,
  );
});

test("quick capture defaults to inbox and keeps English in the English bucket", () => {
  const inbox = quickCaptureBody({
    title: "  背單字  ",
    place: "inbox",
    day: "2026-12-21",
    subjectId: "",
    topicId: "topic-1",
    estimated: null,
    subjects,
  });
  assert.equal(inbox.title, "背單字");
  assert.equal(inbox.on_date, null);
  assert.equal(inbox.subject_id, null);
  assert.equal(inbox.topic_id, null);
  assert.equal(inbox.bucket, "FLEXIBLE");

  const today = quickCaptureBody({
    title: "Paper 2",
    place: "today",
    day: "2026-12-21",
    subjectId: "eng",
    topicId: "reading",
    estimated: 30,
    subjects,
  });
  assert.equal(today.on_date, "2026-12-21");
  assert.equal(today.bucket, "ENGLISH");
  assert.equal(today.topic_id, "reading");
  assert.equal(today.estimated, 30);

  const chinese = quickCaptureBody({
    title: "文言文",
    place: "today",
    day: "2026-12-21",
    subjectId: "chi",
    topicId: "",
    estimated: 45,
    subjects,
  });
  assert.equal(chinese.bucket, "FLEXIBLE");
});

test("estimate chips and custom minutes stay optional and bounded", () => {
  assert.equal(parseEstimate(""), null);
  assert.equal(parseEstimate("30"), 30);
  assert.equal(parseEstimate("0"), "invalid");
  assert.equal(parseEstimate("1441"), "invalid");
  assert.equal(parseEstimate("12.5"), "invalid");
  assert.deepEqual(
    topicsForSubject(
      [
        { id: "a", subject_id: "eng" },
        { id: "b", subject_id: "chi" },
      ],
      "eng",
    ).map((topic) => topic.id),
    ["a"],
  );
  assert.deepEqual(topicsForSubject([{ id: "a", subject_id: "eng" }], ""), []);
});

test("browser fetch failures become a quiet Traditional Chinese message", () => {
  assert.equal(isNetworkFailure(new TypeError("Failed to fetch")), true);
  assert.equal(
    isNetworkFailure(
      new TypeError("NetworkError when attempting to fetch resource."),
    ),
    true,
  );
  assert.equal(isNetworkFailure(new TypeError("Load failed")), true);
  assert.equal(isNetworkFailure(new Error("找不到任務")), false);
  assert.match(OFFLINE_FETCH_MESSAGE, /暫時連不上伺服器/);
  assert.doesNotMatch(OFFLINE_FETCH_MESSAGE, /Failed to fetch/);
});
