import type { Request, Response, NextFunction } from "express"
import jwt from "jsonwebtoken"
import { isValidObjectId } from "mongoose"
import { extractAuthToken } from "../lib/auth-cookie.js"
import { User } from "../models/User.js"

/** The only account allowed to add or delete admin accounts. */
const SUPER_ADMIN_EMAIL = "a.osman@bab.com.sa"

export type AuthUser = {
  userId: string
  email: string
  role: string
  isSuperAdmin: boolean
  mfaVerified: true
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser
    }
  }
}

const JWT_OPTIONS: jwt.VerifyOptions = { algorithms: ["HS256"] }

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractAuthToken(req)
  if (!token) {
    return res.status(401).json({ error: "Unauthorized" })
  }

  const secret = process.env.JWT_SECRET
  if (!secret) {
    return res.status(500).json({ error: "Server misconfigured" })
  }

  let decoded: Partial<AuthUser>
  try {
    decoded = jwt.verify(token, secret, JWT_OPTIONS) as Partial<AuthUser>
  } catch {
    return res.status(401).json({ error: "Invalid token" })
  }
  if (decoded.mfaVerified !== true || typeof decoded.userId !== "string" || !isValidObjectId(decoded.userId)) {
    return res.status(401).json({ error: "MFA verification required" })
  }

  // Look the user up so a deleted admin loses access immediately, not when the token expires.
  const user = await User.findById(decoded.userId).select("email role")
  if (!user) {
    return res.status(401).json({ error: "Invalid token" })
  }
  req.user = {
    userId: decoded.userId,
    email: user.email,
    role: user.role,
    isSuperAdmin: user.role === "admin" && user.email === SUPER_ADMIN_EMAIL,
    mfaVerified: true,
  }
  next()
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: "Forbidden" })
  }
  next()
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user?.isSuperAdmin) {
    return res.status(403).json({ error: "Only the super admin can add or delete admin accounts" })
  }
  next()
}
