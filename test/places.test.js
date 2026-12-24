const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPlaces } = require("../src/services/places");
const { cached } = require("../src/lib/cache");

test("weather uses the position found on the map, and results are reused", async () => {
  const urls = [];
  const get = async (url) => {
    urls.push(url);
    if (url.includes("nominatim")) return url.includes("Nowhere") ? [] : [{ lat: "15.6", lon: "73.9", display_name: "North Goa, Goa, India" }];
    return { daily: { time: ["2027-01-01"], weather_code: [0], temperature_2m_max: [30], temperature_2m_min: [20], precipitation_probability_max: [5] } };
  };
  const places = createPlaces({ get, gapMs: 1 });
  const weather = await places.weather("North Goa");
  assert.equal(weather.place, "North Goa, Goa, India");
  assert.equal(weather.days.length, 1);
  assert.match(urls[1], /latitude=15\.6&longitude=73\.9/);
  await places.weather("north goa ");
  await places.locate("North Goa");
  assert.equal(urls.length, 2);
  assert.equal(await places.weather("Nowhere"), null);
});

test("map searches keep their distance from each other", async () => {
  const at = [];
  const places = createPlaces({ get: async () => (at.push(Date.now()), []), gapMs: 60 });
  await Promise.all(["a", "b", "c"].map((q) => places.locate(q)));
  assert.ok(at[1] - at[0] >= 50 && at[2] - at[1] >= 50, String(at));
});

test("a failed lookup is not remembered, and old entries make room", async () => {
  let calls = 0;
  const load = cached(1000, async (key) => {
    if (++calls === 1) throw new Error("down");
    return key;
  }, 2);
  await assert.rejects(load("a"));
  assert.equal(await load("a"), "a");
  await load("b");
  await load("c");
  await load("a");
  assert.equal(calls, 5);
});
