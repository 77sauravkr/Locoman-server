const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const mongoose = require("mongoose");
const { createApp } = require("../src/app");
const { loadConfig } = require("../src/config");

// Each test here covers a fault that was found in an audit.
const URI = process.env.MONGODB_URI_TEST || "mongodb://127.0.0.1:27017/locoman_test";
const config = loadConfig({ MONGODB_URI: URI, JWT_SECRET: "test-secret-that-is-long-enough-0123456789", GEMINI_API_KEY: "test", REGISTER_HOURLY_LIMIT: "1000" });
const outage = () => Object.assign(new Error("upstream"), { status: 503 });

let failAt = "";
let planned;
const ai = {
  async *streamReply() {
    if (failAt === "start") throw outage();
    yield "Half an answer";
    if (failAt === "middle") throw outage();
    await new Promise((resolve) => setTimeout(resolve, 50));
  },
  planTrip: async (r) => {
    planned = r;
    return { title: "Agra", days: [{ title: "Day 1", items: [{ name: "Breakfast" }, { name: "Fort" }] }, { title: "Day 2", items: [{ name: "Breakfast" }] }] };
  },
  reviseTrip: async () => ({ days: [{ title: "Day 1", items: [{ name: "Breakfast" }, { name: "Taj Mahal" }] }, { title: "Day 2", items: [{ name: "Breakfast" }] }] }),
};
const verifyGoogle = async (credential) => {
  const [sub, email, name] = credential.split("|");
  if (!email) throw new Error("bad token");
  return { sub, email, name };
};
const newApp = () => createApp({ config, ai, places: {}, verifyGoogle });
const app = newApp();
const { Chat, Trip, Usage, User } = mongoose.models;

before(() => mongoose.connect(URI, { serverSelectionTimeoutMS: 3000 }));
beforeEach(async () => {
  failAt = "";
  await mongoose.connection.db.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});
after(async () => {
  await mongoose.connection.db.dropDatabase();
  await mongoose.disconnect();
});

async function signUp(username = "asha") {
  const agent = request.agent(app);
  await agent.post("/api/auth/register").send({ username, password: "password123" }).expect(200);
  return agent;
}
const generate = async (agent, extra) => (await agent.post("/api/trips/generate").send({ destination: "Agra", days: 2, ...extra }).expect(200)).body.trip;
const invite = async (agent, url) => (await agent.post(`${url}/invite`).expect(200)).body.trip.inviteToken;
const events = (res) => res.text.split("\n\n").filter(Boolean).map((line) => JSON.parse(line.replace(/^data: /, "")));
const used = async () => (await Usage.find()).map((u) => u.count);

test("friends see a name, never the email someone signs in with", async () => {
  const asha = await signUp();
  const trip = await generate(asha);
  const token = await invite(asha, `/api/trips/${trip.id}`);
  const google = request.agent(app);
  const { user } = (await google.post("/api/auth/google").send({ credential: "s1|private.person@example.com|Priya" }).expect(200)).body;
  assert.equal(user.displayName, "Priya");
  const mail = await signUp("ravi.k@example.com");
  for (const agent of [google, mail]) await agent.post("/api/trips/join").send({ token }).expect(200);
  const seen = await asha.get(`/api/trips/${trip.id}`).expect(200);
  assert.doesNotMatch(seen.text, /example\.com/);
  assert.deepEqual(seen.body.trip.people, ["asha", "Priya", "ravi"]);
  // Signing in with the email still works.
  await request(app).post("/api/auth/login").send({ username: "ravi.k@example.com", password: "password123" }).expect(200);
});

test("an email already used in trips is replaced on the next visit", async () => {
  const mail = await signUp("ravi@example.com");
  const { _id } = (await mail.get("/api/auth/me")).body.user;
  await User.updateOne({ _id }, { $unset: { displayName: 1 } });
  await signUp("ravi"); // the obvious name is taken
  const email = "ravi@example.com";
  const expense = { id: "e1", description: "Cab", amount: 100, paidBy: email, splitAmong: [email, "Meera"] };
  // Written directly, without the lists that were added to the model later.
  await Trip.collection.insertOne({ owner: String(_id), title: "Old", people: [email, "Meera"], members: [], expenses: [expense], version: 1 });
  const [first, second] = await Promise.all([mail.get("/api/auth/me").expect(200), mail.get("/api/auth/me").expect(200)]);
  assert.equal(first.status + second.status, 400);
  const { displayName } = (await mail.get("/api/auth/me")).body.user;
  assert.match(displayName, /^ravi-[0-9a-f]{6}$/);
  const trip = await Trip.findOne({ title: "Old" });
  assert.deepEqual([...trip.people], [displayName, "Meera"]);
  assert.equal(trip.expenses[0].paidBy, displayName);
  assert.deepEqual([...trip.expenses[0].splitAmong], [displayName, "Meera"]);
});

test("a name that differs only in capitals is taken", async () => {
  await signUp("asha");
  await request(app).post("/api/auth/register").send({ username: "Asha", password: "password123" }).expect(409);
});

test("packing, people and budget changes do not block a plan edit", async () => {
  const asha = await signUp("asha");
  const ravi = await signUp("ravi");
  const trip = await generate(asha);
  const url = `/api/trips/${trip.id}`;
  await ravi.post("/api/trips/join").send({ token: await invite(asha, url) }).expect(200);
  await Trip.collection.updateMany({}, { $unset: { packingVersion: 1 } }); // as in older trips
  await ravi.patch(url).send({ packingVersion: 0, packing: [{ text: "Socks", done: true }] }).expect(200);
  await ravi.patch(url).send({ packingVersion: 0, packing: [] }).expect(409);
  await ravi.post(`${url}/people`).send({ name: "Meera" }).expect(200);
  await ravi.post(`${url}/people`).send({ name: " " }).expect(400);
  await ravi.patch(url).send({ budget: 500000 }).expect(200);
  await ravi.patch(url).send({ budget: -5 }).expect(400);
  await asha.patch(url).send({ version: trip.version, days: trip.days }).expect(200);
  await ravi.patch(url).send({ version: trip.version, days: [] }).expect(409);
  await ravi.patch(url).send({ packing: [] }).expect(400);
  const now = (await asha.get(url)).body.trip;
  assert.deepEqual([now.budget, now.packing.length, now.people], [500000, 1, ["asha", "ravi", "Meera"]]);
  await (await signUp("stranger")).post(`${url}/people`).send({ name: "x" }).expect(404);
});

test("an answer that breaks off is saved; an outage does not use up the quota", async () => {
  const agent = await signUp();
  failAt = "middle";
  const last = events(await agent.post("/api/chats/half/messages").send({ text: "hi" }).expect(200)).at(-1);
  assert.equal(last.done, true);
  assert.match(last.interrupted, /stopped early/);
  assert.equal((await agent.get("/api/chats/half").expect(200)).body.messages[1].text, "Half an answer");
  assert.deepEqual(await used(), [1, 1]);
  failAt = "start";
  assert.match(events(await agent.post("/api/chats/none/messages").send({ text: "hi" }).expect(200))[0].error, /very busy/);
  await agent.get("/api/chats/none").expect(404);
  assert.deepEqual(await used(), [1, 1]);
});

test("two first messages at once share one chat", async () => {
  const agent = await signUp();
  await Promise.all(["one", "two"].map((text) => agent.post("/api/chats/same/messages").send({ text }).expect(200)));
  assert.equal(await Chat.countDocuments({ chatId: "same" }), 1);
  assert.equal((await agent.get("/api/chats/same")).body.messages.length, 4);
});

test("places with the same name keep separate ids after an AI change", async () => {
  const agent = await signUp();
  const trip = await generate(agent);
  const { days } = (await agent.post(`/api/trips/${trip.id}/revise`).send({ instruction: "add the Taj" }).expect(200)).body;
  const idsOf = (list) => list.flatMap((d) => d.items.map((i) => i.id));
  const [before, now] = [idsOf(trip.days), idsOf(days)];
  assert.deepEqual([now[0], now[2]], [before[0], before[2]]);
  assert.equal(new Set(now).size, 3);
  assert.ok(!before.includes(now[1]));
});

test("the planner gets the dates, and the budget is kept", async () => {
  const agent = await signUp();
  const trip = await generate(agent, { startDate: "2027-01-01", budgetAmount: 1000000 });
  assert.equal(planned.startDate, "2027-01-01");
  assert.equal(planned.budget, "₹10000");
  assert.equal(trip.budget, 1000000);
  const token = (await agent.post(`/api/trips/${trip.id}/public`)).body.trip.publicToken;
  assert.equal((await request(app).get(`/api/public/trips/${token}`)).body.trip.budget, undefined);
});

test("an expense can be changed, by the trip's people only", async () => {
  const agent = await signUp();
  const url = `/api/trips/${(await generate(agent)).id}`;
  const body = { description: "Hotel", amount: 5000, original: "1 USD", paidBy: "asha", splitAmong: ["asha"] };
  await agent.post(`${url}/expenses`).send(body).expect(200);
  const added = (await agent.post(`${url}/expenses`).send({ ...body, description: "Cab" }).expect(200)).body.trip.expenses;
  const changed = (await agent.put(`${url}/expenses/${added[1].id}`).send({ ...body, description: "Taxi", amount: 700 }).expect(200)).body.trip.expenses;
  assert.deepEqual(changed.map((e) => [e.description, e.amount, e.original]), [["Hotel", 5000, "1 USD"], ["Taxi", 700, "1 USD"]]);
  await agent.put(`${url}/expenses/${added[1].id}`).send({ ...body, amount: 0 }).expect(400);
  await agent.put(`${url}/expenses/nope`).send(body).expect(404);
  await (await signUp("stranger")).put(`${url}/expenses/${added[1].id}`).send(body).expect(404);
});

test("login attempts are counted across server instances", async () => {
  await signUp();
  const apps = [newApp(), newApp()];
  const attempt = (i, password) => request(apps[i % 2]).post("/api/auth/login").send({ username: "asha", password });
  for (let i = 0; i < 10; i++) await attempt(i, "wrong-password").expect(401);
  await attempt(0, "password123").expect(429);
  await attempt(1, "password123").expect(429);
  const rows = await mongoose.models.RateLimit.find();
  assert.ok(rows.length && !JSON.stringify(rows).includes("asha"));
  // A finished window starts again from one.
  await mongoose.models.RateLimit.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
  await attempt(0, "password123").expect(200);
});
