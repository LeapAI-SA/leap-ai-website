# What's New — December 2026

This update adds lead source tracking and a super admin account, protects content and CVs better, and updates the software the site runs on.

- **Using the dashboard?** Read Part 1.
- **Deploying the site?** Read Part 2 before you start. The backend will not start without step 2 (`JWT_SECRET`).
- **Working on the code?** See Part 3.

---

## Part 1 — For dashboard users

### See where your leads come from

**Dashboard home → Lead sources** shows your 10 newest leads in a table: platform (X, Facebook, Google…), where they came from, name, phone, email and date. The totals above the table count all leads per platform.

**Contact Us inbox** has a new **Lead source** column. Click **View** on a message to also see the marketing campaign, the referring website and the first page the person opened.

| Source shown | Meaning |
|--------------|---------|
| Facebook, X, Google, … | The person came from that platform, through an ad, a post or a tagged link |
| A website address | The person clicked a link on that website |
| Direct | The person typed the address, or the source is unknown |
| Not tracked (— in the inbox) | No source was saved, for example leads from before this update |

Tracking covers the contact, demo, partner and campaign forms. It does **not** cover WhatsApp clicks or job applications.

#### Tag your campaign links

Add these to the end of any link you share in an ad, email or post:

```text
https://leapai.ai/products?utm_source=linkedin&utm_medium=social&utm_campaign=ramadan-offer
```

| Part | What to write |
|------|---------------|
| `utm_source` | Where the link is placed: `google`, `linkedin`, `newsletter` |
| `utm_medium` | The type: `cpc`, `social`, `email` |
| `utm_campaign` | Your campaign name |

Always spell each source the same way, or it is counted as two sources. Clicks from Google, Facebook, X, LinkedIn, TikTok and Snapchat ads are usually recognised even without tags.

### Super admin: one account manages all admins

The super admin is `a.osman@bab.com.sa`. Only this account can add or delete admin accounts. The server enforces this, not just the screen.

| Action | Super admin | Other admins |
|--------|-------------|--------------|
| See the list of admins | Yes | Yes |
| Add an admin | Yes | No |
| Delete an admin | Yes | No |
| Settings, content, inboxes, GEO | Yes | Yes |

**To add an admin**

1. Sign in as the super admin and open **Users**.
2. Click **Add user**.
3. Enter the email and a password of at least 8 characters, then click **Create user**.

**To delete an admin:** open **Users** and click **Delete** next to the account. That person loses access immediately.

**Good to know**

- Other admins see a notice that only the super admin can make changes.
- The super admin cannot delete their own account.
- The list shows every account as "Admin", including the super admin.

Full guide: [How to Manage Dashboard Users](./HOW-TO-USE-DASHBOARD-USERS.md)

### Other changes you may notice

- Images can be up to **50 MB**.
- **Save as PDF** on the FAQ page now opens the print window correctly.
- Keeping several inbox tabs open no longer blocks the dashboard.
- Jobs, success stories and article edits are kept when the server restarts.

---

## Part 2 — For whoever deploys

Do these in order.

1. **Back up MongoDB.** This update includes a major upgrade of the database library.
2. **Set a new `JWT_SECRET`** in the production environment. The backend refuses to start without a random value of at least 32 characters. Everyone will need to sign in again. Generate one with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

3. **Check `MFA_CODE_SECRET`.** Leave it empty to use `JWT_SECRET`, or set a different random value of at least 32 characters.
4. **Make sure the `a.osman@bab.com.sa` account exists**, or nobody can manage admins. See [section 6 of the cutover guide](../deploy/ROOT-CUTOVER.md#6-super-admin-account).
5. **Deploy:**

   ```bash
   git pull
   docker compose up --build -d
   ```

   If you use PM2 instead, install packages in `backend` and `frontend`, run `npm run build`, remove the old PM2 processes, then run `pm2 start ecosystem.production.config.cjs`.

6. **Update nginx.** Copy the new `client_max_body_size 52m;` from [`nginx-root-hosting.conf`](../deploy/nginx-root-hosting.conf), then run `sudo nginx -t && sudo systemctl reload nginx`.

### Check that it worked

- [ ] `https://leapai.ai/backend/api/public/health` shows `"status":"ok"`
- [ ] You can sign in and receive the email code
- [ ] **Users** shows the **Add user** button for the super admin only
- [ ] A test message sent from a tagged link shows its source in the inbox
- [ ] Uploading an image works

### If something goes wrong

| Problem | Likely cause |
|---------|--------------|
| Backend keeps restarting, or everyone is signed out and cannot sign in | `JWT_SECRET` is missing, too short or an example value. Run `docker logs leap-backend` |
| "ADMIN_PASSWORD must be set…" in the log | The database has no account for `ADMIN_EMAIL`, and no strong `ADMIN_PASSWORD` is set to create it |
| Login says the verification service is unavailable | The SMTP settings are wrong |
| Large images fail with "too large" | The nginx limit was not updated |

### Changed behaviour on the server

- Port 4000 (backend) is reachable only from the server itself. The website still reaches it normally.
- The health address returns an error (503) when the database is down.
- Seeding adds missing starter content but never overwrites or deletes existing content. `npm run sync` still overwrites the starter items.

---

## Part 3 — For developers

**Run the backend tests** (in-memory database, no email sent):

```bash
cd backend
npm test
```

**Main package updates**

| Package | Old | New |
|---------|-----|-----|
| next | 16.2.6 | 16.5.1 |
| mongoose | 8.24.5 | 9.13.4 |
| nodemailer | 9.1.1 | 10.6.6 |
| multer | 2.4.0 | 2.5.0 |

When you upgrade `next`, also change the version of `@next/swc-linux-x64-musl` in `frontend/Dockerfile`.

**Where things are**

| Feature | File |
|---------|------|
| Super admin rule | `backend/src/middleware/auth.ts` |
| Capturing the lead source | `frontend/lib/lead-source.ts` |
| Saving the lead source | `sanitizeLeadTracking` in `backend/src/lib/validate.ts` |
| Totals per source | `GET /api/admin/lead-sources` in `backend/src/routes/admin.ts` |
| Tests | `backend/test/security.test.ts` |

**Privacy:** each lead now stores its campaign tags, referring website and landing page. Check that the privacy policy covers this.

### Known limits

- There is no change-password page yet.
- The contact and careers inboxes list the newest 200 items. Lead source totals count all leads.
- `scripts/e2e-test.ps1` does not work, because it was written before email codes were added to login.

---

*Last updated: 13 December 2026*
