const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createAi } = require("../src/services/ai");

// A local stand-in for Gemini: the main model is always overloaded.
async function withGemini(status, run) {
  const called = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const model = req.url.match(/models\/([^:]+):/)[1];
      called.push(model);
      if (model === "main" && status === "hang") return; // never answers
      if (model === "main") {
        res.writeHead(status, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { code: status, message: "busy" } }));
      }
      const body = JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }] });
      const stream = req.url.includes("stream");
      res.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" });
      res.end(stream ? `data: ${body}\n\n` : body);
    });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const ai = createAi({
    geminiApiKey: "test",
    model: "main",
    fallbackModel: "backup",
    modelTimeoutMs: 300,
    geminiBaseUrl: `http://127.0.0.1:${server.address().port}`,
  });
  try {
    await run(ai, called);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const read = async (ai) => {
  let out = "";
  for await (const text of ai.streamReply([{ role: "user", content: "hi" }])) out += text;
  return out;
};

test("falls back to the second model when the first is overloaded", () =>
  withGemini(503, async (ai, called) => {
    assert.equal(await read(ai), "ok");
    assert.equal(await ai.transcribe(Buffer.from("x"), "audio/webm"), "ok");
    assert.equal(called.at(-1), "backup");
    assert.ok(called.includes("main"));
  }));

test("does not retry a rejected request on another model", () =>
  withGemini(400, async (ai, called) => {
    await assert.rejects(read(ai), (err) => err.status === 400);
    assert.ok(!called.includes("backup"));
  }));

test("falls back when the first model never answers", () =>
  withGemini("hang", async (ai, called) => {
    assert.equal(await read(ai), "ok");
    assert.equal(await ai.transcribe(Buffer.from("x"), "audio/webm"), "ok");
    assert.ok(called.includes("main") && called.includes("backup"));
  }));

test("structured answers ask the lighter model first", () =>
  withGemini(503, async (ai, called) => {
    await assert.rejects(ai.planTrip({ destination: "Goa", days: 1 }), SyntaxError); // the fake replies "ok", not JSON
    assert.deepEqual(called, ["backup"]);
  }));

// Sends one piece every `gapMs`, and never finishes when `stall` is set.
async function withSlowStream({ pieces, gapMs, stall = false }, run) {
  let prompt = "";
  const server = http.createServer((req, res) => {
    req.on("data", (chunk) => (prompt += chunk));
    req.on("end", () => {
      if (!req.url.includes("stream")) {
        const text = JSON.stringify({ title: "T", days: [] });
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] } }] }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      let sent = 0;
      const timer = setInterval(() => {
        if (sent++ < pieces) return res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "x" }] } }] })}\n\n`);
        clearInterval(timer);
        if (!stall) res.end();
      }, gapMs);
    });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const geminiBaseUrl = `http://127.0.0.1:${server.address().port}`;
  const ai = createAi({ geminiApiKey: "test", model: "main", fallbackModel: "backup", modelTimeoutMs: 400, modelStalledMs: 400, geminiBaseUrl });
  try {
    await run(ai, () => prompt);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("a long answer is not cut off while it keeps coming", () =>
  withSlowStream({ pieces: 12, gapMs: 100 }, async (ai) => assert.equal(await read(ai), "x".repeat(12))));

test("an answer that stops part way ends with an error", () =>
  withSlowStream({ pieces: 2, gapMs: 50, stall: true }, async (ai) => {
    let out = "";
    await assert.rejects(async () => {
      for await (const text of ai.streamReply([{ role: "user", content: "hi" }])) out += text;
    }, (err) => err.status === 503);
    assert.equal(out, "xx");
  }));

test("plans and changes tell the model the start day", () =>
  withSlowStream({ pieces: 0, gapMs: 1 }, async (ai, prompt) => {
    await ai.planTrip({ destination: "Agra", days: 1, startDate: "2027-01-01" });
    assert.match(prompt(), /Friday,? 1 January 2027/);
    await ai.reviseTrip({ destination: "Agra", startDate: "2027-01-02", budget: "₹5000", days: [], instruction: "relaxed" });
    assert.match(prompt(), /Saturday,? 2 January 2027/);
    assert.match(prompt(), /whole trip: ₹5000/);
  }));
