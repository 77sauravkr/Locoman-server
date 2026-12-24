import type { Request, Response } from "express";
import type { UpdateQuery } from "mongoose";
import type { TripDocument } from "../../models/Trip";
import type { Ai, Config, UpstreamError } from "../types";
import crypto from "node:crypto";
import express from "express";
import Trip from "../../models/Trip";
import { limiter, dailyQuota, refundIfOutage } from "../middleware/limits";
import { HttpError, asyncHandler } from "../middleware/errors";
import { MAX_PEOPLE, newId, text, cleanDays, keepIds, cleanAmount, cleanPeople, cleanPacking, cleanIdeas, isDate } from "../lib/trip";

const MAX_TRIPS = 50;
const MAX_MEMBERS = 20;
const MAX_EXPENSES = 300;
const MAX_COMMENTS = 500;
const ID = /^[a-f0-9]{24}$/;
const rupees = (paise?: number | null) => (paise ? `₹${paise / 100}` : "");

export default ({ config, ai }: { config: Config; ai: Ai }) => {
  const router = express.Router();
  const joinLimit = limiter({ windowMs: 15 * 60 * 1000, limit: 20, keyGenerator: (req) => req.user.id });
  const generateLimit = limiter({ windowMs: 60 * 1000, limit: 8, keyGenerator: (req) => req.user.id });

  // A trip is visible to its owner and members only.
  const access = (req: Request) => {
    if (!ID.test(req.params.id)) throw new HttpError(404, "Trip not found");
    return { _id: req.params.id, $or: [{ owner: req.user.id }, { "members.user": req.user.id }] };
  };
  const find = async (req: Request) => {
    const trip = await Trip.findOne(access(req));
    if (!trip) throw new HttpError(404, "Trip not found");
    return trip;
  };
  const findOwned = async (req: Request) => {
    const trip = await find(req);
    if (trip.owner !== req.user.id) throw new HttpError(403, "Only the person who created this trip can do that");
    return trip;
  };

  const view = (trip: TripDocument, req: Request) => {
    const isOwner = trip.owner === req.user.id;
    return {
      id: String(trip._id),
      title: trip.title,
      destination: trip.destination || "",
      startDate: trip.startDate || "",
      budget: trip.budget ?? null,
      days: trip.days,
      packing: trip.packing,
      packingVersion: trip.packingVersion,
      votes: trip.votes.map((v) => ({ itemId: v.itemId, mine: v.user === req.user.id })),
      comments: trip.comments.map((c) => ({ id: c.id, itemId: c.itemId, name: c.name, text: c.text, canDelete: isOwner || c.user === req.user.id })),
      updatedAt: trip.updatedAt,
      people: trip.people,
      expenses: trip.expenses.map(({ id, description, amount, original, paidBy, splitAmong }) => ({ id, description, amount, original, paidBy, splitAmong })),
      members: trip.members.map((m) => ({ id: m.user, name: m.name })),
      role: isOwner ? "owner" : "member",
      version: trip.version,
      ...(isOwner && { inviteToken: trip.inviteToken || null, publicToken: trip.publicToken || null }),
    };
  };

  const checkRoom = asyncHandler(async (req, res, next) => {
    if ((await Trip.countDocuments({ owner: req.user.id })) >= MAX_TRIPS)
      throw new HttpError(409, "Trip limit reached. Delete an old trip first.");
    next();
  });

  const create = (req: Request, { title, destination, startDate, budgetAmount, days }: { title?: unknown; destination: string; startDate?: unknown; budgetAmount?: unknown; days: unknown }) =>
    Trip.create({
      owner: req.user.id,
      title: text(title, 100) || `Trip to ${destination}`,
      destination,
      startDate: isDate(startDate) ? startDate : "",
      budget: cleanAmount(budgetAmount),
      days: cleanDays(days),
      people: [req.user.username],
    });

  // Every AI call is rate limited, counted against the daily quota and has its errors reworded.
  const quota = dailyQuota(config);
  const askAi = async (req: Request, run: () => Promise<unknown>, failed = "The AI could not do that right now. Please try again."): Promise<any> => {
    try {
      return await run();
    } catch (caught) {
      const err = caught as UpstreamError;
      req.log.error({ err, upstreamStatus: err.status }, "Trip AI request failed");
      await refundIfOutage(req, err);
      throw new HttpError(err.status === 429 ? 429 : 502, failed);
    }
  };

  router.post(
    "/recommend",
    generateLimit,
    quota,
    asyncHandler(async (req, res) => {
      const days = Number(req.body?.days);
      const request = {
        from: text(req.body?.from, 80),
        budget: text(req.body?.budget, 60),
        month: text(req.body?.month, 20),
        interests: text(req.body?.interests, 300),
        days: Number.isInteger(days) && days > 0 && days <= 30 ? days : 0,
      };
      const suggestions = cleanIdeas((await askAi(req, () => ai.recommend(request)))?.suggestions);
      if (!suggestions.length) throw new HttpError(502, "No suggestions this time. Please try again.");
      res.json({ suggestions });
    }),
  );

  // Returns a proposed plan; nothing changes until the user saves it.
  router.post(
    "/:id/revise",
    generateLimit,
    asyncHandler(async (req, res, next) => {
      req.trip = await find(req);
      req.instruction = text(req.body?.instruction, 300);
      if (!req.instruction) throw new HttpError(400, "Say what you want to change");
      next();
    }),
    quota,
    asyncHandler(async (req, res) => {
      const trip = req.trip!;
      const before = cleanDays(trip.toObject().days);
      const plan = await askAi(req, () =>
        ai.reviseTrip({ destination: trip.destination, startDate: trip.startDate, budget: rupees(trip.budget), days: before, instruction: req.instruction! }),
      );
      const days = keepIds(before, cleanDays(plan?.days));
      if (!days.some((d) => d.items.length)) throw new HttpError(502, "The AI could not do that right now. Please try again.");
      res.json({ days });
    }),
  );

  router.post(
    "/:id/packing",
    generateLimit,
    asyncHandler(async (req, res, next) => {
      req.trip = await find(req);
      next();
    }),
    quota,
    asyncHandler(async (req, res) => {
      const { destination, startDate, days, title } = req.trip!;
      const activities = days.flatMap((d) => d.items.map((i) => i.name)).slice(0, 30).join(", ");
      const result = await askAi(req, () => ai.packingList({ destination: destination || title, startDate, days: days.length || 1, activities }));
      const items = cleanPacking(result?.items);
      if (!items.length) throw new HttpError(502, "The AI could not do that right now. Please try again.");
      res.json({ items });
    }),
  );

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const trips = await Trip.find({ $or: [{ owner: req.user.id }, { "members.user": req.user.id }] })
        .sort({ updatedAt: -1 })
        .select("title destination startDate owner");
      res.json({
        trips: trips.map((t) => ({
          id: String(t._id),
          title: t.title,
          destination: t.destination || "",
          startDate: t.startDate || "",
          role: t.owner === req.user.id ? "owner" : "member",
        })),
      });
    }),
  );

  router.post(
    "/",
    checkRoom,
    asyncHandler(async (req, res) => {
      const destination = text(req.body?.destination, 100);
      if (!destination) throw new HttpError(400, "Destination is required");
      const trip = await create(req, { ...req.body, destination, days: [{ title: "Day 1", items: [] }] });
      res.json({ trip: view(trip, req) });
    }),
  );

  router.post(
    "/generate",
    generateLimit,
    checkRoom,
    asyncHandler(async (req, res, next) => {
      const destination = text(req.body?.destination, 100);
      const days = Number(req.body?.days);
      if (!destination) throw new HttpError(400, "Destination is required");
      if (!Number.isInteger(days) || days < 1 || days > 14) throw new HttpError(400, "Choose between 1 and 14 days");
      req.plan = {
        destination,
        days,
        startDate: isDate(req.body.startDate) ? req.body.startDate : "",
        budget: rupees(cleanAmount(req.body.budgetAmount)) || text(req.body.budget, 60),
        interests: text(req.body.interests, 300),
        notes: text(req.body.notes, 6000),
      };
      next();
    }),
    quota,
    asyncHandler(async (req, res) => {
      const request = req.plan!;
      const failed = "Could not plan the trip right now. Please try again.";
      const plan = await askAi(req, () => ai.planTrip(request), failed);
      if (!cleanDays(plan?.days).some((d) => d.items.length)) throw new HttpError(502, failed);
      const trip = await create(req, {
        title: plan.title,
        destination: request.destination,
        startDate: request.startDate,
        budgetAmount: req.body.budgetAmount,
        days: plan.days.slice(0, request.days),
      });
      res.json({ trip: view(trip, req) });
    }),
  );

  router.post(
    "/join",
    joinLimit,
    asyncHandler(async (req, res) => {
      const token = req.body?.token;
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(token))
        throw new HttpError(404, "This invite link is not valid any more");
      const trip = await Trip.findOne({ inviteToken: token });
      if (!trip) throw new HttpError(404, "This invite link is not valid any more");
      if (trip.owner !== req.user.id && !trip.members.some((m) => m.user === req.user.id)) {
        if (trip.members.length >= MAX_MEMBERS) throw new HttpError(409, "This trip is full");
        await Trip.updateOne(
          { _id: trip._id, "members.user": { $ne: req.user.id } },
          { $push: { members: { user: req.user.id, name: req.user.username } }, $addToSet: { people: req.user.username } },
        );
      }
      res.json({ id: String(trip._id) });
    }),
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      res.json({ trip: view(await find(req), req) });
    }),
  );

  // Edits carry the version they started from, so two people cannot overwrite each other unnoticed.
  // The packing list has its own version. A budget is one number, so the last one entered stays.
  router.patch(
    "/:id",
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const set: Record<string, unknown> = {};
      if (body.title !== undefined) {
        set.title = text(body.title, 100);
        if (!set.title) throw new HttpError(400, "Title is required");
      }
      if (body.destination !== undefined) set.destination = text(body.destination, 100);
      if (body.startDate !== undefined) set.startDate = isDate(body.startDate) ? body.startDate : "";
      if (body.days !== undefined) set.days = cleanDays(body.days);
      if (body.people !== undefined) set.people = cleanPeople(body.people);
      if (body.packing !== undefined) set.packing = cleanPacking(body.packing);
      const ownPacking = set.packing !== undefined && Number.isInteger(body.packingVersion);
      const plan = Object.keys(set).some((key) => key !== "packing" || !ownPacking);
      if (body.budget !== undefined) {
        set.budget = body.budget === null ? null : cleanAmount(body.budget);
        if (set.budget === undefined) throw new HttpError(400, "Enter a valid amount");
      }
      if ((plan || !Object.keys(set).length) && !Number.isInteger(body.version)) throw new HttpError(400, "Missing version");
      const trip = await Trip.findOneAndUpdate(
        {
          ...access(req),
          ...(plan && { version: body.version }),
          // Trips saved before this field existed count as 0.
          ...(ownPacking && { packingVersion: body.packingVersion || { $in: [0, null] } }),
        },
        { $set: set, $inc: { ...(plan && { version: 1 }), ...(set.packing !== undefined && { packingVersion: 1 }) } },
        { returnDocument: "after" },
      );
      if (!trip) {
        await find(req);
        throw new HttpError(409, "Someone else changed this trip. Reload to see the latest version.");
      }
      res.json({ trip: view(trip, req) });
    }),
  );

  router.delete(
    "/:id",
    asyncHandler(async (req, res) => {
      await (await findOwned(req)).deleteOne();
      res.json({ success: true });
    }),
  );

  router.post(
    "/:id/invite",
    asyncHandler(async (req, res) => {
      const trip = await findOwned(req);
      trip.inviteToken = crypto.randomBytes(18).toString("base64url");
      await trip.save();
      res.json({ trip: view(trip, req) });
    }),
  );

  router.delete(
    "/:id/invite",
    asyncHandler(async (req, res) => {
      const trip = await findOwned(req);
      trip.inviteToken = undefined;
      await trip.save();
      res.json({ trip: view(trip, req) });
    }),
  );

  router.delete(
    "/:id/members/:userId",
    asyncHandler(async (req, res) => {
      const self = req.params.userId === req.user.id;
      const trip = self ? await find(req) : await findOwned(req);
      trip.set("members", trip.members.filter((m) => m.user !== req.params.userId));
      // Turn the old link off, so a removed person cannot walk back in.
      if (!self) trip.inviteToken = undefined;
      await trip.save();
      res.json(self ? { success: true } : { trip: view(trip, req) });
    }),
  );

  // Cheap check used to notice changes by other group members.
  router.get(
    "/:id/stamp",
    asyncHandler(async (req, res) => {
      const trip = await Trip.findOne(access(req)).select("updatedAt");
      if (!trip) throw new HttpError(404, "Trip not found");
      res.json({ updatedAt: trip.updatedAt });
    }),
  );

  const itemOf = async (req: Request) => {
    const trip = await find(req);
    if (!trip.days.some((d) => d.items.some((i) => i.id === req.params.itemId)))
      throw new HttpError(404, "That place is no longer in the plan");
    return trip;
  };
  const respond = async (req: Request, res: Response, update: UpdateQuery<unknown>, filter: object = {}) => {
    const trip = await Trip.findOneAndUpdate({ ...access(req), ...filter }, update, { returnDocument: "after" });
    res.json({ trip: view(trip || (await find(req)), req) });
  };

  // PUT adds this user's vote, DELETE removes it. Both are safe to repeat.
  router.put(
    "/:id/items/:itemId/vote",
    asyncHandler(async (req, res) => {
      await itemOf(req);
      const mine = { itemId: req.params.itemId, user: req.user.id };
      await respond(req, res, { $push: { votes: mine } }, { votes: { $not: { $elemMatch: mine } } });
    }),
  );
  router.delete(
    "/:id/items/:itemId/vote",
    asyncHandler(async (req, res) => {
      await respond(req, res, { $pull: { votes: { itemId: String(req.params.itemId), user: req.user.id } } });
    }),
  );

  router.post(
    "/:id/items/:itemId/comments",
    asyncHandler(async (req, res) => {
      await itemOf(req);
      const body = text(req.body?.text, 300);
      if (!body) throw new HttpError(400, "Write a comment first");
      const comment = { id: newId(), itemId: req.params.itemId, user: req.user.id, name: req.user.username, text: body, createdAt: new Date() };
      const trip = await Trip.findOneAndUpdate(
        { ...access(req), [`comments.${MAX_COMMENTS - 1}`]: { $exists: false } },
        { $push: { comments: comment } },
        { returnDocument: "after" },
      );
      if (!trip) throw new HttpError(409, "This trip has too many comments");
      res.json({ trip: view(trip, req) });
    }),
  );
  router.delete(
    "/:id/comments/:commentId",
    asyncHandler(async (req, res) => {
      const trip = await find(req);
      const comment = trip.comments.find((c) => c.id === req.params.commentId);
      if (comment && comment.user !== req.user.id && trip.owner !== req.user.id)
        throw new HttpError(403, "You can only delete your own comments");
      await respond(req, res, { $pull: { comments: { id: String(req.params.commentId) } } });
    }),
  );

  // A public, read-only page of the plan. Off until the owner turns it on.
  router.post(
    "/:id/public",
    asyncHandler(async (req, res) => {
      const trip = await findOwned(req);
      trip.publicToken ||= crypto.randomBytes(18).toString("base64url");
      await trip.save();
      res.json({ trip: view(trip, req) });
    }),
  );
  router.delete(
    "/:id/public",
    asyncHandler(async (req, res) => {
      const trip = await findOwned(req);
      trip.publicToken = undefined;
      await trip.save();
      res.json({ trip: view(trip, req) });
    }),
  );

  // Adding a name does not touch the plan, so it needs no version.
  router.post(
    "/:id/people",
    asyncHandler(async (req, res) => {
      const name = text(req.body?.name, 64);
      if (!name) throw new HttpError(400, "Write a name first");
      const trip = await Trip.findOneAndUpdate(
        { ...access(req), [`people.${MAX_PEOPLE - 1}`]: { $exists: false } },
        { $addToSet: { people: name } },
        { returnDocument: "after" },
      );
      if (!trip) {
        await find(req);
        throw new HttpError(409, "This trip has too many people");
      }
      res.json({ trip: view(trip, req) });
    }),
  );

  const readExpense = async (req: Request) => {
    const description = text(req.body?.description, 120);
    const amount = cleanAmount(req.body?.amount);
    const original = text(req.body?.original, 40);
    const paidBy = text(req.body?.paidBy, 64);
    const splitAmong = cleanPeople(req.body?.splitAmong);
    const trip = await find(req);
    if (!description) throw new HttpError(400, "Add a short description");
    if (!amount) throw new HttpError(400, "Enter a valid amount");
    if (!trip.people.includes(paidBy) || !splitAmong.length || !splitAmong.every((p) => trip.people.includes(p)))
      throw new HttpError(400, "Choose who paid and who shares it");
    return { description, amount, original, paidBy, splitAmong };
  };

  router.post(
    "/:id/expenses",
    asyncHandler(async (req, res) => {
      const expense = await readExpense(req);
      const updated = await Trip.findOneAndUpdate(
        { ...access(req), [`expenses.${MAX_EXPENSES - 1}`]: { $exists: false } },
        { $push: { expenses: { ...expense, id: newId(), createdBy: req.user.id } } },
        { returnDocument: "after" },
      );
      if (!updated) throw new HttpError(409, "This trip has too many expenses");
      res.json({ trip: view(updated, req) });
    }),
  );

  router.put(
    "/:id/expenses/:expenseId",
    asyncHandler(async (req, res) => {
      const expense = await readExpense(req);
      const id = String(req.params.expenseId);
      const set = Object.fromEntries(Object.entries(expense).map(([key, value]) => [`expenses.$[e].${key}`, value]));
      const trip = await Trip.findOneAndUpdate(
        { ...access(req), "expenses.id": id },
        { $set: set },
        { returnDocument: "after", arrayFilters: [{ "e.id": id }] },
      );
      if (!trip) throw new HttpError(404, "That expense was removed");
      res.json({ trip: view(trip, req) });
    }),
  );

  router.delete(
    "/:id/expenses/:expenseId",
    asyncHandler(async (req, res) => {
      const trip = await Trip.findOneAndUpdate(
        access(req),
        { $pull: { expenses: { id: String(req.params.expenseId) } } },
        { returnDocument: "after" },
      );
      if (!trip) throw new HttpError(404, "Trip not found");
      res.json({ trip: view(trip, req) });
    }),
  );

  return router;
};
