import type { NextFunction, Request, RequestHandler, Response } from "express";

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Express 4 does not forward rejected promises on its own.
const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler =>
  (req, res, next) => { 
    Promise.resolve(fn(req, res, next)).catch(next);
  };

// Never send internal error details to the client.
function errorHandler(err: Error & { code?: string; type?: string; status?: number }, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Recording is too large" });
  if (err.name === "MulterError") return res.status(400).json({ error: "Invalid upload" });
  const status = (err instanceof HttpError ? err.status : err.type ? err.status : 500) || 500;
  if (!(err instanceof HttpError) && status >= 500) {
    req.log.error({ err }, "Unhandled error");
    // The id lets a user's report be matched to this log line.
    return res.status(500).json({ error: "Something went wrong. Please try again.", requestId: req.id });
  }
  res.status(status).json({ error: err instanceof HttpError ? err.message : "Invalid request" });
}

export { HttpError, asyncHandler, errorHandler };
