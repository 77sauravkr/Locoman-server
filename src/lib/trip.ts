import type { TripDay, TripItem } from "../types";
import crypto from "node:crypto";

const MAX_DAYS = 30;
const MAX_ITEMS = 20;
const MAX_PEOPLE = 30;

const newId = () => crypto.randomBytes(8).toString("hex");
const text = (value: unknown, max: number): string => (typeof value === "string" ? value.trim().slice(0, max) : "");
// `any[]` because items come from a request or a model: each field is checked before use.
const list = (value: unknown, max: number): any[] => (Array.isArray(value) ? value.slice(0, max) : []);
const coordinate = (value: unknown, limit: number) =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit ? value : undefined;
const isDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

// Used for both user edits and AI output: neither is trusted to have the right shape.
function cleanDays(days: unknown): TripDay[] {
  // Votes and comments belong to an id, so no two places may share one.
  const used = new Set<string>();
  const ownId = (id: unknown) => {
    const next = typeof id === "string" && /^[a-f0-9]{1,32}$/.test(id) && !used.has(id) ? id : newId();
    used.add(next);
    return next;
  };
  return list(days, MAX_DAYS).map((d, i) => ({
    title: text(d?.title, 100) || `Day ${i + 1}`,
    items: list(d?.items, MAX_ITEMS)
      .map((it) => {
        const lat = coordinate(it?.lat, 90);
        const lng = coordinate(it?.lng, 180);
        return {
          id: ownId(it?.id),
          time: text(it?.time, 20),
          name: text(it?.name, 120),
          notes: text(it?.notes, 500),
          ...(lat !== undefined && lng !== undefined && { lat, lng }),
        };
      })
      .filter((it) => it.name),
  }));
}

// Gives places the AI kept their old id, so their votes and comments stay. Each old id is
// used once: a plan can have "Breakfast" on every day.
function keepIds(before: { items: Pick<TripItem, "id" | "name">[] }[], after: TripDay[]): TripDay[] {
  const ids = new Map<string, string[]>();
  for (const { id, name } of before.flatMap((d) => d.items)) {
    const key = String(name).toLowerCase();
    ids.set(key, [...(ids.get(key) || []), id]);
  }
  return after.map((day) => ({
    ...day,
    items: day.items.map((item) => ({ ...item, id: ids.get(item.name.toLowerCase())?.shift() || newId() })),
  }));
}

// Whole paise, or undefined when it is not a usable amount.
const cleanAmount = (value: unknown) =>
  Number.isInteger(value) && (value as number) > 0 && (value as number) <= 1_000_000_000 ? (value as number) : undefined;

const cleanPeople = (people: unknown): string[] => [...new Set(list(people, MAX_PEOPLE).map((p) => text(p, 64)).filter(Boolean))];

const cleanPacking = (packing: unknown) =>
  list(packing, 100)
    .map((p) => ({
      id: /^[a-f0-9]{1,32}$/.test(p?.id) ? p.id : newId(),
      text: text(typeof p === "string" ? p : p?.text, 100),
      done: p?.done === true,
    }))
    .filter((p) => p.text);

const cleanIdeas = (ideas: unknown) =>
  list(ideas, 8)
    .map((i) => ({
      place: text(i?.place, 100),
      why: text(i?.why, 400),
      cost: text(i?.cost, 80),
      bestTime: text(i?.bestTime, 80),
      highlights: list(i?.highlights, 5).map((h: unknown) => text(h, 120)).filter(Boolean),
    }))
    .filter((i) => i.place);

export { MAX_PEOPLE, newId, text, cleanDays, keepIds, cleanAmount, cleanPeople, cleanPacking, cleanIdeas, isDate };
