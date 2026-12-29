import assert from "node:assert/strict";
import { test } from "node:test";
import { IDLE_MS, idleStep, RENEW_MS, SESSION_SECONDS } from "./idle";

const T = Date.UTC(2026, 11, 29, 3);

test("three hours without activity ends the session, a minute less does not", () => {
  assert.equal(IDLE_MS, 3 * 60 * 60_000);
  assert.equal(idleStep(T + IDLE_MS, T, T), "leave");
  assert.notEqual(idleStep(T + IDLE_MS - 60_000, T, T), "leave");
});

test("the cookie is renewed for activity only, and not at every move", () => {
  assert.equal(idleStep(T, T, 0), "renew");
  assert.equal(idleStep(T + RENEW_MS - 1, T + 60_000, T), null);
  assert.equal(idleStep(T + RENEW_MS, T + 60_000, T), "renew");
  // A tab that is merely open does not keep the session alive.
  assert.equal(idleStep(T + 2 * RENEW_MS, T, T), null);
});

test("the cookie never ends before the three hours are over", () => {
  // Worst case: seen again just before the next renewal was due, then gone.
  const seen = T + RENEW_MS - 1;
  assert.ok(T + SESSION_SECONDS * 1000 > seen + IDLE_MS);
});
