// The real API with sample AI answers, used to record the demo (client/demo/capture.mjs).
// No Gemini key or cost. Weather, exchange rates and place lookup are the real public services.
// It wipes its database on start, so it only accepts one on this machine.
const mongoose = require("mongoose");
const { createApp } = require("../src/app");
const { loadConfig } = require("../src/config");
const { createPlaces } = require("../src/services/places");

const uri = process.env.MONGODB_URI_E2E || "mongodb://127.0.0.1:27017/locoman_demo";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) throw new Error("demo server only uses a local database");

const config = loadConfig({
  MONGODB_URI: uri,
  JWT_SECRET: "local-demo-secret-never-used-anywhere-else-0123",
  GEMINI_API_KEY: "fake",
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const maps = (name) => `[${name}](https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} Jaipur`).replaceAll("%20", "+")})`;

function answer({ content, image }, location) {
  if (image)
    return `### What I can see\nA tall pink sandstone facade with rows of small latticed windows, under a clear blue sky. This looks like ${maps("Hawa Mahal")} in Jaipur.\n\n**Good to know**\n- Best light for photos is early morning.\n- The view from the cafés across the road is the classic one.\n- Please check current timings and ticket prices before you go.`;
  if (location)
    return `### Food near you (location is approximate)\n- ${maps("Laxmi Misthan Bhandar")}: thali and sweets in Johari Bazaar\n- ${maps("Rawat Mishthan Bhandar")}: famous for pyaaz kachori\n- ${maps("Tapri Central")}: chai with a view`;
  if (/street food/i.test(content))
    return `Jaipur mein yeh zaroor try karo:\n\n1. **Pyaaz kachori** at ${maps("Rawat Mishthan Bhandar")}\n2. **Lassi** at ${maps("Lassiwala")}\n3. **Ghewar** from ${maps("Laxmi Misthan Bhandar")}\n\nSubah jaldi jao, bheed kam milti hai.`;
  return `## 2 days in Jaipur under ₹6,000\n\n**Day 1:** ${maps("Amber Fort")} in the morning, then ${maps("Jal Mahal")} and ${maps("Hawa Mahal")}.\n\n**Day 2:** ${maps("City Palace")}, ${maps("Jantar Mantar")} and an evening at ${maps("Nahargarh Fort")}.\n\n| Expense | Rough cost |\n|---|---|\n| Stay (1 night) | ₹1,500 |\n| Food | ₹1,400 |\n| Local travel | ₹1,200 |\n| Entry tickets | ₹900 |\n| **Total** | **₹5,000** |\n\nCheck ticket prices and opening hours before you travel.`;
}

const stop = (time, name, notes, lat, lng) => ({ time, name, notes, lat, lng });
// Day 1 is deliberately out of order, so "Shorten route" has something to do.
const days = [
  {
    title: "Day 1: Forts and the Pink City",
    items: [
      stop("09:00", "Amber Fort", "Go early to avoid the heat and crowds", 26.9855, 75.8513),
      stop("12:00", "Albert Hall Museum", "Indo-Saracenic building with a good collection", 26.9116, 75.8195),
      stop("14:30", "Jal Mahal", "Photo stop by the lake", 26.9535, 75.8462),
      stop("16:00", "Hawa Mahal", "Best seen from across the road", 26.9239, 75.8267),
    ],
  },
  {
    title: "Day 2: Royal Jaipur",
    items: [
      stop("09:30", "City Palace", "Allow two hours", 26.9258, 75.8236),
      stop("12:00", "Jantar Mantar", "A guide helps explain the instruments", 26.9248, 75.8246),
      stop("17:00", "Nahargarh Fort", "Sunset over the city", 26.9372, 75.8156),
    ],
  },
];

const ai = {
  async *streamReply(history, { location } = {}) {
    await wait(500);
    for (const part of answer(history.at(-1), location).match(/[\s\S]{1,14}/g)) {
      yield part;
      await wait(25);
    }
  },
  transcribe: async () => "Jaipur mein best street food kya hai?",
  planTrip: async () => {
    await wait(1200);
    return { title: "Jaipur in 2 days", days };
  },
  reviseTrip: async (request) => {
    await wait(1200);
    const day2 = {
      title: "Day 2: Slow and tasty",
      items: [
        stop("10:00", "City Palace", "Take it slowly", 26.9258, 75.8236),
        stop("13:00", "Laxmi Misthan Bhandar", "Rajasthani thali lunch", 26.9196, 75.8268),
        stop("17:00", "Nahargarh Fort", "Sunset over the city", 26.9372, 75.8156),
      ],
    };
    return { days: [request.days[0], day2] };
  },
  recommend: async () => {
    await wait(1200);
    const idea = (place, why, cost, bestTime, highlights) => ({ place, why, cost, bestTime, highlights });
    return {
      suggestions: [
        idea("Udaipur", "Lakes and palaces at an easy pace.", "₹12,000", "October to March", ["Lake Pichola", "City Palace", "Sajjangarh sunset"]),
        idea("Hampi", "Ruins among giant boulders, great for history lovers.", "₹10,000", "November to February", ["Virupaksha Temple", "Stone Chariot", "Matanga Hill"]),
        idea("Rishikesh", "River, yoga and adventure on a small budget.", "₹9,000", "September to April", ["River rafting", "Ganga aarti", "Beatles Ashram"]),
      ],
    };
  },
  packingList: async () => ({
    items: ["Light cotton clothes", "A warm layer for the evening", "Comfortable walking shoes", "Sunscreen", "Sunglasses", "Water bottle", "ID proof", "Phone charger and power bank"],
  }),
};

mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 }).then(async () => {
  await mongoose.connection.db.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  const port = Number(process.env.PORT) || 10100;
  createApp({ config, ai, places: createPlaces() }).listen(port, () => console.log(`Demo API on port ${port}`));
});
