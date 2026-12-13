import { Router } from "express"
import fs from "fs"
import path from "path"
import bcrypt from "bcryptjs"
import { getOrCreateSettings, serializePublicSettings } from "../models/SiteSettings.js"
import { ContentItem, serializeContentItem } from "../models/ContentItem.js"
import { ContactMessage, serializeContactMessage } from "../models/ContactMessage.js"
import { JobApplication, serializeJobApplication } from "../models/JobApplication.js"
import { User } from "../models/User.js"
import { LoginActivity } from "../models/LoginActivity.js"
import { requireAuth, requireAdmin, requireSuperAdmin } from "../middleware/auth.js"
import {
  isContentType,
  isValidEmail,
  isValidSlug,
  sanitizeHttpUrl,
  sanitizeImagePath,
  sanitizeNavLinks,
  sanitizePartners,
  sanitizePricingPlans,
  sanitizeAddonsSection,
  sanitizeAboutPage,
  sanitizePrivacyPage,
  sanitizeCtaLabels,
  sanitizeSocialLinks,
  sanitizeStoreIntegrationLinks,
  sanitizeStoreIntegrationLogos,
  sanitizeGeoSettings,
} from "../lib/validate.js"
import { cacheDel } from "../config/redis.js"
import { randomSlug, uniqueContentSlug } from "../lib/slugify.js"
import { uploadImage, CV_UPLOAD_DIR, detectImageKindFromFile, extensionForImageMime, removeUploadedFile, svgLooksUnsafe } from "../middleware/upload.js"

const router = Router()
router.use(requireAuth, requireAdmin)

function isInsideDir(filePath: string, dir: string) {
  const resolvedFile = path.resolve(filePath)
  const resolvedDir = path.resolve(dir)
  return resolvedFile === resolvedDir || resolvedFile.startsWith(resolvedDir + path.sep)
}

function containsBrand(text: string, brand: string): boolean {
  const haystack = text.toLowerCase().replace(/\s+/g, "")
  const needle = brand.toLowerCase().replace(/\s+/g, "")
  return haystack.includes(needle) || haystack.includes("leapai")
}

function enforceBrandLock(text: unknown, brand: string): string {
  const value = typeof text === "string" ? text.trim() : ""
  if (!value) return brand
  return containsBrand(value, brand) ? value : `${brand} — ${value}`
}

router.post("/upload", (req, res) => {
  uploadImage.single("file")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : "Upload failed" })
    }
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" })
    }
    const kind = detectImageKindFromFile(req.file.path)
    if (!kind) {
      removeUploadedFile(req.file.path)
      return res.status(400).json({ error: "File content does not match an allowed image type" })
    }
    if (kind === "image/svg+xml" && svgLooksUnsafe(req.file.path)) {
      removeUploadedFile(req.file.path)
      return res.status(400).json({ error: "SVG images with scripts are not allowed" })
    }
    const ext = extensionForImageMime(kind)
    if (!req.file.filename.toLowerCase().endsWith(ext)) {
      const nextName = `${path.basename(req.file.filename, path.extname(req.file.filename))}${ext}`
      const nextPath = path.join(path.dirname(req.file.path), nextName)
      fs.renameSync(req.file.path, nextPath)
      req.file.path = nextPath
      req.file.filename = nextName
    }
    req.file.mimetype = kind
    res.json({ url: `/uploads/${req.file.filename}` })
  })
})

router.get("/settings", async (_req, res) => {
  const settings = await getOrCreateSettings()
  res.json(serializePublicSettings(settings))
})

router.put("/settings", async (req, res) => {
  const settings = await getOrCreateSettings()
  const body = req.body as Record<string, unknown>
  const plain = settings.toObject()

  if (typeof body.maintenanceMode === "boolean") settings.maintenanceMode = body.maintenanceMode
  if (body.defaultLanguage === "ar" || body.defaultLanguage === "en") {
    settings.defaultLanguage = body.defaultLanguage
  }
  if (body.contact && typeof body.contact === "object") {
    settings.set("contact", { ...plain.contact, ...(body.contact as object) })
  }
  if (body.hero && typeof body.hero === "object") {
    settings.set("hero", { ...plain.hero, ...(body.hero as object) })
  }
  if (Array.isArray(body.stats)) {
    settings.set("stats", body.stats)
  }
  if (body.images && typeof body.images === "object") {
    const incoming = body.images as Record<string, unknown>
    const images = { ...plain.images }
    for (const key of ["hero", "ticketOverview", "omniChannel", "logo"] as const) {
      if (incoming[key] !== undefined) {
        const safe = sanitizeImagePath(incoming[key])
        if (safe) images[key] = safe
      }
    }
    settings.set("images", images)
  }
  if (body.social && typeof body.social === "object") {
    settings.set("social", { ...plain.social, ...sanitizeSocialLinks(body.social as Record<string, unknown>) })
  }
  if (body.storeIntegrationLinks && typeof body.storeIntegrationLinks === "object") {
    settings.set("storeIntegrationLinks", {
      ...(plain.storeIntegrationLinks ?? {}),
      ...sanitizeStoreIntegrationLinks(body.storeIntegrationLinks),
    })
  }
  if (body.storeIntegrationLogos && typeof body.storeIntegrationLogos === "object") {
    settings.set("storeIntegrationLogos", {
      ...(plain.storeIntegrationLogos ?? {}),
      ...sanitizeStoreIntegrationLogos(body.storeIntegrationLogos),
    })
  }
  if (body.seo && typeof body.seo === "object") {
    const incoming = body.seo as Record<string, unknown>
    const brand = typeof incoming.brandLock === "string" && incoming.brandLock.trim() ? incoming.brandLock.trim() : "LeapAI"
    const nextSeo = {
      ...plain.seo,
      ...incoming,
      brandLock: brand,
      siteTitle: {
        ar: enforceBrandLock((incoming.siteTitle as { ar?: string } | undefined)?.ar ?? plain.seo?.siteTitle?.ar, brand),
        en: enforceBrandLock((incoming.siteTitle as { en?: string } | undefined)?.en ?? plain.seo?.siteTitle?.en, brand),
      },
      metaDescription: {
        ar: enforceBrandLock(
          (incoming.metaDescription as { ar?: string } | undefined)?.ar ?? plain.seo?.metaDescription?.ar,
          brand,
        ),
        en: enforceBrandLock(
          (incoming.metaDescription as { en?: string } | undefined)?.en ?? plain.seo?.metaDescription?.en,
          brand,
        ),
      },
      footerText: {
        ar: enforceBrandLock((incoming.footerText as { ar?: string } | undefined)?.ar ?? plain.seo?.footerText?.ar, brand),
        en: enforceBrandLock((incoming.footerText as { en?: string } | undefined)?.en ?? plain.seo?.footerText?.en, brand),
      },
    }
    settings.set("seo", nextSeo)
  }
  if (Array.isArray(body.faq)) {
    const cleanFaq = body.faq
      .filter((item): item is { question?: { ar?: string; en?: string }; answer?: { ar?: string; en?: string } } => !!item)
      .map((item) => ({
        question: { ar: item.question?.ar ?? "", en: item.question?.en ?? "" },
        answer: { ar: item.answer?.ar ?? "", en: item.answer?.en ?? "" },
      }))
      .filter((item) => item.question.ar || item.question.en || item.answer.ar || item.answer.en)
    settings.set("faq", cleanFaq)
  }
  if (body.navigation && typeof body.navigation === "object") {
    const incoming = body.navigation as Record<string, unknown>
    const current = plain.navigation ?? {}
    settings.set("navigation", {
      headerLeft: sanitizeNavLinks(incoming.headerLeft ?? (current as { headerLeft?: unknown }).headerLeft),
      headerRight: sanitizeNavLinks(incoming.headerRight ?? (current as { headerRight?: unknown }).headerRight),
      footerLinks: sanitizeNavLinks(incoming.footerLinks ?? (current as { footerLinks?: unknown }).footerLinks),
      footerLegal: sanitizeNavLinks(incoming.footerLegal ?? (current as { footerLegal?: unknown }).footerLegal),
    })
  }
  if (Array.isArray(body.partners)) {
    settings.set("partners", sanitizePartners(body.partners))
  }
  if (Array.isArray(body.pricingPlans)) {
    settings.set("pricingPlans", sanitizePricingPlans(body.pricingPlans))
  }
  if (body.addons && typeof body.addons === "object") {
    settings.set("addons", sanitizeAddonsSection(body.addons))
  }
  if (body.aboutPage && typeof body.aboutPage === "object") {
    settings.set("aboutPage", sanitizeAboutPage(body.aboutPage))
  }
  if (body.privacyPage && typeof body.privacyPage === "object") {
    settings.set("privacyPage", sanitizePrivacyPage(body.privacyPage))
  }
  if (body.ctaLabels && typeof body.ctaLabels === "object") {
    settings.set("ctaLabels", sanitizeCtaLabels(body.ctaLabels))
  }
  if (body.geo && typeof body.geo === "object") {
    settings.set("geo", sanitizeGeoSettings(body.geo))
  }

  await settings.save()
  await cacheDel("public:settings")
  await cacheDel("public:maintenance")
  res.json(serializePublicSettings(settings))
})

router.get("/content", async (req, res) => {
  const typeParam = req.query.type
  if (typeParam !== undefined && !isContentType(typeParam)) {
    return res.status(400).json({ error: "Invalid content type" })
  }
  const filter = typeParam ? { type: typeParam } : {}
  const items = await ContentItem.find(filter).sort({ type: 1, sortOrder: 1, createdAt: 1 })
  res.json(items.map(serializeContentItem))
})

router.get("/content/:id", async (req, res) => {
  const item = await ContentItem.findById(req.params.id)
  if (!item) return res.status(404).json({ error: "Not found" })
  res.json(serializeContentItem(item))
})

router.post("/content", async (req, res) => {
  const body = req.body as Record<string, unknown>
  if (!isContentType(body.type) || !body.title || typeof body.title !== "object") {
    return res.status(400).json({ error: "type and title are required" })
  }

  const requested = isValidSlug(body.slug) ? body.slug : randomSlug()
  const slug = await uniqueContentSlug(requested, (candidate) => ContentItem.exists({ slug: candidate }))

  const image = body.image !== undefined ? sanitizeImagePath(body.image) ?? "" : ""
  const officialWebsite =
    typeof body.officialWebsite === "string" && body.officialWebsite.trim()
      ? sanitizeHttpUrl(body.officialWebsite)
      : ""
  if (typeof body.officialWebsite === "string" && body.officialWebsite.trim() && !officialWebsite) {
    return res.status(400).json({ error: "Invalid officialWebsite URL" })
  }
  const officialEmailRaw = typeof body.officialEmail === "string" ? body.officialEmail.trim() : ""
  if (officialEmailRaw && !isValidEmail(officialEmailRaw)) {
    return res.status(400).json({ error: "Invalid officialEmail" })
  }
  // Mongoose casts and validates these against the schema on create.
  const localized = body as Record<"groupTitle" | "title" | "excerpt" | "description" | "profileDescription", { ar?: string; en?: string } | undefined>
  const item = await ContentItem.create({
    type: body.type,
    slug,
    groupSlug: typeof body.groupSlug === "string" ? body.groupSlug : "",
    groupTitle: localized.groupTitle,
    title: localized.title,
    excerpt: localized.excerpt,
    description: localized.description,
    features: body.features as { ar?: string[]; en?: string[] } | undefined,
    image,
    contactPhone: typeof body.contactPhone === "string" ? body.contactPhone.slice(0, 40) : "",
    officialWebsite: officialWebsite || "",
    officialEmail: officialEmailRaw,
    profileDescription: localized.profileDescription,
    published: body.published !== false,
    sortOrder: typeof body.sortOrder === "number" ? body.sortOrder : 0,
  })
  await cacheDel(`public:content:${item.type}`)
  res.status(201).json(serializeContentItem(item))
})

router.put("/content/:id", async (req, res) => {
  const item = await ContentItem.findById(req.params.id)
  if (!item) {
    return res.status(404).json({ error: "Not found" })
  }

  const body = req.body as Record<string, unknown>
  const fields = [
    "type",
    "slug",
    "groupSlug",
    "groupTitle",
    "title",
    "excerpt",
    "description",
    "features",
    "image",
    "contactPhone",
    "officialWebsite",
    "officialEmail",
    "profileDescription",
    "published",
    "sortOrder",
  ] as const

  if (body.type !== undefined && !isContentType(body.type)) {
    return res.status(400).json({ error: "Invalid content type" })
  }
  if (body.slug !== undefined && !isValidSlug(body.slug)) {
    return res.status(400).json({ error: "Invalid slug" })
  }
  if (body.image !== undefined) {
    const safe = sanitizeImagePath(body.image)
    if (body.image && !safe) {
      return res.status(400).json({ error: "Invalid image path" })
    }
    item.set("image", safe ?? "")
  }
  if (body.officialWebsite !== undefined) {
    const raw = typeof body.officialWebsite === "string" ? body.officialWebsite.trim() : ""
    if (!raw) {
      item.set("officialWebsite", "")
    } else {
      const safe = sanitizeHttpUrl(raw)
      if (!safe) return res.status(400).json({ error: "Invalid officialWebsite URL" })
      item.set("officialWebsite", safe)
    }
  }
  if (body.officialEmail !== undefined) {
    const raw = typeof body.officialEmail === "string" ? body.officialEmail.trim() : ""
    if (raw && !isValidEmail(raw)) {
      return res.status(400).json({ error: "Invalid officialEmail" })
    }
    item.set("officialEmail", raw)
  }

  for (const field of fields) {
    if (
      field === "image" ||
      field === "type" ||
      field === "slug" ||
      field === "officialWebsite" ||
      field === "officialEmail"
    ) {
      continue
    }
    if (body[field] !== undefined) {
      item.set(field, body[field])
    }
  }
  if (body.type !== undefined) item.set("type", body.type)
  if (body.slug !== undefined) item.set("slug", body.slug)

  await item.save()
  await cacheDel(`public:content:${item.type}`)
  res.json(serializeContentItem(item))
})

router.delete("/content/:id", async (req, res) => {
  const item = await ContentItem.findByIdAndDelete(req.params.id)
  if (!item) {
    return res.status(404).json({ error: "Not found" })
  }
  await cacheDel(`public:content:${item.type}`)
  res.json({ ok: true })
})

router.get("/contact-messages", async (_req, res) => {
  const items = await ContactMessage.find().sort({ createdAt: -1 }).limit(200)
  res.json(items.map(serializeContactMessage))
})

/** Lead totals per source, across all leads (the inbox only lists the newest 200). */
router.get("/lead-sources", async (_req, res) => {
  const rows = await ContactMessage.aggregate<{ _id: string | null; count: number }>([
    { $group: { _id: { $ifNull: ["$tracking.channel", null] }, count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ])
  res.json(rows.map((row) => ({ channel: row._id, count: row.count })))
})

router.patch("/contact-messages/:id", async (req, res) => {
  const item = await ContactMessage.findById(req.params.id)
  if (!item) return res.status(404).json({ error: "Not found" })
  if (typeof req.body?.read === "boolean") item.read = req.body.read
  await item.save()
  res.json(serializeContactMessage(item))
})

router.delete("/contact-messages/:id", async (req, res) => {
  const item = await ContactMessage.findByIdAndDelete(req.params.id)
  if (!item) return res.status(404).json({ error: "Not found" })
  res.json({ ok: true })
})

router.get("/job-applications", async (_req, res) => {
  const items = await JobApplication.find().sort({ createdAt: -1 }).limit(200)
  res.json(items.map(serializeJobApplication))
})

router.get("/job-applications/:id", async (req, res) => {
  const item = await JobApplication.findById(req.params.id)
  if (!item) return res.status(404).json({ error: "Not found" })
  res.json(serializeJobApplication(item))
})

router.patch("/job-applications/:id", async (req, res) => {
  const item = await JobApplication.findById(req.params.id)
  if (!item) return res.status(404).json({ error: "Not found" })
  if (typeof req.body?.read === "boolean") item.read = req.body.read
  await item.save()
  res.json(serializeJobApplication(item))
})

router.delete("/job-applications/:id", async (req, res) => {
  const item = await JobApplication.findById(req.params.id)
  if (!item) return res.status(404).json({ error: "Not found" })
  const relative = item.cvFile.replace(/^\/uploads\/cv\//, "")
  const filePath = path.resolve(CV_UPLOAD_DIR, relative)
  if (isInsideDir(filePath, CV_UPLOAD_DIR) && fs.existsSync(filePath)) {
    fs.unlinkSync(filePath)
  }
  await item.deleteOne()
  res.json({ ok: true })
})

router.get("/job-applications/:id/cv", async (req, res) => {
  const item = await JobApplication.findById(req.params.id)
  if (!item) return res.status(404).json({ error: "Not found" })
  const relative = item.cvFile.replace(/^\/uploads\/cv\//, "")
  const filePath = path.resolve(CV_UPLOAD_DIR, relative)
  if (!isInsideDir(filePath, CV_UPLOAD_DIR) || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: "CV file not found" })
  }
  res.download(filePath)
})

function serializeAdminUser(user: { _id: { toString(): string }; email: string; role: string; createdAt?: Date }) {
  return {
    id: user._id.toString(),
    email: user.email,
    role: user.role,
    createdAt: user.createdAt ? user.createdAt.toISOString() : null,
  }
}

router.get("/users", async (_req, res) => {
  const users = await User.find().sort({ createdAt: 1 }).select("email role createdAt")
  res.json(users.map(serializeAdminUser))
})

router.get("/activity", async (req, res) => {
  const requestedLimit = Number(req.query.limit ?? 100)
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.floor(requestedLimit), 1), 500) : 100
  const activity = await LoginActivity.find()
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean()
  res.json(
    activity.map((item) => ({
      id: item._id.toString(),
      email: item.email,
      ip: item.ip,
      location: item.location,
      device: item.device,
      time: item.createdAt,
    })),
  )
})

router.post("/users", requireSuperAdmin, async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : ""
  const password = typeof req.body?.password === "string" ? req.body.password : ""

  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "Valid email is required" })
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters" })
  }

  const existing = await User.findOne({ email })
  if (existing) {
    return res.status(409).json({ error: "A user with this email already exists" })
  }

  const passwordHash = await bcrypt.hash(password, 12)
  const user = await User.create({ email, passwordHash, role: "admin" })
  res.status(201).json(serializeAdminUser(user))
})

router.delete("/users/:id", requireSuperAdmin, async (req, res) => {
  const user = await User.findById(req.params.id)
  if (!user) return res.status(404).json({ error: "Not found" })

  if (req.user?.userId === user._id.toString()) {
    return res.status(400).json({ error: "You cannot delete your own account" })
  }

  const total = await User.countDocuments()
  if (total <= 1) {
    return res.status(400).json({ error: "Cannot delete the last admin user" })
  }

  await user.deleteOne()
  res.json({ ok: true })
})

export default router
