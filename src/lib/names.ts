import crypto from "node:crypto";
import type { UserDocument } from "../../models/User";
import User from "../../models/User";
import Trip from "../../models/Trip";

// "Asha" and "asha" count as the same name, so nobody can pose as someone else.
export const ANY_CASE = { locale: "en", strength: 2 };

export const nameTaken = async (name: string) =>
  Boolean(await User.exists({ $or: [{ username: name }, { displayName: name }] }).collation(ANY_CASE));

// Trip members see this name. A username can be an email address, which is private.
export const shownName = (user: Pick<UserDocument, "username" | "displayName">) => user.displayName || user.username;

// Gives an account whose username is an email a separate name to show, and puts that name
// in trips where the email was already used.
export async function ensureDisplayName(user: UserDocument, givenName = "") {
  if (user.displayName || !user.username.includes("@")) return;
  const base = (givenName.trim() || user.username.split("@")[0].split(/[._+-]/)[0] || "traveller").slice(0, 40);
  const id = String(user._id);
  const old = user.username;
  const mine = { $or: [{ owner: id }, { "members.user": id }, { "comments.user": id }, { people: old }] };
  let name = base;
  // Names identify people in expenses, so a friend already listed under this name must stay separate.
  while ((await nameTaken(name)) || (await Trip.exists({ $and: [mine, { people: name }] })))
    name = `${base}-${crypto.randomBytes(3).toString("hex")}`;

  // Claimed first, so two requests at once cannot pick different names.
  const claimed = await User.updateOne({ _id: user._id, displayName: { $exists: false } }, { $set: { displayName: name } });
  if (!claimed.modifiedCount) return;
  try {
    // One update per list: older trips do not have all of them.
    await Trip.bulkWrite([
      { updateMany: { filter: { "members.user": id }, update: { $set: { "members.$[m].name": name } }, arrayFilters: [{ "m.user": id }] } },
      { updateMany: { filter: { "comments.user": id }, update: { $set: { "comments.$[c].name": name } }, arrayFilters: [{ "c.user": id }] } },
      { updateMany: { filter: { people: old }, update: { $set: { "people.$[p]": name } }, arrayFilters: [{ p: old }] } },
      { updateMany: { filter: { "expenses.paidBy": old }, update: { $set: { "expenses.$[e].paidBy": name } }, arrayFilters: [{ "e.paidBy": old }] } },
      { updateMany: { filter: { "expenses.splitAmong": old }, update: { $set: { "expenses.$[].splitAmong.$[p]": name } }, arrayFilters: [{ p: old }] } },
    ]);
  } catch (err) {
    // Take the name back, so the next visit tries again.
    await User.updateOne({ _id: user._id }, { $unset: { displayName: 1 } });
    throw err;
  }
  user.displayName = name;
}
