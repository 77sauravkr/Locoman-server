const { test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { createApp } = require("../src/app");
const { loadConfig } = require("../src/config");
const { spec } = require("../src/openapi");

const config = loadConfig({ MONGODB_URI: "x", JWT_SECRET: "s".repeat(40), GEMINI_API_KEY: "x" });
const app = createApp({ config, ai: {}, places: {} });

// The path a router was mounted at, read back from the pattern Express 4 stores.
const mountPath = (layer) =>
  layer.regexp.fast_slash ? "" : layer.regexp.source.replace("^", "").replace("\\/?(?=\\/|$)", "").replaceAll("\\/", "/");

function routesOf(stack, prefix = "") {
  return stack.flatMap((layer) => {
    if (layer.route) {
      const path = `${prefix}${layer.route.path}`.replace(/:(\w+)/g, "{$1}").replace(/(.)\/$/, "$1");
      return Object.keys(layer.route.methods).map((method) => `${method} ${path}`);
    }
    return layer.handle.stack ? routesOf(layer.handle.stack, prefix + mountPath(layer)) : [];
  });
}

test("the OpenAPI document lists exactly the routes the server has", () => {
  const served = routesOf(app._router.stack).filter((r) => r !== "get /").sort();
  const documented = Object.entries(spec.paths)
    .flatMap(([path, methods]) => Object.keys(methods).map((m) => `${m} ${path}`))
    .sort();
  assert.deepEqual(documented, served);
});

test("routes marked as needing login refuse anonymous calls", async () => {
  const guarded = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([, operation]) => !operation.security)
      .map(([method]) => [method, path.replace(/\{\w+\}/g, "a".repeat(24))]),
  );
  assert.ok(guarded.length > 20);
  for (const [method, path] of guarded) {
    const res = await request(app)[method](path);
    assert.equal(res.status, 401, `${method} ${path}`);
  }
});

test("docs are served as JSON and as a page without scripts", async () => {
  const json = await request(app).get("/api/openapi.json").expect(200);
  assert.equal(json.body.openapi, "3.0.3");
  const html = await request(app).get("/api/docs").expect(200);
  assert.match(html.text, /\/api\/trips\/\{id\}/);
  assert.ok(!html.text.includes("<script"));
});
