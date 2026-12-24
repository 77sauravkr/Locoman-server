// The real API with the outside services faked, for browser and load tests.
// It wipes its database on start, so it only accepts one on this machine.
const mongoose = require("mongoose");
const { createApp } = require("../src/app");
const { loadConfig } = require("../src/config");

const uri = process.env.MONGODB_URI_E2E || "mongodb://127.0.0.1:27017/locoman_e2e";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) throw new Error("e2e server only uses a local database");

const config = loadConfig({
  MONGODB_URI: uri,
  JWT_SECRET: "local-test-secret-never-used-anywhere-else-0123",
  GEMINI_API_KEY: "fake",
  REGISTER_HOURLY_LIMIT: "100000",
  USER_DAILY_LIMIT: "100000",
  GLOBAL_DAILY_LIMIT: "100000",
});

const days = [
  {
    title: "Day 1",
    items: [
      { time: "09:00", name: "Amber Fort", notes: "Go early", lat: 26.985, lng: 75.851 },
      { time: "13:00", name: "Hawa Mahal", lat: 26.924, lng: 75.827 },
    ],
  },
];

const ai = {
  async *streamReply(history) {
    yield "Fake guide answer about ";
    if (history.at(-1).content === "break off") throw Object.assign(new Error("fake outage"), { status: 503 });
    yield history.at(-1).content;
  },
  transcribe: async () => "Best food in Jaipur?",
  planTrip: async () => ({ title: "Jaipur getaway", days }),
  reviseTrip: async () => ({ days: [{ title: "Relaxed day", items: [{ time: "10:00", name: "City Palace" }] }] }),
  recommend: async () => ({
    suggestions: [{ place: "Pushkar", why: "A calm lake town.", cost: "₹8,000", bestTime: "Nov-Feb", highlights: ["Pushkar Lake"] }],
  }),
  packingList: async () => ({ items: ["Sunscreen", "Walking shoes"] }),
};

const places = {
  weather: async (place) => ({ place, days: [] }),
  rates: async (base) => ({ base, rates: { [base]: 1, INR: base === "INR" ? 1 : 80 } }),
  locate: async () => ({ lat: 26.9, lng: 75.8, label: "Jaipur" }),
};

mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 }).then(async () => {
  await mongoose.connection.db.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  const port = Number(process.env.PORT) || 10100;
  createApp({ config, ai, places }).listen(port, () => console.log(`Test API on port ${port}`));
});
