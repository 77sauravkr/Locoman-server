// Load test of the API on this machine, with the AI faked. It starts its own server and
// only ever calls localhost: never point load at the live site or a paid service.
const { spawn } = require("node:child_process");
const path = require("node:path");
const os = require("node:os");
const autocannon = require("autocannon");

const PORT = 10110;
const BASE = `http://127.0.0.1:${PORT}`;
const CONNECTIONS = Number(process.env.CONNECTIONS) || 50;
const SECONDS = Number(process.env.SECONDS) || 10;

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The test server did not start. Is MongoDB running?");
}

async function main() {
  const server = spawn(process.execPath, ["--import", "tsx", path.join(__dirname, "../test/e2e-server.js")], {
    env: { ...process.env, PORT: String(PORT), MONGODB_URI_E2E: process.env.MONGODB_URI_E2E || "mongodb://127.0.0.1:27017/locoman_load" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    await waitForServer();
    const headers = { "content-type": "application/json" };
    const signUp = await fetch(`${BASE}/api/auth/register`, { method: "POST", headers, body: JSON.stringify({ username: "load-user", password: "load-password-1" }) });
    const cookie = signUp.headers.get("set-cookie").split(";")[0];
    for (let i = 0; i < 10; i++)
      await fetch(`${BASE}/api/trips/generate`, { method: "POST", headers: { ...headers, cookie }, body: JSON.stringify({ destination: `City ${i}`, days: 1 }) });

    const scenarios = [
      ["Process only: GET /api/health/live", { url: "/api/health/live" }],
      ["Session check: GET /api/auth/me", { url: "/api/auth/me", headers: { cookie } }],
      ["10 trips: GET /api/trips", { url: "/api/trips", headers: { cookie } }],
      // bcrypt is slow on purpose. Few connections, because the login rate limit counts
      // attempts still in progress and would answer 429 instead.
      ["Password check: POST /api/auth/login (8 connections)", { connections: 8, url: "/api/auth/login", method: "POST", headers, body: JSON.stringify({ username: "load-user", password: "load-password-1" }) }],
    ];

    console.log(`${os.cpus()[0].model}, ${os.cpus().length} cores, Node ${process.version}`);
    console.log(`${CONNECTIONS} connections, ${SECONDS} s each, server and load tool on the same machine\n`);
    console.log("| Scenario | Requests/s | p50 ms | p97.5 ms | p99 ms | Failed |");
    console.log("|---|---|---|---|---|---|");
    for (const [name, options] of scenarios) {
      const result = await autocannon({ ...options, url: BASE + options.url, connections: options.connections || CONNECTIONS, duration: SECONDS });
      const failed = result.errors + result.non2xx;
      console.log(`| ${name} | ${Math.round(result.requests.average)} | ${result.latency.p50} | ${result.latency.p97_5} | ${result.latency.p99} | ${failed} |`);
    }
  } finally {
    server.kill();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
