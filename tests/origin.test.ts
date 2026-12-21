import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedOrigins } from "../server/origin.ts";

test("local localhost origin also accepts 127.0.0.1 on the same port", () => {
  const origins = allowedOrigins("http://localhost:4317", false);
  assert.ok(origins.includes("http://localhost:4317"));
  assert.ok(origins.includes("http://127.0.0.1:4317"));
  assert.ok(!origins.includes("http://127.0.0.1:4318"));
  assert.ok(!origins.includes("https://127.0.0.1:4317"));
  assert.ok(!origins.includes("http://[::1]:4317"));
});

test("private deployment and non-local origins accept only PUBLIC_ORIGIN", () => {
  assert.deepEqual(allowedOrigins("http://localhost:4317", true), [
    "http://localhost:4317",
  ]);
  assert.deepEqual(allowedOrigins("https://study.example.com", false), [
    "https://study.example.com",
  ]);
  assert.deepEqual(allowedOrigins("https://localhost:4317", false), [
    "https://localhost:4317",
  ]);
  assert.deepEqual(allowedOrigins("http://127.0.0.1:4317", false), [
    "http://127.0.0.1:4317",
  ]);
});
