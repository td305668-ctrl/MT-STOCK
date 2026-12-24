import { getAuth } from "@clerk/express";
import type { Request, RequestHandler } from "express";

export const requireAuth: RequestHandler = (req, res, next) => {
  const userId = getAuth(req).userId;
  if (!userId) {
    res.status(401).json({ error: "Sign-in is required." });
    return;
  }
  next();
};

export function getAuthenticatedUserId(req: Request): string {
  const userId = getAuth(req).userId;
  if (!userId) throw new Error("Authenticated request has no Clerk user ID.");
  return userId;
}
