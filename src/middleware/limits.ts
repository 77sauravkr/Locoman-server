import type { Options } from "express-rate-limit";
import type { Config } from "../config";
import rateLimit from "express-rate-limit";
import Usage from "../../models/Usage";
import { HttpError, asyncHandler } from "./errors";

const limiter = (options: Partial<Options>) =>
  rateLimit({
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests. Please wait a bit and try again." },
    ...options,
  });

// Counts are stored in MongoDB so a restart does not reset the spending cap.
async function consume(key: string, limit: number) {
  const usage = await Usage.findOneAndUpdate(
    { key },
    { $inc: { count: 1 }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true, new: true },
  );
  return (usage?.count ?? 0) <= limit;
}

const dailyQuota = (config: Config) =>
  asyncHandler(async (req, res, next) => {
    const day = new Date().toISOString().slice(0, 10);
    if (!(await consume(`user:${req.user.id}:${day}`, config.userDailyLimit)))
      throw new HttpError(429, "You have reached today's message limit. Try again tomorrow.");
    if (!(await consume(`global:${day}`, config.globalDailyLimit)))
      throw new HttpError(429, "LocoMan is very busy today. Please try again tomorrow.");
    next();
  });

export { limiter, dailyQuota };
