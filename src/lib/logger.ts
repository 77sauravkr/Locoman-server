import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import pino from "pino";
import pinoHttp from "pino-http";

// One JSON object per line, which log tools can search. Silent while tests run.
const logger = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_TEST_CONTEXT ? "silent" : "info"),
  base: { service: "locoman-api" },
});

const REQUEST_ID = /^[\w:.-]{8,128}$/;

// Query strings hold place names and share links hold a secret token: neither is logged.
const safeUrl = (url: string) => url.split("?")[0].replace(/^(\/api\/public\/trips\/).+/, "$1[token]");

const requestLogger = (log: pino.Logger = logger) =>
  pinoHttp({
    logger: log,
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const given = req.headers["x-request-id"] || req.headers["x-vercel-id"];
      const id = typeof given === "string" && REQUEST_ID.test(given) ? given : crypto.randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    // No headers, bodies or addresses, so cookies and personal data stay out of the logs.
    serializers: {
      req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, url: safeUrl(req.url) }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    customLogLevel: (req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
    autoLogging: { ignore: (req) => req.url === "/api/health/live" },
  });

export { logger, requestLogger, safeUrl };
