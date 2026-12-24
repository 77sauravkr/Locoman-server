// One-time clean-up: gives every account whose username is an email a separate name to show.
// Accounts also get one on their next visit; this covers people who have not come back.
// Run: npm run display-names (uses MONGODB_URI)
import "dotenv/config";
import mongoose from "mongoose";
import User from "../models/User";
import { ensureDisplayName } from "../src/lib/names";

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("Set MONGODB_URI");
  await mongoose.connect(process.env.MONGODB_URI);
  const users = await User.find({ username: /@/, displayName: { $exists: false } });
  for (const user of users) await ensureDisplayName(user);
  console.log(`${users.length} account(s) updated`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
