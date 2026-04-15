import type { Request, Response, NextFunction } from "express";
import { config } from "../config.js";

export function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const apiKey = req.headers["x-api-key"];

  if (typeof apiKey !== "string" || !timingSafeEqual(apiKey, config.apiKey)) {
    res.status(401).json({
      error: "Invalid or missing API key",
      code: "UNAUTHORIZED",
      statusCode: 401,
    });
    return;
  }

  next();
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;

  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return result === 0;
}
