import express from "express";
import Trip from "../../models/Trip";
import { limiter } from "../middleware/limits";
import { HttpError, asyncHandler } from "../middleware/errors";

const router = express.Router();

// No login. Only the plan is returned: no names, expenses, comments or packing.
router.get(
  "/trips/:token",
  limiter({ windowMs: 60 * 1000, limit: 60 }),
  asyncHandler(async (req, res) => {
    const { token } = req.params;
    const trip = /^[A-Za-z0-9_-]{20,64}$/.test(token) && (await Trip.findOne({ publicToken: token }));
    if (!trip) throw new HttpError(404, "This page is not available");
    res.json({
      trip: {
        title: trip.title,
        destination: trip.destination || "",
        startDate: trip.startDate || "",
        days: trip.days.map((d) => ({
          title: d.title,
          items: d.items.map(({ time, name, notes, lat, lng }) => ({ time, name, notes, lat, lng })),
        })),
      },
    });
  }),
);

export default router;
