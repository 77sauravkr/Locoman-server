import type { TripDocument } from "../../models/Trip";
import type { Image, Location, PlanRequest } from "../types";
import type { Config } from "../config";
import jwt from "jsonwebtoken";
import User from "../../models/User";
import { asyncHandler } from "./errors";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      // Set by requireAuth; only routes behind it read this.
      user: { id: string; username: string };
      // Values an earlier step of a route checked and passes to the next one.
      input?: { text: string; image: Image | null; location?: Location };
      trip?: TripDocument;
      instruction?: string;
      plan?: PlanRequest;
    }
  }
}

const requireAuth = (config: Config) =>
  asyncHandler(async (req, res, next) => {
    const token = req.cookies.token;
    if (!token) return res.status(401).json({ error: "Not authenticated" });
    let payload: { id?: string; v?: number };
    try {
      payload = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] }) as typeof payload;
    } catch {
      return res.status(401).json({ error: "Session expired, please log in again" });
    }
    // The account may have been deleted or signed out everywhere since the token was issued.
    const user = await User.findById(payload.id).select("username tokenVersion");
    if (!user || (payload.v || 0) !== user.tokenVersion)
      return res.status(401).json({ error: "Session expired, please log in again" });
    req.user = { id: String(user._id), username: user.username };
    next();
  });

export default requireAuth;
