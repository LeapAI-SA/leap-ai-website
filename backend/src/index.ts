import "dotenv/config"
import express from "express"
import cors from "cors"
import helmet from "helmet"
import rateLimit from "express-rate-limit"
import { connectDB } from "./config/db.js"
import { connectRedis } from "./config/redis.js"
import authRoutes from "./routes/auth.js"
import publicRoutes from "./routes/public.js"
import adminRoutes from "./routes/admin.js"
import { UPLOAD_DIR } from "./middleware/upload.js"
import { getMailStatus } from "./lib/mail.js"

const PORT = Number(process.env.PORT ?? 4000)
const isProd = process.env.NODE_ENV === "production"
const strictSecrets =
  process.env.ENFORCE_PROD_SECRETS === "true" || (isProd && process.env.ENFORCE_PROD_SECRETS !== "false")

const INSECURE_JWT = [
  "dev-jwt-secret-change-in-production",
  "CHANGE_ME",
  "CHANGE_ME-long-random-secret",
  "CHANGE_ME-long-random-secret-at-least-32-chars",
  "",
]
const INSECURE_ADMIN_PASSWORDS = ["admin123", "password", "CHANGE_ME", "CHANGE_ME_STRONG_PASSWORD", ""]

/** JWT/MFA secrets are always checked in production: a known secret lets anyone forge an admin session. */
function requireStrongSecret(name: string, value: string, insecure: string[]) {
  if ((isProd || strictSecrets) && (insecure.includes(value) || value.length < 32)) {
    throw new Error(`${name} must be a unique random value of at least 32 characters in production`)
  }
}

function rejectInsecureDefault(name: string, value: string, insecure: string[]) {
  if (strictSecrets && insecure.includes(value)) {
    throw new Error(`${name} must be set to a secure value (ENFORCE_PROD_SECRETS is enabled)`)
  }
}

const MONGODB_URI =
  process.env.MONGODB_URI ??
  (isProd ? undefined : "mongodb://leap:leapsecret@localhost:27017/leapai?authSource=admin")
if (!MONGODB_URI) throw new Error("MONGODB_URI is required")
const mongoUri = MONGODB_URI
if (strictSecrets && /leapsecret/i.test(mongoUri)) {
  throw new Error("MONGODB_URI must not use the default leapsecret password (ENFORCE_PROD_SECRETS is enabled)")
}

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379"
const corsOriginRaw = process.env.CORS_ORIGIN ?? (isProd ? undefined : "http://localhost:3000")
if (!corsOriginRaw) throw new Error("CORS_ORIGIN is required")
const corsOrigin: string = corsOriginRaw

function parseCorsOrigins(raw: string): string[] {
  return raw.split(",").map((value) => value.trim()).filter(Boolean)
}

const JWT_SECRET = process.env.JWT_SECRET?.trim() || "dev-jwt-secret-change-in-production"
requireStrongSecret("JWT_SECRET", JWT_SECRET, INSECURE_JWT)

const mfaCodeSecret = process.env.MFA_CODE_SECRET?.trim() || JWT_SECRET
requireStrongSecret("MFA_CODE_SECRET", mfaCodeSecret, [
  "dev-mfa-secret-change-in-production",
  "CHANGE_ME-independent-mfa-secret-32-chars",
  "",
])
process.env.MFA_CODE_SECRET = mfaCodeSecret

const adminPassword = process.env.ADMIN_PASSWORD ?? ""
rejectInsecureDefault("ADMIN_PASSWORD", adminPassword, INSECURE_ADMIN_PASSWORDS)

async function start() {
  process.env.JWT_SECRET = JWT_SECRET

  await connectDB(mongoUri)
  if (process.env.USE_MEMORY_DB === "true") {
    const { ensureSeeded } = await import("./ensure-seeded.js")
    await ensureSeeded()
    console.log("In-memory database seeded")
  }
  try {
    await connectRedis(REDIS_URL)
  } catch (err) {
    console.warn("Redis unavailable, running without cache:", err)
  }

  const app = express()
  app.set("trust proxy", 1)
  app.use(helmet({ contentSecurityPolicy: false }))

  const corsOrigins = [
    ...new Set([
      ...parseCorsOrigins(corsOrigin),
      ...(isProd
        ? []
        : [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
          ]),
    ]),
  ]

  app.use(
    cors({
      origin: corsOrigins,
      credentials: true,
    }),
  )
  app.use(express.json({ limit: "2mb" }))

  const adminLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    // Each open inbox tab polls 60 times per window.
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
  })

  app.use("/api/auth", authRoutes)
  app.use("/api/public", publicRoutes)
  app.use("/api/admin", adminLimiter, adminRoutes)

  app.use(
    "/uploads",
    (req, res, next) => {
      // Public images are flat files. Anything nested or encoded (e.g. the private cv folder) is refused.
      if (!/^\/[\w.-]+$/.test(req.path)) {
        return res.status(404).json({ error: "Not found" })
      }
      res.setHeader("X-Content-Type-Options", "nosniff")
      next()
    },
    express.static(UPLOAD_DIR, {
      setHeaders(res, filePath) {
        if (/\.(jpe?g|jfif|pjpeg|png|apng|gif|webp|avif|bmp|ico|tiff?|heic|heif|svg|jxl|jp2)$/i.test(filePath)) {
          res.setHeader("Content-Disposition", "inline")
        }
        if (/\.svg$/i.test(filePath)) {
          res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
        }
      },
    }),
  )

  if (!isProd) {
    app.get("/", (_req, res) => {
      res.json({
        service: "LeapAI CMS Backend",
        health: "/api/public/health",
      })
    })
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err)
    const message = err instanceof Error ? err.message : "Internal server error"
    const status =
      err && typeof err === "object" && "status" in err && typeof err.status === "number"
        ? err.status
        : message.includes("allowed") || message.includes("upload")
          ? 400
          : 500
    res.status(status).json({ error: isProd && status === 500 ? "Internal server error" : message })
  })

  app.listen(PORT, () => {
    const mail = getMailStatus()
    if (mail.configured) {
      console.log(`SMTP configured → notifications to ${mail.notificationTo}`)
    } else {
      console.warn("SMTP not configured — forms save to DB only")
    }
    console.log(`Backend running on http://localhost:${PORT}`)
  })
}

start().catch((err) => {
  console.error("Failed to start server:", err)
  process.exit(1)
})
