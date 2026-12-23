import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { SafePool, connectionLost } from "./pool";

/** Stands in for the database side: `cut()` breaks every open connection without telling anyone. */
function fakeServer() {
  const state = { opened: 0, ran: [] as string[], refuse: 0, dieOn: null as RegExp | null, epoch: 0 };
  class Client extends EventEmitter {
    _queryable = true;
    _ending = false;
    epoch = 0;
    connect(cb: (e?: Error) => void) {
      state.opened++;
      this.epoch = state.epoch;
      const e = state.refuse > 0 ? Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) : undefined;
      if (e) state.refuse--;
      setImmediate(() => cb(e));
    }
    async query(text: string) {
      await new Promise((r) => setImmediate(r));
      if (this.epoch !== state.epoch || state.dieOn?.test(text)) {
        state.dieOn = null;
        throw new Error("Connection terminated unexpectedly");
      }
      if (text.includes("bad")) throw Object.assign(new Error("syntax error"), { code: "42601" });
      state.ran.push(text);
      return { rows: [text] };
    }
    end() {
      this._ending = true;
      this.emit("end");
    }
    ref() {}
    unref() {}
  }
  const pool = new SafePool({});
  (pool as unknown as { Client: unknown }).Client = Client;
  return { state, pool, cut: () => state.epoch++ };
}

test("a read on connections that were cut meanwhile is answered on a new one", async () => {
  const { state, pool, cut } = fakeServer();
  await Promise.all([1, 2, 3, 4].map((n) => pool.query(`select ${n}`)));
  assert.equal(state.opened, 4);
  cut();
  const rows = await Promise.all([5, 6, 7, 8, 9].map((n) => pool.query(`select ${n}`)));
  assert.deepEqual(rows.map((r) => r.rows[0]), ["select 5", "select 6", "select 7", "select 8", "select 9"]);
  await pool.end();
});

test("a write is never run twice", async () => {
  const { state, pool } = fakeServer();
  state.dieOn = /^insert/;
  await assert.rejects(pool.query("insert into x"), /terminated/);
  assert.deepEqual(state.ran, []);
  await pool.query("insert into x");
  assert.deepEqual(state.ran, ["insert into x"]);
  await pool.end();
});

test("a connection that sat unused too long is replaced before use, so writes and transactions are safe too", async (t) => {
  const { state, pool, cut } = fakeServer();
  await pool.query("select 1");
  cut();
  // The clock moves on while the instance is paused; its timers do not.
  t.mock.method(Date, "now", () => performance.timeOrigin + performance.now() + 60_000);
  await pool.query("insert into x");
  assert.equal(state.opened, 2);
  const client = await pool.connect();
  assert.equal((await client.query("begin")).rows[0], "begin");
  client.release();
  await pool.end();
});

test("connecting is tried again while the database wakes up, and refused queries are reported at once", async () => {
  const { state, pool } = fakeServer();
  state.refuse = 2;
  assert.equal((await pool.query("select 1")).rows[0], "select 1");
  state.ran = [];
  await assert.rejects(pool.query("select bad"), /syntax error/);
  assert.deepEqual(state.ran, []);
  await pool.end();
});

test("an unused connection that breaks does not crash the server", async () => {
  const { pool } = fakeServer();
  const client = await pool.connect();
  client.release();
  (client as unknown as EventEmitter).emit("error", new Error("Connection terminated unexpectedly"));
  assert.equal((await pool.query("select 1")).rows[0], "select 1");
  await pool.end();
});

test("connectionLost looks through Drizzle's wrapper and ignores ordinary errors", () => {
  assert.ok(connectionLost(new Error("Failed query: select 1", { cause: new Error("Connection terminated unexpectedly") })));
  assert.ok(connectionLost(Object.assign(new Error("terminated by admin"), { code: "57P01" })));
  assert.ok(connectionLost({ type: "error", message: "" }));
  assert.ok(!connectionLost(Object.assign(new Error("duplicate key"), { code: "23505" })));
  assert.ok(!connectionLost(new Error("Failed query: insert … connection terminated", { cause: new Error("value too long") })));
  assert.ok(!connectionLost(null));
});
