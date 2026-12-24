import mongoose from "mongoose";

const rateLimitSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
  // MongoDB removes the row once this has passed.
  expiresAt: { type: Date, expires: 0 },
});

export default mongoose.model("RateLimit", rateLimitSchema);
