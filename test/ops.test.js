const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const pino = require("pino");
const request = require("supertest");
const { createApp } = require("../src/app");
const { loadConfig } = require("../src/config");

const config = loadConfig({ MONGODB_URI: "x", JWT_SECRET: "s".repeat(40), GEMINI_API_KEY: "x" });

function appWithLogs(options = {}) {
  const lines = [];
  const sink = new Writable({
    write(chunk, encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  return { app: createApp({ config, ai: {}, places: {}, log: pino(sink), ...options }), lines };
}

test("liveness does not depend on the database", async () => {
  const { app } = appWithLogs({ ready: async () => Promise.reject(new Error("down")) });
  const res = await request(app).get("/api/health/live").expect(200);
  assert.equal(res.body.ok, true);
  await request(app).get("/api/health").expect(503);
});

test("every response has a request id, reusing a well-formed one", async () => {
  const { app } = appWithLogs();
  const own = await request(app).get("/api/config").expect(200);
  assert.match(own.headers["x-request-id"], /^[0-9a-f-]{36}$/);
  const given = await request(app).get("/api/config").set("X-Request-Id", "trace-12345678");
  assert.equal(given.headers["x-request-id"], "trace-12345678");
  const bad = await request(app).get("/api/config").set("X-Request-Id", "<script>");
  assert.notEqual(bad.headers["x-request-id"], "<script>");
});

test("logs leave out cookies, query strings and share tokens", async () => {
  const { app, lines } = appWithLogs({ ready: async () => Promise.reject(new Error("down")) });
  await request(app).get("/api/public/trips/SECRETSHARETOKEN1234567890?q=PrivatePlace").set("Cookie", "token=SECRETCOOKIE");
  const text = lines.join("");
  assert.match(text, /\/api\/public\/trips\/\[token\]/);
  for (const secret of ["SECRETSHARETOKEN", "PrivatePlace", "SECRETCOOKIE"]) assert.ok(!text.includes(secret), secret);
});

test("a server error returns the request id to quote", async () => {
  const { app } = appWithLogs({ ready: async () => Promise.reject(new Error("internal detail")) });
  const res = await request(app).get("/api/config").expect(500);
  assert.equal(res.body.requestId, res.headers["x-request-id"]);
  assert.ok(!JSON.stringify(res.body).includes("internal detail"));
});
