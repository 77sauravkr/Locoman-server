import "dotenv/config";

import { loadConfig } from "./src/config";
import { createApp } from "./src/app";
import { connectDb, disconnectDb } from "./src/db";
import { createAi } from "./src/services/ai";
import { createPlaces } from "./src/services/places";
import { createGoogleVerifier } from "./src/services/google";
import { logger } from "./src/lib/logger";

const config = loadConfig();
const ready = () => connectDb(config.mongoUri);
const app = createApp({
  config,
  ai: createAi(config),
  places: createPlaces(),
  verifyGoogle: createGoogleVerifier(config.googleClientId),
  ready,
});

// Vercel imports the app; Render and Docker run this file directly.
if (require.main === module) {
  ready().catch((err: Error) => {
    logger.fatal({ err }, "MongoDB connection failed");
    process.exit(1);
  });
  const server = app.listen(config.port, () => logger.info({ port: config.port }, "LocoMan API listening"));
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      server.close(() => disconnectDb().finally(() => process.exit(0)));
      setTimeout(() => process.exit(1), 10_000).unref();
    });
  }
}

// Compiles to module.exports, which is what Vercel and the tests expect.
export = app;
