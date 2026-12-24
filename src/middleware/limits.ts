import type { Request } from "express";
import type { Options, Store } from "express-rate-limit";
import crypto from "node:crypto";
import type { Config } from "../config";
import rateLimit from "express-rate-limit";
import Usage from "../../models/Usage";
import RateLimit from "../../models/RateLimit";
import { HttpError, asyncHandler } from "./errors";

const limiter = (options: Partial<Options>) =>
  rateLimit({
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests. Please wait a bit and try again." },
    ...options,
  });

// Counts in MongoDB instead of memory, so every serverless instance sees the same number.
// Keys hold addresses and usernames, so only their hash is stored.
function sharedStore(name: string): Store {
  let windowMs = 60_000;
  const keyOf = (key: string) => `${name}:${crypto.createHash("sha256").update(key).digest("hex")}`;
  const hit = (key: string) => {
    const now = new Date();
    const running = { $gt: ["$expiresAt", now] };
    return RateLimit.findOneAndUpdate(
      { key: keyOf(key) },
      [
        {
          $set: {
            count: { $cond: [running, { $add: ["$count", 1] }, 1] },
            expiresAt: { $cond: [running, "$expiresAt", new Date(now.getTime() + windowMs)] },
          },
        },
      ],
      { upsert: true, returnDocument: "after", updatePipeline: true },
    );
  };
  return {
    init: (options) => {
      windowMs = options.windowMs;
    },
    increment: async (key) => {
      // Two first hits can both try to create the row; the loser finds it on the second try.
      const row = await hit(key).catch((err) => {
        if (err.code === 11000) return hit(key);
        throw err;
      });
      return { totalHits: row!.count, resetTime: row!.expiresAt ?? undefined };
    },
    decrement: async (key) => {
      await RateLimit.updateOne({ key: keyOf(key), count: { $gt: 0 } }, { $inc: { count: -1 } });
    },
    resetKey: async (key) => {
      await RateLimit.deleteOne({ key: keyOf(key) });
    },
  };
}

// Counts are stored in MongoDB so a restart does not reset the spending cap.
async function consume(key: string, limit: number) {
  const usage = await Usage.findOneAndUpdate(
    { key },
    { $inc: { count: 1 }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true, returnDocument: "after" },
  );
  return (usage?.count ?? 0) <= limit;
}

const dailyQuota = (config: Config) =>
  asyncHandler(async (req, res, next) => {
    const day = new Date().toISOString().slice(0, 10);
    const keys = [`user:${req.user.id}:${day}`, `global:${day}`];
    req.refundQuota = () => Usage.updateMany({ key: { $in: keys }, count: { $gt: 0 } }, { $inc: { count: -1 } });
    if (!(await consume(keys[0], config.userDailyLimit)))
      throw new HttpError(429, "You have reached today's message limit. Try again tomorrow.");
    if (!(await consume(keys[1], config.globalDailyLimit)))
      throw new HttpError(429, "LocoMan is very busy today. Please try again tomorrow.");
    next();
  });

// An outage of the AI service should not cost the user a message. Only outages are given
// back: a request that fails for another reason still cost a call.
async function refundIfOutage(req: Request, err: unknown) {
  const { status = 0 } = (err ?? {}) as { status?: number };
  if (err instanceof HttpError || (status !== 429 && status < 500)) return;
  await req.refundQuota?.().catch((failed) => req.log.error({ err: failed }, "Quota refund failed"));
}

export { limiter, sharedStore, dailyQuota, refundIfOutage };
