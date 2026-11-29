import type { Logger } from "pino";
import type { Ai, Config, Places, VerifyGoogle } from "./types";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import authRoutes from "./routes/auth";
import chatRoutes from "./routes/chats";
import tripRoutes from "./routes/trips";
import placeRoutes from "./routes/places";
import publicRoutes from "./routes/public";
import docsRoutes from "./routes/docs";
import requireAuth from "./middleware/auth";
import { errorHandler, asyncHandler } from "./middleware/errors";
import { logger, requestLogger } from "./lib/logger";

interface Services {
  config: Config;
  ai: Ai;
  places: Places;
  verifyGoogle?: VerifyGoogle | null;
  ready?: () => Promise<unknown>;
  log?: Logger;
}

function createApp({ config, ai, places, verifyGoogle = null, ready = async () => {}, log = logger }: Services) {
  const app = express();
  app.set("trust proxy", config.trustProxy);
  app.use(requestLogger(log));
  app.use(helmet());
  // The web client calls the API same-origin through a proxy; CORS is only for other listed origins.
  if (config.corsOrigins.length) app.use(cors({ origin: config.corsOrigins, credentials: true }));
  // The message route parses its own, larger body (photos) after the login check.
  const smallJson = express.json({ limit: "32kb" });
  const tripJson = express.json({ limit: "512kb" }); // a long itinerary
  app.use((req, res, next) => (/^\/api\/chats\/[^/]+\/messages\/?$/i.test(req.path) ? next() : (/^\/api\/trips\/[a-f0-9]{24}\/?$/i.test(req.path) ? tripJson : smallJson)(req, res, next)));
  app.use(cookieParser());

  app.get("/", (req, res) => res.send("Server is live!"));
  // Liveness: the process answers. Readiness (below) also needs the database.
  app.get("/api/health/live", (req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()) }));
  app.get("/api/health", async (req, res) => {
    const db = await ready().then(
      () => mongoose.connection.readyState === 1,
      (err) => {
        req.log.error({ err }, "MongoDB connection failed");
        return false;
      },
    );
    res.status(db ? 200 : 503).json({ ok: db });
  });

  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  // Before the database wait, so the docs stay readable when it is down.
  app.use("/api", docsRoutes);
  app.use(
    "/api",
    asyncHandler(async (req, res, next) => {
      await ready();
      next();
    }),
  );
  app.get("/api/config", (req, res) => res.json({ googleClientId: config.googleClientId || null }));
  app.use("/api/public", publicRoutes);
  app.use("/api/auth", authRoutes(config, { verifyGoogle }));
  app.use("/api/trips", requireAuth(config), tripRoutes({ config, ai }));
  app.use("/api/places", requireAuth(config), placeRoutes({ places }));
  app.use("/api/chats", requireAuth(config), chatRoutes({ config, ai }));

  app.use((req, res) => res.status(404).json({ error: "Not found" }));
  app.use(errorHandler);
  return app;
}

export { createApp };
