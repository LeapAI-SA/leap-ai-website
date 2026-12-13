/** Boots the real server on an in-memory MongoDB. No email is sent and no external Redis is used. */
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { after, before, test } from "node:test"
import jwt from "jsonwebtoken"
import mongoose from "mongoose"

const PORT = 4199
const JWT_SECRET = "test-only-secret-test-only-secret-123"
Object.assign(process.env, {
  NODE_ENV: "test",
  PORT: String(PORT),
  USE_MEMORY_DB: "true",
  REDIS_URL: "redis://127.0.0.1:1",
  JWT_SECRET,
  MFA_CODE_SECRET: "",
  ENFORCE_PROD_SECRETS: "false",
  ADMIN_EMAIL: "admin@example.test",
  ADMIN_PASSWORD: "test-only-password",
  SMTP_HOST: "",
  SMTP_USER: "",
  SMTP_PASS: "",
})

const { ensureSeeded } = await import("../src/ensure-seeded.js")
const { ContentItem } = await import("../src/models/ContentItem.js")
const { ContactMessage } = await import("../src/models/ContactMessage.js")
const { JobApplication } = await import("../src/models/JobApplication.js")
const { User } = await import("../src/models/User.js")
const { CV_UPLOAD_DIR, UPLOAD_DIR } = await import("../src/middleware/upload.js")

const cvsBefore = new Set(fs.readdirSync(CV_UPLOAD_DIR))
const base = `http://127.0.0.1:${PORT}`
const cvName = `test-${process.pid}.pdf`
const imageName = `test-${process.pid}.png`

/** Raw request: fetch() would normalise the path before sending it. */
function rawStatus(rawPath: string) {
  return new Promise<number>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: PORT, path: rawPath }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      .on("error", reject)
  })
}

function applyForm(fields: Record<string, string>) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  form.append("cv", new Blob(["%PDF-1.4 test"], { type: "application/pdf" }), "cv.pdf")
  return fetch(`${base}/api/public/careers/apply`, { method: "POST", body: form })
}

function tokenFor(user: { _id: { toString(): string }; email: string }) {
  return jwt.sign({ userId: user._id.toString(), email: user.email, role: "admin", mfaVerified: true }, JWT_SECRET)
}

function adminRequest(token: string, method: string, path: string, body?: unknown) {
  return fetch(`${base}/api/admin${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const applicant = { positionSlug: "general-application", name: "Test", email: "t@example.test", phone: "0500000000" }

before(async () => {
  await import("../src/index.js")
  for (let i = 0; i < 240; i++) {
    const ok = await fetch(`${base}/api/public/health`).then((r) => r.ok, () => false)
    if (ok) break
    await new Promise((r) => setTimeout(r, 250))
  }
  fs.writeFileSync(path.join(CV_UPLOAD_DIR, cvName), "%PDF test")
  fs.writeFileSync(path.join(UPLOAD_DIR, imageName), "test")
})

after(() => {
  for (const file of fs.readdirSync(CV_UPLOAD_DIR)) {
    if (!cvsBefore.has(file)) fs.rmSync(path.join(CV_UPLOAD_DIR, file), { force: true })
  }
  fs.rmSync(path.join(UPLOAD_DIR, imageName), { force: true })
  // The server and in-memory MongoDB keep the process alive.
  setTimeout(() => process.exit(), 200)
})

test("CVs are never served publicly, images still are", async () => {
  for (const dir of ["cv", "%63v", "/cv", "CV", "./cv", "%2e/cv", "cv%2f", "x/../cv"]) {
    assert.equal(await rawStatus(`/uploads/${dir}/${cvName}`), 404, `/uploads/${dir}/`)
  }
  assert.equal(await rawStatus(`/uploads/${imageName}`), 200)
})

test("re-seeding keeps CMS jobs, cases and article edits", async () => {
  const title = { ar: "x", en: "Made in CMS" }
  await ContentItem.create({ type: "job", slug: "test-job", title })
  await ContentItem.create({ type: "case", slug: "test-case", title })
  const article = await ContentItem.findOne({ type: "article" })
  assert.ok(article)
  await ContentItem.updateOne({ _id: article._id }, { published: false, "title.en": "Edited" })

  await ensureSeeded()

  assert.equal(await ContentItem.countDocuments({ slug: { $in: ["test-job", "test-case"] } }), 2)
  const reloaded = await ContentItem.findById(article._id)
  assert.equal(reloaded?.published, false)
  assert.equal(reloaded?.title?.en, "Edited")
})

test("a deleted admin loses access immediately", async () => {
  const user = await User.create({ email: "temp@example.test", passwordHash: "x", role: "admin" })
  const token = tokenFor(user)
  const status = () => adminRequest(token, "GET", "/users").then((r) => r.status)
  assert.equal(await status(), 200)
  await user.deleteOne()
  assert.equal(await status(), 401)
})

test("only the super admin can add or delete admins", async () => {
  const other = tokenFor(await User.create({ email: "other@example.test", passwordHash: "x" }))
  const superAdmin = await User.create({ email: "a.osman@bab.com.sa", passwordHash: "x" })
  const superToken = tokenFor(superAdmin)
  const newUser = { email: "new@example.test", password: "long-enough-password" }

  assert.equal((await adminRequest(other, "GET", "/users")).status, 200)
  assert.equal((await adminRequest(other, "POST", "/users", newUser)).status, 403)
  assert.equal((await adminRequest(other, "DELETE", `/users/${superAdmin._id}`)).status, 403)

  const created = await adminRequest(superToken, "POST", "/users", newUser)
  assert.equal(created.status, 201)
  const { id } = (await created.json()) as { id: string }
  assert.equal((await adminRequest(superToken, "DELETE", `/users/${id}`)).status, 200)
  assert.equal((await adminRequest(superToken, "DELETE", `/users/${superAdmin._id}`)).status, 400)
})

test("leads store where they came from and are totalled by source", async () => {
  const lead = (tracking?: unknown) =>
    fetch(`${base}/api/public/contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "L", email: "l@example.test", phone: "0500000000", message: "hi", tracking }),
    }).then((r) => assert.equal(r.status, 201))
  await lead({ utmSource: "Google", utmMedium: "cpc", utmCampaign: "spring", landingPage: "/products" })
  await lead({ utmSource: { $ne: 1 }, referrer: "linkedin.com", landingPage: "/" })
  await lead({ landingPage: "/" })
  await lead()

  const saved = await ContactMessage.findOne({ "tracking.channel": "google" })
  assert.equal(saved?.tracking?.utmCampaign, "spring")

  const admin = await User.findOne({ email: "admin@example.test" })
  assert.ok(admin)
  const totals = (await (await adminRequest(tokenFor(admin), "GET", "/lead-sources")).json()) as unknown[]
  assert.deepEqual(
    new Set(totals.map((row) => JSON.stringify(row))),
    new Set(["google", "linkedin.com", "direct", null].map((channel) => JSON.stringify({ channel, count: 1 }))),
  )
})

test("rejected applications leave no CV on disk, accepted ones do", async () => {
  const count = () => fs.readdirSync(CV_UPLOAD_DIR).length
  const start = count()
  assert.equal((await applyForm({ ...applicant, email: "bad" })).status, 400)
  assert.equal((await applyForm({ ...applicant, positionSlug: "no-such-job" })).status, 404)
  assert.equal(count(), start)

  assert.equal((await applyForm(applicant)).status, 201)
  assert.equal(count(), start + 1)
  const saved = await JobApplication.findOne({ email: applicant.email })
  assert.ok(saved)
  fs.rmSync(path.join(CV_UPLOAD_DIR, path.basename(saved.cvFile)))
})

test("a database failure during an application returns 500 without crashing", async (t) => {
  const start = fs.readdirSync(CV_UPLOAD_DIR).length
  t.mock.method(JobApplication, "create", async () => {
    throw new Error("simulated database failure")
  })
  assert.equal((await applyForm(applicant)).status, 500)
  assert.equal(fs.readdirSync(CV_UPLOAD_DIR).length, start)
})

test("health reports a lost database", async () => {
  await mongoose.disconnect()
  assert.equal((await fetch(`${base}/api/public/health`)).status, 503)
})
