# Precon ERP

ERP for a manufacturer of precon (precast concrete) sumps and microbes. See `CLAUDE.md` for the full scope and build phases.

**Products:** the business makes two product types:
- **Sump**, in litre sizes 3,000 / 4,000 / 5,000 / 6,000 / 8,000 / 10,000 / 12,000 / 15,000 / 20,000. **Each size is its own stock item**, with its own quantity and low-stock alert level.
- **Microbes**, a single stock count in packs.

Wherever a product is chosen, it's either **Sump + size** or **Microbes**. A lead's sump size is optional; an order's is required.

> **Live product: the sales + telecaller + admin CRM.** Leads (import, API, Meta), round-robin, the telecaller workbench, sales pipeline, master dashboard, follow-ups and calendar, reports and export, WhatsApp templates, in-app notifications and GPS site check-ins.
> The **operations modules** (finance, stock, vendors, service, installations, HR leave / holidays / LOP / allowances) are built but **switched off** by `OPERATIONS_ENABLED` (see "Product switch" below). Their code and tables are kept, ready to switch on when the business expands into operations.

**Current status: Phases 1–3, the web part of Phase 5, and the web HR pieces are done.** The Phase 4 mobile app (GPS attendance, location check-in, dialer) is not started.

- **Phase 1:** DB schema for users, roles and permission tags, JWT auth (login/logout), the RBAC guard, and admin endpoints for assigning tags.
- **Phase 2:** leads (#1), sales follow-ups (#2), closed/won leads (#3), and the follow-up calendar (#17).
- **Phase 3:** sales orders and revenue per employee (#7), customer payments and overdue balances (#13), vendors, purchases and payables (#14), and the production stock dashboard (#6).
- **Phase 5 (web):** installation scheduling (#12), post-install service jobs (#4), service follow-ups (#5), and site visits with admin-managed tags (#18).
- **HR (web):** leave application and approval (#19), company holidays and the team leave calendar (#16), the Loss of Pay monthly summary (#19), and allowances (#8).

```
/api   NestJS 12 + Prisma 7 + PostgreSQL   (port 4000)
/web   Next.js 16 (App Router) + Tailwind  (port 3000)
```

## Android app

The native app for telecallers and sales is in [`mobile/`](mobile/README.md). It uses this same API.

## Run locally

Prerequisites: Node 20+ and PostgreSQL running locally (Homebrew: `brew services start postgresql@16`).

```bash
# 1. Database
createdb precon_erp

# 2. API
cd api
cp .env.example .env        # set DATABASE_URL, JWT_SECRET, SEED_USER_PASSWORD
npm install                 # also generates the Prisma client
npm run db:deploy           # apply migrations
npm run db:seed             # roles, tags, demo users, and sample data for every module
npm run start:dev           # http://localhost:4000/api/v1  (Swagger: http://localhost:4000/api/docs)

# 3. Web (new terminal)
cd web
cp .env.example .env.local
npm install
npm run dev                 # http://localhost:3000
```

## Production server: backups and restore

Precon runs on the VPS in `/opt/precon-crm` (Compose project `precon`: `precon-db`, `precon-api`, `precon-web`) behind the server's existing Traefik. Update with `cd /opt/precon-crm/deploy && ./deploy.sh --pull`.

**What runs:** `deploy/backup.sh`, nightly at 21:00 UTC (2:30 am India time), from `/etc/cron.d/precon-backup`. Log: `/var/log/precon-backup.log`.

**What each backup holds:** the whole Precon database (`precon_<date>.dump`, a `pg_dump` custom-format file) and the uploads volume: the file library (brochures, images) and lead voice notes (`precon_files_<date>.tar.gz`). It does not hold `deploy/.env.production` (database password, JWT secret); keep a copy of that in a password manager.

**Where, and how long:** both are kept for 30 days in two places:
- on the server, in `/var/backups/precon`
- off-site, in Backblaze B2 at `b2crm:faith-crm-backups/precon/daily/`, as one file per night (`precon_<date>.tar.age`) encrypted with age

The off-site copies can only be opened with the private key in `/root/.precon-backup-age-key.txt`, so keep a copy of that key off the server too.

**Restore from the server copy.** This replaces the current data with the backup's, so take a fresh backup first:

```bash
cd /opt/precon-crm/deploy
./backup.sh                                            # safety copy of the current state
ls -lt /var/backups/precon                             # pick the backup
F=/var/backups/precon/precon_YYYY-MM-DD_HHMM.dump
docker compose -p precon --env-file .env.production stop api web
docker exec -i precon-db pg_restore -U precon -d precon --clean --if-exists --no-owner < "$F"
# uploaded files too, only if they were lost:
docker run --rm -v precon_files:/files -v /var/backups/precon:/in:ro busybox \
  sh -c 'rm -rf /files/* && tar xzf /in/precon_files_YYYY-MM-DD_HHMM.tar.gz -C /files'
docker compose -p precon --env-file .env.production start api web
```

**Restore from the off-site copy** (the server's copies are gone, or this is a new server with Precon deployed and an empty database):

```bash
rclone lsl b2crm:faith-crm-backups/precon/daily/       # pick one
mkdir -p /root/precon-restore && cd /root/precon-restore
rclone copy b2crm:faith-crm-backups/precon/daily/precon_YYYY-MM-DD_HHMM.tar.age .
age -d -i /root/.precon-backup-age-key.txt precon_YYYY-MM-DD_HHMM.tar.age | tar xf -
# gives precon_YYYY-MM-DD_HHMM.dump and precon_files_YYYY-MM-DD_HHMM.tar.gz:
# restore them as above (use /root/precon-restore in place of /var/backups/precon)
```

## Testing from other devices on the same Wi-Fi (local network only)

> **This is not a deployment.** It runs the dev servers on your Mac so a phone or another laptop **on the same Wi-Fi** can try the app with demo data. Nothing is exposed to the internet. There's no HTTPS, no domain, and no production build. Real hosting will be set up separately later.

**How it works.** The browser only talks to the web app on port **3000**. The web app forwards every `/api/v1/...` request to the API on this Mac (a `rewrites` rule in `web/next.config.ts`). So the phone never needs the API's address and no CORS is involved.

1. **Find your Mac's Wi-Fi IP:** `ipconfig getifaddr en0` (e.g. `192.168.31.50`).
2. **Start the API** in terminal 1: `cd api && npm run start:dev`. It listens on `0.0.0.0:4000`, set by `HOST` in `api/.env`.
3. **Start the web app** in terminal 2: `cd web && npm run dev:lan`. It listens on `0.0.0.0:3000`.
4. **On the phone or other laptop** (same Wi-Fi), open `http://<your-mac-ip>:3000` and sign in with a demo user.
   - **Port 3000 already in use** (for example by another project's dev server): start this one with `cd web && npx next dev --hostname 0.0.0.0 --port 3001` and open `:3001` instead. Opening `:3000` would show the other app.

Things to know:

- **The IP can change** when the Mac reconnects to Wi-Fi or the router restarts. Re-run step 1 and use the new address; nothing in the code needs changing. To keep it fixed, reserve the address for your Mac in the router's DHCP settings.
- **Both devices must be on the same network.** Phones on mobile data, guest Wi-Fi, or networks with "client isolation" can't reach the Mac.
- **Firewall:** if macOS asks whether `node` may accept incoming connections, choose **Allow**. If the firewall is on and blocking, allow `node` under System Settings → Network → Firewall → Options.
- **Use `http://`, not `https://`,** in the phone's browser.
- **Keep the Mac awake** with the lid open, or use `caffeinate`, while testing.
- **Dev-only settings:**
  - `allowedDevOrigins` in `web/next.config.ts` lets `192.168.*.*` and `10.*.*.*` addresses load development assets. It only affects `next dev`.
  - `HOST=0.0.0.0` makes the API reachable on the LAN. Set `HOST=127.0.0.1` to keep it on this Mac only.
  - `CORS_ORIGINS` in `api/.env` only matters if a browser calls the API directly instead of through the web app.
- **Anyone on the same Wi-Fi** can open the login page while the servers run, so only use demo data and passwords.

### Demo users (password = `SEED_USER_PASSWORD` in `api/.env`)

| Role               | Email |
|--------------------|-------|
| admin              | admin@precon.local (Asha) |
| sales              | sales@precon.local (Suresh), sales2@precon.local (Priya) |
| telecaller         | telecaller@precon.local (Tara), telecaller2@precon.local (Kavya), telecaller3@precon.local (Arjun): the round-robin rotation |
| factory_supervisor | supervisor@precon.local (Farid), tech@precon.local (Ravi, service technician) |

Every demo user follows their **role preset** exactly. The seed clears any per-user tag overrides.

### Role presets (requirement #20)

Admins don't pick individual tags. They pick a **role** on **Admin → Users**, and the role's preset decides every tag. **Changing someone's role resets their tags to the new preset** and clears any custom grants or revokes. The presets live in `api/src/access-control/permission-catalog.ts` (`ROLE_DEFINITIONS`). Re-running the seed re-syncs them.

| Role | Sees in the sidebar | Tags |
|------|---------------------|------|
| **admin** | Everything | All tags |
| **sales** | CRM (Leads, Won, Follow-ups, Calendar), Orders, Revenue (own), Site visits, own leave and allowances | `leads.read` `leads.write` `followups.write` `sales.read` `sales.write` `sitevisit.read` `sitevisit.write` + own leave and allowances |
| **telecaller** | Leads (read), Won, Follow-ups, Calendar, own leave and allowances. No finance, stock or HR admin | `leads.read` `followups.write` + own leave and allowances |
| **factory_supervisor** | Stock, Installations, Service jobs, Service follow-ups, Site visits, own leave and allowances. No CRM or finance | `stock.read` `stock.write` `installations.read` `installations.write` `service.read` `service.read_all` `service.write` `sitevisit.read` `sitevisit.write` + own leave and allowances |

- **Own leave and allowances** means `leave.apply`, `leave.read` (team calendar and holidays), `allowances.read` and `allowances.claim`.
- **"Own" scoping:** sales see only their own leads and orders because they have `leads.read` and `sales.read` without the matching `*_read_all` tag.
- **Revenue (own):** the Revenue page shows a salesperson only their own row. Admins with `finance.dashboard` still see every salesperson.
- **Service for supervisors:** supervisors get `service.read_all` because they run the service team.
- **Sales and service:** service jobs aren't in the sales preset.
- **Per-user overrides:** `PUT /users/:id/permissions` still exists for exceptions, and "View tags" on the Users screen shows anyone's effective tags.
- **Who can import leads:** `leads.import` (admin and sales by default, not telecallers). Admin ticks individual telecallers under **Permissions & tags → Who can import leads**. The checklist on the Import page only affects that upload; the automatic paths (Meta webhook, public API, quick add) keep using each telecaller's global round-robin switch.
- **Who can export leads:** `leads.export`, admin only (not in the sales, telecaller or supervisor presets). Every export is logged in the account history.

The seed also adds 10 sample leads. Suresh has 5, Priya has 4, and 1 is unassigned. They cover every source, product and status. There are 14 follow-ups, dated relative to the day you seed, so some are always overdue, some due today and some upcoming. The seed adds sample leads only when the leads table is empty. Run `npm run db:reset` to start over.

The finance and stock seed adds the following. Dates are relative to the day you seed.

- **Stock:**
  - Sump 3,000 L: 6 (alert at 3)
  - Sump 4,000 L: 5 (alert at 3)
  - **Sump 5,000 L: 2 (alert at 3), low**
  - Sump 6,000 L: 4 (alert at 2)
  - Sump 8,000 L: 3 (alert at 2)
  - Sump 10,000 L: 7 (alert at 3)
  - **Sump 12,000 L: 2 (alert at 2), low**
  - Sump 15,000 L: 3 (alert at 1)
  - Sump 20,000 L: 2 (alert at 1)
  - Microbes: 40 packs (alert at 25)
- **4 sales orders from won leads:**
  - SO-0001 Senthil Farms (Suresh): 20 packs of microbes. ₹8,000 of ₹18,000 **overdue**
  - SO-0002 Divya Hospital (Priya): 2 × Sump 20,000 L. ₹2,20,000 of ₹4,20,000 **overdue**
  - SO-0003 Sri Murugan Residency (Suresh): 1 × Sump 5,000 L. ₹45,000 due in 10 days, not yet delivered
  - SO-0004 Kongu Engineering College (Priya): 1 × Sump 15,000 L, fully paid
- **2 won leads with no order yet**, for trying the conversion: Sakthi Hardware Stores (Suresh, microbes) and Palani Hill Resorts (Priya, Sump 10,000 L).
- **3 vendors:**
  - Ramco Cement: ₹1,30,000 owed, ₹50,000 of it **overdue**
  - Sri Balaji Steels: ₹1,40,000 owed, not yet due
  - KPN Transports: settled

Each part of the seed is skipped if its table already has data.

The service seed adds the following.

- **4 installations:**
  - Completed: Divya Hospital, Kongu Engineering College and Senthil Farms.
  - Sri Murugan Residency, **scheduled in 3 days**. Its order isn't delivered yet, so completing the installation will deliver it.
- **5 service jobs** on the completed installations:
  - SJ-0001 Divya complaint: high priority, in progress, with an **overdue** follow-up.
  - SJ-0002 Divya pre-monsoon cleaning: urgent, open, unassigned.
  - SJ-0003 Kongu warranty: resolved.
  - SJ-0004 Kongu annual check: open, with an **overdue** follow-up.
  - SJ-0005 Senthil Farms microbe check: open.
- **5 site-visit tags:** survey, measurement, complaint-visit, installation-check and soil-test.
- **4 site visits** that use the tags.

The HR seed adds the following.

- **12 company holidays for 2026.** This is a *sample* Tamil Nadu list; check it against the official one.
- **9 leave applications** covering every status:
  - Suresh: approved casual (last month), approved sick (this month), and pending casual (next week).
  - Priya: approved **unpaid** (2 days, LOP) and a rejected casual request with a reason.
  - Tara: pending casual.
  - Farid: approved casual coming up, and a cancelled sick request.
  - Ravi: approved **unpaid** (1 day, LOP).
- **2 absences without approval**, for Tara and Ravi. In October: Priya has 2 LOP days, Ravi 2 and Tara 1.
- **9 allowance entries:**
  - Approved, pending and rejected ones.
  - Some linked to Ravi's and Farid's site visits or installations.
  - One of Priya's is from last month.

## Product switch: operations modules (`OPERATIONS_ENABLED`)

One setting in **`api/.env`** decides whether the operations modules exist in the product. It's **off by default**: unset, `false`, or anything other than `true` / `1` / `yes` / `on` means off.

```bash
# api/.env
OPERATIONS_ENABLED=false   # live product: CRM only (default)
OPERATIONS_ENABLED=true    # bring finance, stock, vendors, service, installations and HR back
```
Then restart the API (`npm run start:dev`). The web app reads the setting from the API (`GET /api/v1/config`), so there's nothing to change in `web/`; just reload the browser.

| | **OFF** (default) | **ON** |
|---|---|---|
| Sidebar, every role including admin | Dashboard, CRM (Leads, Won, Follow-ups, Calendar, Site visits, Reports) and Admin (Users, Permissions & tags, Lead assignment, Message templates, API keys) | Also Finance, Operations, HR and Admin → Business overview, exactly as before |
| Operations pages (`/orders`, `/finance/*`, `/vendors`, `/stock`, `/installations`, `/service`, `/leave`, `/holidays`, `/hr/*`, `/allowances`, `/admin/overview`), even typed into the address bar | "This module isn't available" | Open, with the usual permissions |
| Operations API routes (sales orders, finance, vendors, stock, installations, service jobs and follow-ups, leave, holidays, LOP, allowances, HR) | **404** "This module is switched off", for everyone, admin included | Normal |
| Admin landing page | The sales/telecaller master dashboard | Same; the old finance/operations view is under Admin → Business overview |
| On CRM pages | The sales-order link and "Convert to order" on won leads, and the installation link on site visits, are hidden | Shown |

- **Not affected either way:** leads, import, public API and Meta webhook, round-robin, telecaller workbench, sales dashboard, master dashboard, follow-ups, calendar, reports and export, WhatsApp templates, notifications, GPS site visits.
- **Revenue while off:** revenue figures (sales dashboard, master scorecard, revenue report) come from sales orders. Existing orders still count, but with orders switched off no new ones can be recorded, so revenue won't grow until operations are switched on.
- **Roles:** the live roles are admin, sales and telecaller, with their CRM tags. The operations tags (finance, stock, service, installations, HR) stay in the role presets and on the Permissions page but have no effect while the switch is off. The factory supervisor role gets a "switched off" notice.
- **How it works:** operations controllers carry an `@OperationsFeature()` marker, and a global guard (`api/src/features/`) answers 404 for them while the switch is off. The web sidebar items and page paths are listed in `web/src/lib/features.ts`.

## How access control works

- Each user has one **role**. Each role has default **permission tags**, e.g. `users.read`.
- Admin can **grant** extra tags to a single user or **revoke** tags from them. Effective tags = role tags + granted tags − revoked tags.
- Each tag belongs to a **module**. A user's visible modules are the modules of their tags.
- Every route must declare exactly one policy. A route with no policy is refused (deny by default).
  - `@Public()`: no login needed
  - `@AuthenticatedOnly()`: any logged-in active user
  - `@RequirePermissions('tag', ...)`: needs all the listed tags. Checks tags, never role names.
  - `@RequireAnyPermission('tag', ...)`: needs at least one of the listed tags (e.g. an employee picker used by both approvers and allowance managers).
- Tags are read from the DB on every request, so admin changes take effect immediately.
- Logout revokes the token's `jti`. That token is rejected from then on.
- The tag catalog lives in `api/src/access-control/permission-catalog.ts`. To add a module, add its tags there, re-run the seed, and decorate its endpoints.
- The web UI hides nav items and buttons the user lacks tags for. That's only for convenience. The API enforces every rule.

### CRM tags (Phase 2)

| Tag | Allows |
|-----|--------|
| `leads.read` | See leads assigned to you, their follow-ups, the won list and the calendar |
| `leads.read_all` | Widens `leads.read` to every lead, including unassigned ones |
| `leads.write` | Create leads and edit leads you can see (details, notes, pipeline status) |
| `leads.quick_add` | Admin, or one designated intake person. Quick add WhatsApp enquiries (phone, optional name and first message); they go round-robin to the telecallers. Doesn't allow editing, importing or assigning leads |
| `leads.qualify` | Telecaller preset. Update leads **assigned to you** after a call: name, email, city, product, size, notes and pipeline status. Phone and source stay locked (the phone is what duplicate checks match on); no creating, importing or reassigning |
| `leads.assign` | Choose or change who a lead is assigned to; see Admin → Lead assignment and switch telecallers in or out of the rotation |
| `leads.audit` | Admin. See a lead's full change history |
| `reports.view` | Sales and telecaller presets. Reports page with your own numbers, and exports of them |
| `reports.view_all` | Admin. Reports for everyone (revenue still needs `sales.read_all` or `finance.dashboard`) |
| `templates.manage` | Admin. Create and edit the WhatsApp message templates |
| `live.view` | Admin. The Live board (`/live`) and the dashboard's Live now card: who is on a call, ringing, idle or not reporting |
| `leads.receive_qualified` | Sales preset. Puts the holder in the round-robin for leads telecallers qualify. Not given to admin |
| `leads.auto_assign` | Puts the holder in the round-robin for incoming leads (telecaller preset). Not given to admin: admin manages the rotation, it doesn't receive leads |
| `followups.write` | Schedule, reschedule and complete follow-ups on leads you can see |

- **Who sees which leads** (by tags, not role names):
  - `leads.read_all` (admin): every lead.
  - Telecallers (`leads.auto_assign`): leads assigned to them **plus leads they worked and handed to a salesperson**, which they can still open and edit (status, notes, follow-ups, calls; not phone or source).
  - Everyone else, i.e. salespeople: **only leads assigned to them**. Not other salespeople's, not unassigned ones. The same goes for their dashboard, follow-ups and site-visit list.
- Admin sees all leads because they hold `leads.read_all`, not because of their role name.
- A salesperson's lead is auto-assigned to them, and they can't reassign it.
- A lead outside your scope returns 404, not 403, so its ID can't be probed.

### Finance and stock tags (Phase 3)

| Tag | Allows |
|-----|--------|
| `sales.read` | See sales orders credited to you |
| `sales.read_all` | Widens `sales.read` to every order |
| `sales.write` | Convert won leads into orders; edit or cancel orders you can see |
| `payments.read` | See amounts received, balances, and the company-wide balance-overdue list |
| `payments.write` | Record or remove customer payments |
| `vendors.read` / `vendors.write` | View / manage vendors, purchases and vendor payments |
| `stock.read` / `stock.write` | View stock / add production, adjust, set alert levels, **and mark orders delivered** |
| `finance.dashboard` | Revenue for every salesperson and the company-wide finance card. Without it, `sales.read` holders see only their own revenue |

- Admin holds all of these.
- Salespeople hold only `sales.read` and `sales.write`, scoped to their own orders. They don't see payment or balance fields. The API leaves those fields out unless the user holds `payments.read`.
- The factory supervisor holds the stock tags (see **Role presets** above for every role).
- Marking an order delivered needs `sales.read` plus `stock.write`. So by default only admin can deliver. To let the supervisor deliver, an admin grants them `sales.read` and `sales.read_all`.

### Service and installation tags (Phase 5)

| Tag | Allows |
|-----|--------|
| `installations.read` | See the installation schedule (calendar and list) and installation details |
| `installations.write` | Schedule, reassign, reschedule, start and complete installations |
| `service.read` | See service jobs for **customers you sold to** (you're the order's salesperson) **or jobs assigned to you** |
| `service.read_all` | Widens `service.read` to every job |
| `service.write` | Raise service jobs, update them, and schedule or complete their follow-ups (on jobs you can see) |
| `sitevisit.read` / `sitevisit.write` | View / record and edit site visits and choose their tags |
| `sitevisit.manage_tags` | Add, rename, recolour, retire or delete site-visit tags |

- Admin holds all of these.
- The factory supervisor holds the installation, service (all jobs) and site-visit tags.
- Salespeople hold the site-visit tags but no service tags. Grant `service.read` to an individual if they need to see their customers' jobs.

### HR tags

| Tag | Allows |
|-----|--------|
| `leave.apply` | Apply for and withdraw your own leave; see your own history, balance and monthly LOP |
| `leave.read` | Team calendar (holidays and who is on approved leave) and the holiday list |
| `leave.approve` | See every application, approve or reject (never your own), record absences without approval, and see everyone's LOP summary |
| `holidays.manage` | Add, edit and remove company holidays |
| `allowances.read` | See your own allowances and monthly total |
| `allowances.claim` | Submit your own allowance claims (pending until approved) |
| `allowances.manage` | See everyone's allowances, add for anyone (approved immediately), and approve or reject claims |

- Every employee gets `leave.apply`, `leave.read`, `allowances.read` and `allowances.claim`.
- Admin gets all the HR tags.
- The leave type is hidden on the team calendar except from approvers and the person themselves, so sick leave stays private.

## HR rules (leave, holidays, LOP, allowances)

The rules live in `api/src/hr/hr-config.ts` and `api/src/hr/lop.service.ts`. They are deliberately simple: the output feeds payroll later, but this is not payroll.

- **Working days:** every day except the weekly off and company holidays.
  - The weekly off defaults to Sunday. Change it with `WEEKLY_OFF_DAYS`, e.g. `0,6` for a 5-day week.
  - Leave and LOP **day counts are always computed from the dates**, never stored, so editing a holiday updates every number.
- **Leave:** the types are casual, sick and unpaid. Status runs `PENDING → APPROVED` or `REJECTED`, and the employee can `CANCEL` (withdraw) it.
  - Paid leave per calendar year: **12 casual and 6 sick**. Unused days don't carry over, and there's no pro-rating for joining date.
  - Applying for casual or sick leave is refused if it exceeds what's left after approved and pending leave. The error suggests applying the extra days as unpaid.
  - A date range that's all holidays or weekly offs is refused, as is one that overlaps your own pending or approved leave.
  - One application covers at most 60 calendar days.
  - Withdrawing works while pending, or while approved but not yet started.
  - Approvers can't decide their own leave, and rejecting needs a reason.
- **LOP, per employee per month (working days only):**
  - **Paid leave** = approved casual and sick days.
  - **LOP** = approved **unpaid** leave days + **absences without approval**. An absence is a working day an approver recorded as away without approved leave. It's only counted if no approved leave covers that day.
  - **Present-equivalent** = working days − paid leave − LOP. These are days assumed worked, since there's no attendance data yet.
  - **Paid days** = working days − LOP. This is what payroll will use.
  - Pending leave counts as neither. It's reported separately so it can be decided before the month closes.
  - Rejected or cancelled leave counts as nothing. If the person stayed away anyway, record an absence.
  - Absences can only be recorded for today or earlier, on a working day, once per person per day. When GPS attendance arrives with the mobile app, it can create these automatically.
- **Allowances:** the types are travel, food, site and other. Each records an amount, a date (not in the future), a description, and optionally a linked site visit or installation. Without `allowances.manage`, you can only link your own visits or installations assigned to you.
  - Employee claims start **pending**. Entries added by an `allowances.manage` holder are **approved** immediately.
  - Rejecting needs a reason. Employees can withdraw their own pending claims.
  - The monthly total counts **approved** entries only. Pending amounts are shown separately.

## Service and installation rules

- **Installations:** one per sales order. Any order that isn't cancelled can be scheduled. The flow is `SCHEDULED → IN_PROGRESS → COMPLETED`, and "start" can be skipped. Completed installations are locked.
  - An installation past its date and not yet completed is flagged **late**.
  - **Completing an installation is what makes the customer eligible for service jobs.**
  - If the order wasn't delivered yet, completing also delivers it and reduces stock in the same transaction. That needs `stock.write`.
- **Service jobs:**
  - A job can only be raised against a **completed** installation. With `service.read_all` that's any customer; otherwise only customers you sold to.
  - Types are complaint, maintenance and warranty. Priority runs low → urgent. Status runs `OPEN → IN_PROGRESS → RESOLVED`. Resolving records the time, and reopening clears it.
  - The assignee must hold `service.write`.
- **Service follow-ups:** work like sales follow-ups. Each is pending until an outcome is recorded, and it's overdue once its time passes. Overdue ones are shown in red.
- **Site visits:**
  - Each records a date, the person who visited (anyone active), customer or site, address, purpose, and optionally the installation it's about.
  - Tags come from the admin-managed list. A **retired** tag is hidden from new visits but stays on old ones. A tag that's in use can't be deleted, only retired.

## Finance and stock rules

- **Stock items:** every sump size is a separate stock item (SKU `SUMP-3000` … `SUMP-20000`), and microbes is `MICROBES`. The valid sizes are defined in `api/src/stock/product-catalog.ts`. An order points at exactly one stock item, so delivering it reduces that size's count. The Stock screen groups all sump sizes under **Sump**, and Microbes is shown separately.
- **Choosing a product:**
  - When converting a won lead, pick **Sump + size** or **Microbes**.
  - The size defaults to the lead's size. A sump order without a valid size is refused, and so is a size on a microbes order.
  - On a lead, the sump size is optional ("Not decided yet"), and switching a lead to microbes clears it.

- **Money:** stored as Decimal(12,2) rupees and sent over the API as strings ("125000.00"). Business dates (order, due, paid on) are plain dates in `YYYY-MM-DD`. "Today" uses `BUSINESS_TIMEZONE` (default `Asia/Kolkata`).
- **Sales orders:**
  - Only a `WON` lead can be converted, with one order per lead.
  - Revenue goes to the lead's salesperson. Crediting someone else needs `sales.read_all`.
  - The payment due date defaults to the order date + 30 days.
  - A lead with an active order can't be moved out of `WON`. Cancel the order first.
- **Balance due** = total − payments.
  - Overpayment is refused.
  - An order is **overdue** when a balance remains after its due date.
  - A cancelled order owes nothing. Only undelivered orders with no payments can be cancelled.
  - The total can't be lowered below what's already been received.
- **Delivery:** marking an order delivered reduces stock in the same transaction and logs a stock movement. It's refused if stock is short, so stock never goes negative. Product and quantity are locked after delivery.
- **Vendor outstanding** = purchases − payments to that vendor.
  - Payments are applied to the oldest bills first. That shows how much of each bill is unpaid, and the overdue amount is the unpaid part of bills past their pay-by date.
  - Paying more than is owed is refused.
- **Revenue by employee:** order value per salesperson, by order date, excluding cancelled orders. It also shows how much has been collected and how much is still outstanding.

## CRM rules

- **Pipeline:** `NEW → CONTACTED → QUALIFIED → QUOTED → WON`, or `LOST` from any stage. Any status can be set. Entering `WON` or `LOST` sets `closedAt`, and reopening clears it.
- **Follow-ups:** each one is *pending* until an outcome is recorded (connected, no answer, call back, interested, not interested, quote sent, other). It's *overdue* when pending and its time has passed. A completion can be reopened if it was recorded by mistake.
- **Phone numbers:** stored normalized. `98765 43210` becomes `9876543210`.
- **Duplicates from outside:** import, the public API and the Meta webhook never create a second lead for the same phone. Phones match on their **last 10 digits**, so `+919876543210`, `919876543210` and `9876543210` are the same customer. The lead's detail page shows where it came from, for example "Import: march.xlsx", "API key: Website form" or "Meta lead form 123".

## Getting leads in: Quick add, import, public API, Meta webhook

All four go through one intake service (`api/src/intake/`), so validation, duplicate handling and **round-robin assignment** are the same everywhere.

### Round-robin assignment to telecallers

**Phone is the only required field, everywhere a lead is created** (New lead on web and phone, Quick add, import, the public API, Meta). Enquiries often arrive as just a WhatsApp number. One phone rule applies on every path: an Indian mobile typed any way ("9791006137", "+91 97910 06137", "097910 06137") is stored as `+919791006137`. Duplicates are matched on the last 10 digits. Until someone adds a name, every screen, notification and report shows the phone number in its place, and WhatsApp templates fall back to a neutral greeting ("Hi," / "Dear Sir/Madam,").

The business gets 50-60 leads a day from Meta click-to-WhatsApp ads, with name and phone only, shared across 3 telecallers.

- **Who is in the rotation:** active users holding `leads.auto_assign` (the telecaller preset) whom the admin has left **switched on** under Admin → Lead assignment. Switch someone off for leave, and they're skipped until switched back on.
- **Rule:** every new lead from an import, the API or Meta **without a chosen person** goes to the member who has waited longest since their last round-robin lead. With A, B and C that gives A, B, C, A, B, C… within one upload, across uploads and API calls, and through the day. Someone newly added, or switched back on after missing turns, is next.
- **Fair under load:** the pick and the new lead are saved in one database transaction behind a lock, so two leads arriving at the same moment never get the same turn. A duplicate (phone already a lead) is skipped and uses no turn.
- **Not in the rotation:** leads typed in by hand on "New lead" follow the old rule, and import rows that name a salesperson go to that person.
- **Manual change:** admin opens a lead and changes "Assigned to". The lead is then no longer counted as round-robin (`autoAssigned` cleared).
- **No one switched on:** leads arrive unassigned, and the import result and the Lead assignment page say so.
- **Admin view:** Admin → Lead assignment (`leads.assign`) shows a day's leads (today by default), how many came by round-robin, how many are unassigned, and each telecaller's count with an "Even ✓" check. It also shows who is next and each person's on/off switch.

### Quick add for WhatsApp enquiries (Leads → Quick add)

Click-to-WhatsApp ads land in the company WhatsApp with no form data. One intake person logs each chat in seconds, and the round-robin shares them out, so telecallers don't compete for leads.

- **Who:** anyone with `leads.quick_add`. Admins have it. To make someone else the intake person, grant just this tag on their permissions (Admin → Permissions & tags): it doesn't let them create other leads, edit, import or assign. A telecaller who does intake still receives a fair share of the leads; switch them off under Lead assignment if they shouldn't.
- **Form:** phone (required), name and their first message (both optional). Press Enter to add; the form clears and the cursor goes back to the phone box for the next one. Shift+Enter makes a new line in the message.
- **Phone:** `98765 43210`, `+91 98765-43210`, `919876543210`, `098765 43210` and `0091 98765 43210` are all saved as `+919876543210`. A non-Indian number needs + and its country code. Anything else is refused with a reason.
- **Saved as:** source **WhatsApp**, status New, product unknown, the message as the lead's notes, and no name until the telecaller learns it (screens show the phone number instead).
- **Duplicates:** a number that is already an **open** lead (New, Contacted, Qualified or Quoted) is not added. The screen says whose lead it is. A past Won or Lost customer enquiring again gets a new lead, marked "enquired before". The same number added twice at the same moment (a double Enter, or two people) still creates one lead.
- **Feedback:** each add shows who it went to ("Added, assigned to Kavya Telecaller"), with a one-tap **WhatsApp** button that opens the chat, the number you've added today, and today's split across telecallers.
- **Where:** Leads → **Quick add** (button on the Leads page and on the admin dashboard, and in the menu). Works on a phone browser too.

### 1. Bulk import (Leads → Import)

- **Who:** anyone with `leads.write` (admin, sales). Telecallers don't have it.
- **Meta exports work as they are:** only `name` and `phone` are required, and Meta's `full_name` / `phone_number` headings, its `p:+91…` phone values and its UTF‑16 tab-separated CSV download are understood. Other Meta columns (id, ad name…) are ignored and listed. Pick **"Source for rows without one"** (Meta by default) on the import screen.
- **Sample file:** `web/public/samples/meta-leads-sample.csv` (also linked on the import screen). It has 30 name + phone rows; 2 phones already exist in the demo data and 1 is repeated, so on fresh demo data it gives **27 created, 3 skipped, 9 / 9 / 9**.
- **Template:** `.xlsx` (with dropdowns and a "How to fill" sheet) or `.csv`. Columns: `name`*, `phone`*, `city`, `product` (Sump or Microbes; blank = not known yet, and a size on its own means Sump), `sump size` (3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000 or 20000; "10,000 L" also works), `source` (Meta, Manual, Website, Referral, Other; blank uses the import screen's choice), `assigned salesperson` (email or full name), `notes`. Header names are matched loosely ("Mobile", "Sump Size (litres)" and so on); unknown columns are ignored and listed.
- **Assigning:** a blank salesperson means **round-robin** to the telecallers. With `leads.assign` (admin) you can name anyone. Without it (sales) you can only name yourself, to keep a row; naming someone else fails that row.
- **Result:** counts of created, skipped as duplicates (phone already a lead, or repeated earlier in the same file), and failed rows with their row number and reasons. It also shows **who got how many** of the new leads, and who each created lead went to. Valid rows are imported even when other rows fail.
- **Nothing is imported** when the file isn't a readable `.csv`/`.xlsx` (old `.xls` gets a "Save As .xlsx" hint), when the `name` or `phone` heading is missing, when there are no rows, when it's over 2 MB, or when it has over 2,000 rows. The template's "Example - …" rows are refused.

### 2. Public create-lead API (requirement #21)

- **Keys:** Admin → API keys (`apikeys.manage`, admin only). Generate a key, which is shown **once**. Only its SHA-256 hash and first characters are stored. Revoking takes effect immediately, and "last used" is recorded.
- **Endpoint:** `POST http://<server>:4000/api/v1/public/leads`, or through the web app at `http://<server>:3000/api/v1/public/leads`.
- **Headers:** `Content-Type: application/json` and `X-API-Key: precon_…`.
- **Body:** `name`*, `phone`*, `product` (`SUMP`|`MICROBES`; leave it out if not known), `sumpSizeLitres`, `city`, `email`, `notes`, `source` (`API` default, `WEBSITE`, `REFERRAL`, `OTHER`), `externalId` (your id; resending it counts as a duplicate).
- **Responses:**
  - `201 {"status":"created","leadId","assignedTo"}`: `assignedTo` is the telecaller the round-robin picked
  - `200 {"status":"duplicate","reason":"phone"|"externalId","leadId"}`: nothing is created.
  - `400`: validation errors, listed.
  - `401`: missing, wrong or revoked key.
  - `429`: rate limited, with a `Retry-After` header.
- **Rate limit:** `PUBLIC_API_RATE_LIMIT` per key per minute (default 60).
- **Owner:** new API leads go round-robin to the telecallers. They are recorded as created by the admin who made the key.

```bash
curl -X POST http://localhost:4000/api/v1/public/leads \
  -H "Content-Type: application/json" \
  -H "X-API-Key: precon_devsample_website_7f3c9a1e5b2d4f60" \
  -d '{"name":"Ravi Kumar","phone":"+91 98765 43210","product":"SUMP","sumpSizeLitres":10000,"city":"Coimbatore","externalId":"form-0042"}'
```

**Dev sample keys:** seeded only outside production, and only when no keys exist. These values are public, so never use them for real.

| Key | State |
|-----|-------|
| `precon_devsample_website_7f3c9a1e5b2d4f60` | active ("Website contact form (dev sample)") |
| `precon_devsample_revoked_2b8e6d4a9c1f3e70` | revoked, so it gets a 401 |

### 3. Meta (Facebook) Lead Ads webhook (receiving end)

- `GET /api/v1/webhooks/meta`: Meta's subscription check. It replies with `hub.challenge` as plain text when `hub.mode=subscribe` and `hub.verify_token` equals `META_VERIFY_TOKEN`. A wrong token gets 403, and 503 means the token isn't configured.
- `POST /api/v1/webhooks/meta`: "leadgen" notifications.
  1. The `X-Hub-Signature-256` header is checked against `META_APP_SECRET`.
  2. Meta sends only a lead id, so the answers are fetched from the Graph API with `META_PAGE_ACCESS_TOKEN`.
  3. The lead is created with source **Meta**. Duplicates are skipped by leadgen id or phone.
  4. Form fields used: `full_name`, `phone_number`, `email`, `city`, plus optional custom questions `product` and `sump_size`. A lead without them has product "not known yet", and it goes round-robin to a telecaller. Any other answers go into notes. The product defaults to Sump.
  5. Errors for a single lead are logged and reported in the response; they never crash the API.
- With the settings missing, both endpoints answer **503 "not configured"**, and the rest of the API keeps working. Admin → API keys shows which settings are present, never their values.
- **Dev test without Meta:** `npm run meta:test-webhook` (in `/api`) signs a fake notification with your local `META_APP_SECRET` and posts it. The answers are sent inline, which the API accepts **only when `NODE_ENV` isn't `production`**. Add a phone, e.g. `npm run meta:test-webhook -- 9876543210`, to see a duplicate.

**Environment variables (`api/.env`):**

| Variable | What it is |
|----------|------------|
| `META_VERIFY_TOKEN` | Any random string you make up. Enter the same one in the Meta app's webhook setup |
| `META_APP_SECRET` | Meta app → App settings → Basic → App secret. Verifies that requests really come from Meta |
| `META_PAGE_ACCESS_TOKEN` | A long-lived **Page** access token with `leads_retrieval`, used to fetch each lead's answers |
| `META_GRAPH_API_VERSION` | Graph API version, default `v23.0`. Check Meta's current version |
| `PUBLIC_API_RATE_LIMIT` | Public API requests per key per minute (default 60) |

**Manual setup on Meta's side (required to activate it):**
1. **Public HTTPS URL:** Meta must reach `https://<your-domain>/api/v1/webhooks/meta`. A LAN address (192.168.x.x) won't work. This needs hosting or a tunnel, which isn't set up yet.
2. **Meta app:** create one (type Business) at developers.facebook.com, connected to the company's Business Manager.
3. **Webhooks product:** add it to the app → choose **Page** → subscribe to the **`leadgen`** field. Enter the callback URL and your `META_VERIFY_TOKEN`; Meta calls the GET endpoint to verify.
4. **Permissions:** `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`. Using them with real customers needs **App Review** and **Business Verification**.
5. **Page access token:** get a long-lived one (ideally from a system user in Business Manager) and put it in `META_PAGE_ACCESS_TOKEN`. Copy the App secret into `META_APP_SECRET`.
6. **Subscribe the Page to the app:** `POST /{page-id}/subscribed_apps?subscribed_fields=leadgen` with the page token.
7. **Lead access:** in Business Manager → Integrations → Leads Access, give the app (or CRM) access to the page's leads.
8. **Test:** use Meta's Lead Ads Testing Tool (developers.facebook.com/tools/lead-ads-testing) and check that the lead appears with source Meta.

## Telecaller → sales workflow

- **Log call** (`followups.write`): outcome No answer, Busy, Call back later, Interested, Not interested or Wrong number, with an optional note and next callback. Logging a call completes the lead's open callback. A first call moves New → Contacted; **Not interested** and **Wrong number** close the lead as Lost (it leaves the worklist).
- **Callbacks** are ordinary follow-ups, so they show on Follow-ups and the Calendar too. "Set/Change callback" moves the open one instead of adding another.
- **Qualify** (`leads.qualify` on your own leads, or `leads.write`): product (required), sump size, city and notes; the lead is **handed to sales** (its stage stays as it is: the stage is only a label): the next salesperson in the sales round-robin (holders of `leads.receive_qualified` who are switched on), or one the telecaller picks. The telecaller's callbacks close, an optional "when should sales call" follow-up goes on the salesperson's list, and the notes record who qualified it. The lead leaves the telecaller's worklist; who received and qualified it is kept for the scorecards.
- **Reassign to a different salesperson (admin only, `leads.assign`):** on a handed-over lead, click **Reassign** next to "Salesperson" on the lead page, or **Reassign** in the Assigned column of the Leads list (`PUT /leads/:id/salesperson`). The new salesperson must be able to receive qualified leads and is notified ("Reassigned to you by …, was …"); the old one loses access. The change history records who reassigned it, from whom, to whom and when. Telecallers and salespeople can't reassign (403).
- **Files with a WhatsApp template:** in Admin → Message templates, attach up to 5 library files (brochure, PDF, image) to a template. Whenever anyone sends that template (web or app), the server adds each file's link to the message automatically, even if nothing else was picked; the picker shows "Sends with …". API: `fileIds` on `POST/PATCH /message-templates`; templates return `files`.
- **Shared notes:** every lead has a **Shared notes** thread (web lead page and the app). The telecaller who worked the lead, its salesperson and admins all see every note, each with its author and time, so they can coordinate. Anyone who can work the lead adds notes (`leads.write` or `leads.qualify`); authors edit their own (marked "edited"). Adding a note notifies the other people on the lead (bell, in-app only). Every add and edit is in the change history with the old and new text. The lead's original notes (from when it was added) show first. API: `GET/POST /leads/:id/notes`, `PATCH /leads/:id/notes/:noteId`.
- **Voice notes:** under the shared notes, **Record voice note** (web lead page and the app) records up to 2 minutes from the microphone, with a red Recording indicator, a timer and Stop (it stops itself at 2:00). You listen back, then **Save** or **Discard**; nothing is uploaded until Save. Same people as shared notes: the lead's salesperson, the telecaller who worked it and admins can play every note (play/pause, length, who recorded it and when); anyone else gets a 404. Recording needs `leads.write` or `leads.qualify`. Saving writes "Voice note added by <name> (m:ss)" to the change history and notifies the others on the lead. Audio only, no transcription; typed notes work as before. In the app the microphone is asked for with a short explanation first; if it's refused (or blocked for good), it offers **Type a note instead** and **Open settings**, and never crashes. Files are speech-quality AAC/M4A from the app (about 0.25 MB a minute) and M4A or WebM from browsers, checked by their bytes (3 MB cap), stored with unguessable names in the uploads volume (`/app/storage/voice-notes`), never public: playing one needs the login token. The nightly backup's `precon_files_<date>.tar.gz` holds the whole uploads volume, so voice notes are in it. API: `GET/POST /leads/:id/voice-notes`, `GET /leads/:id/voice-notes/:noteId/audio`.
- **Voice notes from the phone (fixed 2026-12-01):** the app uploads with React Native's XMLHttpRequest, not `fetch`. Since Expo SDK 52+ the global `fetch` is `expo/fetch`, whose multipart encoder rejects React Native's `{ uri, name, type }` file part ("Unsupported FormDataPart implementation") before anything is sent; the old app reported that as "Can't reach the server". A finished recording is copied to the app's documents folder at once and stays there until the server has it: a failed upload says why (no connection, timed out, too large, refused, logged out), **Save** becomes **Try again**, and an unsent note is offered again when the lead is reopened. Limits on the path: Traefik none, the web proxy 25 MB (`proxyClientMaxBodySize`), the API 3 MB; 2 minutes is about 0.5 MB.

## After-call update (app)

- Tap **Call** on a lead (lead page, worklist card or list row); when you come back to the app the **How did the call go?** sheet opens over whatever screen you're on (also after a relaunch, if Android closed the app during a long call; up to 6 hours). One sheet: call outcome, **lead status** and **construction stage** (all active ones, fetched live, current one preselected), next callback/follow-up, a quick note and a voice note. **Save** writes it all in one transaction (`POST /leads/:id/call-update`): the call, the status and construction changes and the callback, each in the lead history; the voice note uploads right after (if it can't, the call is still saved and the note waits on the phone). Changing the labels never reassigns the lead, and only the lead's owner or an admin can change them (a telecaller on a handed-over lead can still log the call). "Not interested" / "Wrong number" close it as Lost; a first call moves New on unless a status was picked. "Interested" goes on to Qualify & hand over, as before.
- **Skip for now** leaves the lead marked **Call not updated** on the worklist (telecaller) and My Leads (sales) until an outcome is saved for that call (marker shown for calls in the last 7 days); tapping the marker opens the same sheet.
- The phone's own record of the call (call sync) attaches to the saved outcome, whichever arrives first, so the call in the lead's history carries its real duration (`GET /leads/:id/calls` → `syncedCall: {direction, durationSeconds, startedAt}`).
- Lists, filters and counts reflect the saved status and construction stage at once (open lists reload when the sheet saves).
- **After handover both can work the lead:** the salesperson owns it (their dashboard, follow-ups, reminders); the telecaller still sees it in their Leads list and can open and edit it. Each sees the other's updates on the lead page. A telecaller's call on a handed lead doesn't close the salesperson's follow-ups.
- **Sales rotation:** Admin → Lead assignment has a second table, "Salespeople receiving qualified leads", with the same on/off switch and "next" marker as the telecallers.
- **Call history** of every lead (who, when, outcome, note) is on the lead page.
- **GPS check-in** ("I'm at site", `sitevisit.write`): the browser reads the location **once** when the button is pressed and stores latitude, longitude, accuracy and time on a site visit **for a lead**. You must pick the lead, and the list holds only the leads assigned to you (not lost). It's on the sales dashboard, the Site visits page, and the lead's own page. The visit shows on that lead ("Calls, messages & visits", plus a Site visits section with a map) for everyone connected to it, and in its change history. No tracking. Maps are OpenStreetMap with Leaflet (no Google, no API key). Browsers only share location on a secure page: it works on `http://localhost:3001` on the Mac and on HTTPS later, but **not on the LAN address** (`http://192.168.x.x`); there the button says so.
- **Sidebar:** telecallers and sales see Dashboard, Leads, Follow-ups, Calendar (sales also Won and Site visits) and their own leave/allowances. The Finance section needs `finance.dashboard`, so it is off their screens; stock and service need their own tags. Pages and APIs are unchanged.

## Handed over (telecaller view; Leads → Handed over, app More → Handed over)

- Every lead a telecaller qualified and handed to sales (`leads.qualified_by_id`, set by "Qualify & hand over"; the 20261201 migration backfills any gap from the `HANDED_OVER` history), even though the salesperson owns it now. Telecallers (`leads.qualify`) see only their own; an admin (`leads.read_all`) picks any telecaller, or all.
- Filters combine: salesperson (chips with counts, e.g. "Suresh 42 · Meena 58"), lead status, construction stage (each with counts under the other filters), handover date range and search.
- Each row: name/phone, salesperson, lead status, construction stage, latest remark (shared note or call note) with date and author, next follow-up (overdue in red), days since handover, and "Not touched" when nobody but the telecaller has worked it since (calls, notes, voice notes, follow-ups, status/detail changes; a reassignment doesn't count).
- A summary per salesperson on top: handed over, how many in each status, won, lost, not touched yet.
- Read-only: tapping a lead opens the normal lead page (notes, voice notes, calls, follow-ups). What a telecaller may change after handover is unchanged.

## Lead export (admin, tag `leads.export`)

- Leads → **Export**: everything matching the current filters (status, construction stage, dates, source, product, person, search) or only the ticked rows; the button says how many ("Export 137 leads"). Choose columns (default: name, phone, city, product, sump size, source, lead status, construction stage, telecaller, salesperson, handed-over date, created date, last call and outcome, next follow-up, latest remark, all remarks with date and author, calls, voice notes, won/lost date; extra: email, source detail, handed over by, lead notes, lead ID) and Excel (.xlsx) or CSV. Up to 10,000 rows per file.
- Phones stay text: text cells in Excel, `="+91…"` in CSV (no 9.19E+11, +91 kept). CSV cells that would run as a formula are prefixed with `'`.
- Every export is recorded in the admin's account history (Admin → Users → history, "Export"): who, when, filters, row count, format and columns.

## Date filters (Leads, Won and Follow-ups)

- **Leads** filters by the date each lead was added (`createdFrom` / `createdTo` on `GET /leads`; in the URL as `?period=`), **Won** by the date each lead was won (`wonFrom` / `wonTo`), **Follow-ups** by the date each follow-up is due. The phone app has the same filter on All my leads (Won and Lost by the day they closed, others by the day added), Follow-ups / Callbacks, and both My Leads tabs (when the lead arrived, or was handed to you).
- **Presets:** Today, This week (Monday to Sunday), This month, Last month, This year, and All time (the default). Or pick a custom **From / To** range, which overrides the presets. Either end can be left open.
- **Display:** the bar shows what's active ("Showing: Last month (1 Sept - 30 Sept 2026)") with a count of matching records ("4 won leads", "7 overdue follow-ups"). **Clear (all time)** resets it.
- **Narrowing only:** the filter narrows what you can already see, so a salesperson still sees only their own and admin sees all. It combines with the other filters (Follow-ups' Overdue / Upcoming / Completed tabs and "Only my leads"; the API's status, source, product, salesperson and search on leads). Won stays sorted newest win first, and follow-ups by due date.
- **Days** are calendar days in the business time zone, so 00:10 on 1 April belongs to April. Both ends are inclusive.
- **Export:** these two pages have no export. The Reports page has its own date range and CSV / Excel export.

## Dashboards by date range

- Every dashboard (admin, telecaller, sales; web and the phone's Home) has a **results** panel with **Today, This week, This month (default), Last month** or a custom range. The numbers recalculate for that range: leads in, calls logged (and leads called), qualified and conversion, won / lost and win rate, revenue (when operations are on), follow-ups done on time, talk-time from the phones' call logs, and site visits.
- **Who sees what:** admins (`leads.read_all`) see the team totals, a row per telecaller and salesperson, and new leads by source. Everyone else sees only their own numbers: a telecaller the leads they received, calls, qualified, and wins from leads they worked; a salesperson the leads handed to them, wins, revenue (`sales.read`), follow-ups, calls and site visits.
- API: `GET /dashboards/period?from=YYYY-MM-DD&to=YYYY-MM-DD` (business days, both inclusive; default this month so far; at most 400 days). Live "today" items (worklists, reminders, overdue) stay as they are.

## Lead change history (admin only)

- Every meaningful change on a lead is recorded with **who**, **what** (from → to where it applies) and **when**:
  - lead created (by hand, import, API, Meta);
  - assignment and round-robin; handover to a salesperson; salesperson reassigned (by whom, from, to);
  - status changes; field edits (name, phone, email, city, source, product, size); notes edits; shared notes added and edited (old and new text);
  - follow-ups created, moved, completed (with outcome) and reopened;
  - calls logged (with outcome and any status change); WhatsApp messages started; site visits (GPS, accuracy, note).
- Entries are written in the same database transaction as the change, so the history can't miss one or show one that didn't happen.
- **Admin sees it** as a timeline at the bottom of the lead page ("Change history · Admin only"), newest first, with a "Show all" button past 25 entries. This needs the `leads.audit` tag (admin preset).
- **Telecallers and salespeople don't see the timeline.** They see the lead's current state, its calls, WhatsApp messages, site visits and follow-ups (`GET /leads/:id/history` answers 403).

## Pipeline stages (Admin → Pipeline stages, tag `pipeline.manage`)

The pipeline is `New → [middle stages] → Won / Lost`. **New, Won and Lost are protected**: they can't be renamed, moved, switched off or deleted, because revenue, the Won list, won counts and closing a lead depend on them. The **middle** (seeded as Contacted, Qualified, Quoted) is admin-defined: add, rename, reorder (only within the middle), switch on/off, and delete.

- Each stage counts as a fixed phase (the lead's `status`) the rest of the app runs on. Middle stages before the **handover stage** count as CONTACTED (telecaller side), the handover stage as QUALIFIED, the ones after it as QUOTED (sales side). Reordering recomputes this, and the leads in a moved stage follow.
- **Handover point**: the stage flagged `isHandover` (seeded: Qualified) marks where the later, sales-type stages begin, for counting by phase in reports. "Qualify & hand over" no longer moves leads into it (handing over leaves the stage as it is). It can be renamed and moved but not switched off or deleted.
- A lead's first call moves it from New into the first active telecaller-side stage; closing call outcomes move it to Lost.
- **Two independent labels on every lead.** **Lead status** (the sales conversation: New, Interested, Price High, Details Shared, Quote Shared, Follow Up, RNR, Won, Lost; the `pipeline_stages` list, `stageId`) and **Construction stage** (where the customer's building is: Planning, Foundation, Plinth Beam, Basement, Roof, Finishing; the `construction_stages` list, `constructionStageId`; empty = **Not known**). A lead can be Quote Shared *and* at Foundation. Both are admin-managed on **Admin → Statuses & stages** (add, rename, reorder, switch off, delete when empty; New/Won/Lost stay protected on the status side; "Not known" is always first and can't be renamed). Both are fetched live, so the app shows changes without a new APK. Whoever has the lead (or an admin) sets either from the lead page (web buttons, app "Lead status" / "Construction" sheets) or the edit form; neither ever changes who has the lead, and every change is in the history ("Stage: Quote Shared → Follow Up", "Construction stage: Not known → Foundation"). New leads start New + Not known on every path. The Leads list shows both (columns on web, badges in the app) and filters by both, each picker with counts under the other filters (`GET /leads/stage-counts` → `{total, stages, constructionTotal, construction}`; `constructionStageId=none` = Not known). The dashboards (telecaller, sales, admin) and the app's home/pipeline screens show a compact "open leads by construction stage" breakdown beside the lead-status pipeline.
- **Data migration (`20261127123938_construction_stages`, runs once on deploy).** Pipeline stages whose names are construction values (Planning Stage … Finishing Stage, matched ignoring case and a trailing "Stage") move to the new list: leads on one of them take that construction stage and lead status **Follow Up** (the same Quoted phase, so reports don't move), with a "System update" line in their history; those values leave the status list. Every other lead keeps its status and gets Not known. The data step is one atomic block and safe to run twice. Tested on a copy of the live data (27 Nov: 153 leads, 3 moved, all history kept).
- **A stage is only a status label: where the conversation is.** It never changes who owns the lead. Whoever has the lead (telecaller or salesperson) can set it to **any** active stage from one flat list (web lead page "Stage", app "Move stage"); admins can set any lead's stage. Someone who can see a lead but doesn't have it (a telecaller after handing it over) can't change its stage (403). Every change is in the history (`Stage: old → new`).
- **Ownership is separate and explicit.** A lead moves from a telecaller to sales only by **Qualify & hand over** (web lead page, telecaller dashboard, app lead screen), and between salespeople only by an admin's **Reassign**. Hand-over works on any open lead the telecaller has, in any stage (a lead she marked Quote Shared is still hers until she hands it over), and leaves the stage as it is. It can't be used on a Won/Lost lead or one already with a salesperson.
- **Worklists go by assignment.** The telecaller worklist, the sales board and the admin team table are "assigned to me and open (not Won/Lost)", whatever the stage. The sales board's stage columns show your open leads per stage (Qualified/Quoted-phase stages always; earlier stages when they hold one of your leads).
- **New leads always start in New** (web, app, quick add, import, public API, Meta). `POST /leads` doesn't accept a stage (400); set it afterwards.
- **Stage phases are for reports only.** Each stage still counts as a phase (before/at/after the handover point) for the pipeline breakdown and funnels; that never decides who has a lead.
- **Leads list stage filter with counts**: the stage picker on the Leads page (web dropdown, app chips) shows how many leads each stage holds under the other filters (search, dates, source, product, person): `GET /leads/stage-counts`.
- **Deleting**: only a stage with zero leads can be deleted. One with leads returns 409 and the page offers **switch off** instead: it disappears from stage pickers for new moves, while its leads and their history stay. Funnels and reports still list a switched-off stage while it holds leads, marked "(off)".
- Lead pages (Move in pipeline), the lead form, the Leads filter, dashboards (CEO funnel, sales board, pipeline strip) and the Pipeline report all read this list, in admin order.
- History records stage changes by name (`Stage: Qualified → Site visit done`).
- The stage setup lives in `pipeline_stages` and survives `db:reset-demo`. A DB trigger keeps `leads.stage_id` consistent with `status` for any writer that only sets status (seed, imports, older API clients sending `{status}`).

## WhatsApp quick-contact

- A green **WhatsApp** button sits next to the phone on the telecaller workbench and on every lead page. It opens a picker of the admin's **message templates** (plus "open chat without a message").
- Picking one fills the template from the lead on the server, records it under the lead's **Calls & messages**, and opens `https://wa.me/<number>?text=<message>`. WhatsApp opens with the message typed in; the sender still taps Send, so the log means "started", not "delivered".
- **Numbers:** Indian numbers get country code 91 when missing (`98765 43210`, `098765 43210`, `+91 98765 43210` all become `919876543210`); other international numbers are kept; landlines and short numbers are refused with a message.
- **Templates:** Admin → Message templates (`templates.manage`, admin only; telecallers and sales can use templates but not create, edit or delete them):
  - **Create / edit** (including the 3 starters: Intro, Follow-up, Quotation): a name, the message, and an order number. Buttons insert a placeholder at the cursor; the live preview fills them with a sample lead before you save. A name (2+ characters) and a message (5+ characters) are required, checked on the page and again by the API; names must be unique.
  - **Switch off / on**: hides a template from the WhatsApp picker without deleting it.
  - **Delete** asks to confirm; past messages keep the template's name. Deleting or switching off the last template people can pick gives an extra warning, and the page shows a banner if none is switched on.
  - **The picker** shows only switched-on templates, by order number then name.
- **Placeholders:** `{name}`, `{first_name}`, `{city}`, `{product}` (e.g. "Sump · 10,000 L"), `{my_name}` (the sender), `{company}` (`COMPANY_NAME` in `api/.env`, default "Precon"). Any case and spacing work (`{ Name }`); a misspelt placeholder is left visible so it gets noticed.

## Click-to-call and WhatsApp from the lists

Call and WhatsApp buttons sit on the telecaller workbench, the Leads and Won lists, Follow-ups, the sales board and the lead page. Phones get full-width 48px buttons on the workbench and lead cards instead of a table; pickers open as bottom sheets.

- **Call** is a `tel:` link with the number in international form (`+91` added to Indian numbers), so a phone opens its dialer. It also records a **Call started** entry (who, when) on the lead, shown under "Calls, messages & visits" and in admin's change history.
- A call attempt is not a logged call: no outcome, no stage move, callbacks stay open, and it isn't in the call counts. A sheet opens with the number (with Copy, for computers that can't dial) and the usual "How did the call go?" form, ready when the user returns from the dialer.
- **WhatsApp** is the same template picker, file links and logging everywhere.

## File library: brochures & images as WhatsApp links (Admin → Files, tag `files.manage`)

WhatsApp's free `wa.me` links can only carry text, so files go out as **links inside the message**.

- **Admin** uploads, renames, re-categorises and deletes files. Allowed: **PDF, JPG, PNG**, up to **10 MB** each; no videos for now. The type is checked from the file's contents, not its name, so a renamed HTML or script file is refused. Categories: Brochure, Price list, Product image, Spec sheet, Warranty, Other.
- **Staff** (anyone with `leads.read`) see the library inside the WhatsApp picker: tick up to 5 files, then pick a template (or "Send just the file links"). Each file is added as a `Title: <link>` line under the message.
- **Public links** look like `/api/v1/f/<32-char random token>/<readable-name>.pdf`. They open without logging in, so a customer can tap them in WhatsApp. The token is the secret; renaming a file keeps its link. Deleting a file kills the link (including in messages already sent), but lead history keeps its name.
- **Logged on the lead**: the WhatsApp entry in "Calls, messages & visits" (and admin's change history) shows "Shared:" with each file sent.
- **Storage**: files are saved on the API server in `FILE_STORAGE_DIR` (default `api/storage/library`, git-ignored). Back it up with the database. Demo resets keep the library; `db:seed` adds a sample brochure PDF and product photo if they're missing.
- **Link address**: set `PUBLIC_FILE_BASE_URL` in `api/.env` to the public site customers can reach (e.g. `https://crm.example.com`; the web app forwards `/api/v1`). If it's unset, links use the address the staff member is on. That's fine for testing (`http://192.168.31.50:3001/...` opens on phones on the same Wi-Fi), but a customer elsewhere can't open a `localhost` or LAN link.

## Reports & export

- **Reports page** (`/reports`): leads by source, leads & conversion per telecaller, pipeline status breakdown, revenue by salesperson, follow-up compliance. Date presets (this month, last month, last 7 / 90 days, this financial year) or any from/to range up to 3 years, in the business time zone.
- **Export:** every report downloads as **CSV** (UTF-8 with BOM so Excel shows ₹ correctly; percentages as numbers, e.g. `45.5`) or **Excel .xlsx** (title, period, bold header and total, rupee and percent formats). Exports contain exactly what the user can see on screen.
- **Who sees what** (tags, not roles):
  - `reports.view_all` (admin): everyone's numbers.
  - `reports.view` (sales and telecaller presets): only rows about you: your leads (assigned, received or qualified by you), your own telecaller row, your own follow-ups, your own revenue.
  - **Revenue** also needs `sales.read` (your own) or `sales.read_all` / `finance.dashboard` (everyone's). Telecallers don't have it, so they don't get the revenue report. A **manager** given `reports.view_all` without finance tags gets every report except revenue.
- **Definitions:** qualified = has been qualified (or is past Qualified); win rate = won ÷ leads; telecaller conversion = share of the leads they received in the period that have been qualified; follow-up compliance = done ÷ due (follow-ups that came due in the period, up to now); "on time" = done within 24 hours of being due.

## In-app notifications & reminders

- **Bell** (top right; in the top bar on phones), checked every minute and when opened:
  - **Reminders:** each callback / follow-up on your leads that is due today or overdue (overdue in red). A reminder disappears by itself once the follow-up is done (e.g. you log the call) or the lead moves to someone else.
  - **Updates:** a lead was assigned to you (round-robin, import, API, Meta or by hand) or a telecaller handed you a qualified lead. You are never notified about your own actions.
  - Click an item to open the lead (and mark it read), or **Mark all as read**.
- **My reminders today** card on the telecaller, sales and master dashboards: overdue and due-later-today follow-ups (tap to open), plus how many leads were assigned or handed to you today.
- **How it works:** updates are written in the same transaction as the assignment or handover. Reminders are created when you check, at most one per follow-up, so no background job or scheduler is needed.
- **WhatsApp / email delivery of notifications is a later, deployment-time add-on.** It needs a hosted server with a scheduler and a provider account (e.g. WhatsApp Business API, an email service). Nothing is sent outside the app today.

## Ask Precon (voice assistant, English and தமிழ்)

- **Where:** the mic button at the top of every web page and on the app's Home header (also app More → Ask Precon). All roles.
- **How it works:** speech is heard by the phone's or browser's own speech recognition (en-IN / ta-IN) and the answer is spoken by its own text-to-speech. No external AI service and no model on the server. The server (api/src/assistant) first normalises the words with fixed lists (`assistant-lexicon.ts`): spoken Tamil (இன்னைக்கு, எவ்ளோ, இந்த மாசம்), English written in Tamil script and speech-recognition slips (லீட்/லீடு/லீடர் = lead, கால், ஃபாலோ அப், விசிட், கோட்), Tanglish ("innaiku evlo lead vandhuchu"), fillers and politeness words dropped, word order ignored. Then it picks out the parts: what is asked, count or list, the India-time period, the person (fuzzy and cross-script: பிரசாந்த் = Prasath) and lead filters matched against the **live** status, construction-stage and city names (so statuses an admin adds later work too), source, product and sump size. Each possible meaning is scored; a clear one runs one of a fixed set of read-only, parameterised queries. Question text is never turned into SQL; nothing is created, edited or deleted. "Hey Precon" / "ஹே ப்ரீகான்" at the start is ignored. Nothing listens in the background. Typing always works.
- **Questions it answers:** leads for any mix of status, construction stage, source, product, sump size, city, person and period (one general query); leads created (count, by source, by telecaller); leads by status and by construction stage; follow-ups due today and overdue; calls, connected calls and talk-time; leads handed to sales and a per-salesperson summary; site visits; won leads (and revenue while operations is on); leads not called yet; calls not updated; who is top (calls, won; admin); one lead by name or phone.
- **Who sees what:** telecallers and sales get only their own numbers and leads; admins (`leads.read_all`) get everyone's and can name a person. A non-admin asking about someone else gets a polite "only your own" reply.
- **Answers:** short sentences in the question's language, Indian number format (1,23,456; lakh/crore). Lists speak the count and the first three, and show the full list; tap a row to open the lead.
- **Not sure / unknown:** when two or three meanings are close it replies "Did you mean:" with them as tappable questions (in the asker's language); two people with the same name get a "Which one?" list. Only when nothing is close: "I can't answer that yet" with 5 example questions for the asker's role. Hello / வணக்கம் / thanks get a reply; "what can I ask" / "என்ன கேட்கலாம்" lists examples. These replies have `answered: false`, so apps already installed show the rows as questions to tap (no app rebuild needed).
- **Review and teaching:** refused and "Did you mean" questions are logged (text, language, role, how they were read). Admin → Assistant questions (tag `assistant.review`) shows what Precon understood then and now, and lets the admin pick or type the correct meaning; from then on the same words in any order are read that way. Answered questions are not stored.
- **Tests:** `api/src/assistant/assistant-phrasings.spec.ts` holds the questions logged on live plus 125+ phrasings in English, formal Tamil, spoken Tamil and Tanglish; add new real phrasings there.

## Calls page, missed calls and the live board

- **Calls** (`/calls`, everyone with `leads.read`): real calls synced from staff phones (call tracking), by India day. Presets Today, Yesterday, Last 7 days, Last 15 days, This month, or any range (up to 93 days). Telecallers and sales see only their own calls; admins (`leads.read_all` or `reports.view_all`) see everyone and filter by role and person. Four tabs:
  - **Overview:** total calls, answered (count and %), outbound, inbound, missed, talk-time, average per answered call, and calls per day (answered / not answered / missed).
  - **Call history:** every call (time, lead, person, direction, result, duration, logged outcome) with direction, result and search (lead name or phone); click a lead to open it. 50 a page.
  - **Agents:** one row per telecaller and salesperson: calls, answered %, inbound, outbound, missed, talk-time, average per answered call, first and last call, last synced.
  - **Analysis:** calls and answered % by hour of day (busiest hour; best hour to reach leads, from hours with 5+ calls), and leads called more than 3 times in the period that never answered.
  - **Definitions:** outbound = calls made; inbound = calls from leads, missed and rejected included; answered = a call that lasted more than 0 seconds (either direction); missed = missed or rejected calls from leads. Answered % is of all calls.
  - **Export** (`reports.export`, admin): Excel (every call, agents, calls per day, by hour, no-answer leads) or one table as CSV. Logged as `CALLS_EXPORTED`.
- **Missed calls from leads:** when a synced call is a missed or rejected call from a lead, the lead's owner gets a **callback follow-up due now** ("Missed call from the lead at 12 Dec, 3:40 pm. Call back."), an in-app notification, and a red **Missed calls** card on their home screen (web and app) until it's done. One callback per missed call (re-syncing never adds another); none when the lead is closed or unassigned, the call is more than 3 days old, the lead already has an open missed-call callback, or the owner has already called the lead since. The callback closes by itself when the owner's next call to the lead syncs (Connected if answered, else No answer), or when they log an outcome on the lead.
- **Live board** (`/live`, tag `live.view`, admin preset; also a **Live now** card on the admin dashboard): each telecaller's and salesperson's phone right now: **On a call** (with the lead when the number is one of the user's leads, and a running timer), **Ringing**, **Idle** (time since the last call ended), **Not reporting** (no word from the phone for 5 minutes: phone off, no internet, or battery saving stopped the app), or **Off** (logged out, or not set up on the phone). Updates every 5 seconds without reloading.
  - **How the phone reports:** after login, the app (telecaller and sales) gets a device token (`POST /live/start`) and starts a foreground service with a permanent "Live status is on" notification. It listens for the phone's call state (needs the Phone permission; the lead on incoming calls also needs Call logs) and sends only `{state, since, leadId?}` to `POST /live/report`, on each change and every 60 seconds. Numbers that aren't the user's leads never leave the phone. Nothing is recorded. The token can only report status; logout (`DELETE /live/start`) turns it off on the server and stops the service. Outgoing calls count as "On a call" from when the number is dialled (Android doesn't say when the other side answers).

## API endpoints (prefix `/api/v1`)

| Method | Path                     | Access                 | Purpose |
|--------|--------------------------|------------------------|---------|
| GET    | `/health`                | public                 | API + DB up check |
| GET    | `/config`                | public                 | `{operationsEnabled}`: whether the operations modules are switched on (`OPERATIONS_ENABLED`) |
| POST   | `/auth/login`            | public                 | `{email, password}` → `{accessToken, expiresAt, user}`. Wrong passwords are limited: 5 per account per address in 15 min, 30 per address in 15 min, 50 per account per hour; past that, 429 with how long to wait. Failed sign-ins are logged with the address |
| POST   | `/auth/logout`           | logged in              | Revokes the current token (204) |
| GET    | `/auth/me`               | logged in              | Current user, role, effective tags, modules |
| GET    | `/users`                 | `users.read`           | List users, with role and `customTagCount` |
| POST   | `/users`                 | `users.manage`         | Create: `{fullName, email, roleKey, password, phone?}`. Tags come from the role preset |
| PATCH  | `/users/:id`             | `users.manage`         | `{fullName?, phone?, roleKey?, isActive?, password?}`. Changing `roleKey` resets tags to that preset. You can't change your own role or deactivate yourself. `isActive: false` is refused while they hold open leads (use deactivate). The last active admin can't be demoted or switched off ("At least one admin is required") |
| GET    | `/users/history`         | `users.read`           | Recent account changes across everyone (created, role changed, deactivated, reactivated, leads handed over, deleted), with who did it and when |
| GET    | `/users/:id/history`     | `users.read`           | One user's account history, newest first |
| GET    | `/users/:id/removal`     | `users.manage`         | For the Remove dialog: `openLeads` (+ by status), attached `data` lines, `assignees` who can take the leads, `canDeactivate`, `canDelete`, `lastAdmin`, `isSelf` |
| POST   | `/users/:id/deactivate`  | `users.manage`         | `{reassignToId?}` or `{shareOut: true}`, one of them required when they hold open leads (NEW/CONTACTED/QUALIFIED/QUOTED). `reassignToId` gives them all to that active `leads.read` user; `shareOut` takes turns in the round-robin (not-yet-handed-over leads to the telecaller rotation, handed-over ones to the sales rotation, switched-on people only; 400 if a needed rotation is empty). Either way they move first, each with an ASSIGNED history entry and a notification. They then can't sign in (open sessions stop on the next request) or get round-robin leads; all their history stays. Not yourself, not the last active admin |
| POST   | `/users/:id/reactivate`  | `users.manage`         | Undo a deactivation |
| DELETE | `/users/:id`             | `users.manage`         | Permanent delete, only for an account with no data at all (no leads, calls, visits, follow-ups, history, orders...). 409 otherwise: deactivate instead. Not yourself, not the last active admin |
| GET    | `/users/:id/permissions` | `permissions.read`     | Role tags, overrides, effective tags |
| PUT    | `/users/:id/permissions` | `permissions.assign`   | Replace overrides: `{grant: [...], revoke: [...]}`. You can't change your own. Revoking `users.manage` / `permissions.assign` from the last active admin is refused. |
| GET    | `/users/import-access`   | `permissions.read`     | Who can import leads (`leads.import`): active non-admin users with `canImport` and `fromRole` (role preset vs granted to them) |
| PUT    | `/users/:id/import-access` | `permissions.assign` | `{enabled}`: grant or revoke `leads.import` for that one user, keeping their other overrides. Admins always have it (400) |
| GET    | `/roles`                 | `permissions.read`     | Roles with default tags and user counts |
| GET    | `/permissions`           | `permissions.read`     | Full tag catalog |
| GET    | `/leads`                 | `leads.read`           | List leads in your scope. Filters: `status`, `source`, `productInterest`, `assignedToId`, `search` (name/phone/city), `wonFrom` / `wonTo` (YYYY-MM-DD, won-on date, inclusive), `page`, `pageSize`. `status=WON` = closed/won view, newest win first |
| GET    | `/leads/summary`         | `leads.read`           | Dashboard counts: leads by status, open leads, overdue and upcoming follow-ups |
| GET    | `/leads/stage-counts`    | `leads.read`           | Leads per lead status and per construction stage under the list's filters (each without its own filter): `{total, stages: [{stageId, count}], constructionTotal, construction: [{constructionStageId (null = Not known), count}]}` |
| GET    | `/handovers`             | `leads.qualify` or `leads.read_all` | Leads a telecaller handed to sales (own only, unless `leads.read_all` with `?telecallerId=`). Filters `salespersonId` (or `none`), `stageId`, `constructionStageId` (or `none`), `from`/`to` (handover day), `search`, `page`, `pageSize`. Returns `{telecaller, total, items, salespeople: [{id, fullName, total, open, won, lost, untouched, byStage}], stages, construction}` |
| GET    | `/handovers/telecallers` | `leads.read_all`       | Everyone who has handed leads over, with how many |
| GET    | `/lead-exports/columns`  | `leads.export`         | The export's columns (`{key, label, default}`) and `maxRows` |
| POST   | `/lead-exports`          | `leads.export`         | Download `.xlsx` or `.csv`: body `{format, columns?, ids?}` plus the `GET /leads` filters (ids win). Logged as `LEADS_EXPORTED` in the account history |
| GET    | `/construction-stages`   | `leads.read`           | `{notKnown: {name, leads}, stages: [{id, key, name, position, isActive, leads}]}` in order |
| POST / PATCH / PUT order / DELETE | `/construction-stages…` | `pipeline.manage` | Add (`{name, afterId?}`), rename / switch on-off (`{name?, isActive?}`), reorder (`{ids}`), delete an empty one (409 if leads have it) |
| GET    | `/leads/assignees`       | `leads.assign`         | Active users who hold `leads.read` (assign dropdown) |
| GET    | `/leads/:id`             | `leads.read`           | One lead with all its follow-ups |
| POST   | `/leads`                 | `leads.write`          | Create: `{phone, name?, source? (default MANUAL), productInterest? (SUMP|MICROBES, null = not known yet), sumpSizeLitres?, email?, city?, status?, notes?, assignedToId?}`. **Phone is the only required field**; an Indian mobile is stored as `+91XXXXXXXXXX` however typed. 409 `{message, existingLeadId}` if the number (last 10 digits) is already an open lead. `assignedToId` for someone else needs `leads.assign` |
| PATCH  | `/leads/:id`             | `leads.write` or `leads.qualify` | Edit any field or move it in the pipeline with `{stageId}` (an active stage; `{status}` still works and picks that phase's stage). Changing `assignedToId` needs `leads.assign`. The stage never changes the owner; only the lead's owner (or an admin) can change it. With only `leads.qualify`: your own leads only, and changing `phone` or `source` gets 403 |
| POST   | `/leads/quick-add`       | `leads.quick_add`      | `{phone, name?, note?}`. Phone normalised to +91. Created: `{status:"created", lead, assignedTo, previous, addedToday}` (round-robin, source WhatsApp). Already an open lead: `{status:"duplicate", existing, addedToday}`, nothing created. 400 if it isn't a mobile number |
| GET    | `/leads/quick-add/today` | `leads.quick_add`      | `{addedByYou, addedByEveryone, nextUp, telecallers:[{fullName, inRotation, leadsToday}]}` |
| GET    | `/leads/import/telecallers` | `leads.import`       | The checklist for an upload: telecallers who can receive leads, `inRoundRobin` = their global switch (ticked by default) |
| GET    | `/leads/import/template` | `leads.import`         | `format=xlsx` (default) or `csv`: import template download |
| POST   | `/leads/import`          | `leads.import`         | Multipart `file` (.csv/.xlsx; only a phone column is required), optional `defaultSource`, optional `telecallerIds` (comma-separated: blank rows go round-robin among only these, for this upload; empty → 400 "Select at least one telecaller to receive these leads."; left out → the global round-robin) → `{totalRows, created, createdRows[{…, assignedTo}], duplicates[], failed[{row, errors}], ignoredColumns, assignments[{fullName, count}], autoAssigned, unassigned}`. 400 and nothing imported for a bad file |
| POST   | `/leads/:id/calls`       | `followups.write`      | Log a call: `{outcome, note?, nextCallbackAt?, calledAt?, incoming?}` (`calledAt`: when it happened, up to 7 days back, for an incoming call found in the call log). Completes the open callback; New → Contacted; NOT_INTERESTED / WRONG_NUMBER → Lost |
| GET    | `/leads/:id/calls`       | `leads.read`           | The lead's call history, newest first |
| GET    | `/leads/:id/history`     | `leads.audit`          | Full change history (admin): `[{type, message, changes[{field, label, from, to}], createdAt, user}]`, newest first |
| GET    | `/leads/:id/voice-notes` | `leads.read`           | The lead's voice notes, oldest first: `[{id, mimeType, sizeBytes, durationMs, createdAt, author}]` (404 if you can't see the lead) |
| POST   | `/leads/:id/voice-notes` | `leads.write` or `leads.qualify` | Multipart `audio` (M4A/AAC, WebM/Opus or Ogg, ≤ 3 MB) + `durationMs` (≤ 2 min) → the note; history "Voice note added by <name>" |
| GET    | `/leads/:id/voice-notes/:noteId/audio` | `leads.read` | The recording (login token required, range requests supported) |
| GET    | `/leads/:id/visits`      | `leads.read`           | Site visits (GPS check-ins) recorded on the lead |
| PUT    | `/leads/:id/salesperson` | `leads.qualify` (the lead's telecaller) or `leads.assign` | `{salesUserId}`: change the salesperson on a handed-over lead |
| GET    | `/check-ins/leads`       | `sitevisit.write`      | Leads you can record a visit for (assigned to you, not lost) |
| PUT    | `/leads/:id/next-callback` | `followups.write`    | `{scheduledAt, note?}`: move the open callback, or add one (must be in the future) |
| POST   | `/leads/:id/qualify`     | `leads.qualify` or `leads.write` | `{productInterest, sumpSizeLitres?, city?, notes?, salesUserId?, salesFollowUpAt?}` → `{status, stage, handedTo, roundRobin}`. Any open lead you have that isn't already with a salesperson; the stage doesn't change |
| GET    | `/sales-team`            | `leads.qualify` or `leads.write` | Salespeople who can receive qualified leads, and who is next |
| POST   | `/check-ins`             | `sitevisit.write`      | `{latitude, longitude, accuracyMeters?, leadId, note?}`: one GPS reading stored as a visit to `leadId`, which must be one of your assigned leads (404 otherwise) |
| GET    | `/check-ins/mine`        | `sitevisit.read`       | Your recent check-ins with location |
| GET    | `/dashboards/telecaller` | `leads.read`           | Workbench: counts and your worklist in call order |
| GET    | `/dashboards/sales`      | `leads.read`           | Your pipeline, follow-ups due, revenue this month (with `sales.read`), check-ins |
| GET    | `/dashboards/master`     | `leads.read_all` + `leads.assign` | Scorecards, accountability flags, today's split, site-visit map |
| GET    | `/files`                 | `leads.read`           | The file library, each with its public `url`, `kind` (pdf/image) and category |
| GET    | `/files/categories`      | `leads.read`           | File categories |
| POST   | `/files`                 | `files.manage`         | multipart: `file` (PDF/JPG/PNG, max 10 MB; 400 wrong type, 413 too big), `title`, `category?` |
| PATCH  | `/files/:id`             | `files.manage`         | `{title?, category?}`; the link stays the same |
| DELETE | `/files/:id`             | `files.manage`         | Deletes the file and its link (history keeps the name) |
| GET    | `/f/:token[/:name]`      | public                 | The file itself, inline (what customers open from WhatsApp) |
| GET    | `/pipeline-stages`       | `leads.read`           | All stages in order with lead counts (`kind` ENTRY/MIDDLE/WON/LOST, `phase`, `isHandover`, `isActive`) |
| POST   | `/pipeline-stages`       | `pipeline.manage`      | `{name, afterStageId?}`: add a middle stage (409 duplicate name, 400 after Won/Lost) |
| PATCH  | `/pipeline-stages/:id`   | `pipeline.manage`      | `{name?, isActive?}` (400 for protected stages, or switching off the handover stage) |
| PUT    | `/pipeline-stages/order` | `pipeline.manage`      | `{ids}`: every middle stage exactly once; phases and leads follow |
| DELETE | `/pipeline-stages/:id`   | `pipeline.manage`      | 204 if empty; 409 "switch it off instead" if it has leads |
| GET    | `/message-templates`     | `leads.read`           | Active WhatsApp templates (`?all=true` with `templates.manage` includes switched-off ones) |
| GET    | `/message-templates/placeholders` | `leads.read`  | Placeholders and what they fill in |
| POST   | `/message-templates`     | `templates.manage`     | `{name, body, sortOrder?, isActive?}` (409 if the name exists) |
| PATCH  | `/message-templates/:id` | `templates.manage`     | Edit, reorder, switch off |
| DELETE | `/message-templates/:id` | `templates.manage`     | Delete (past messages keep its name) |
| POST   | `/leads/:id/call-update` | `followups.write`      | After-call update in one transaction: `{outcome, note?, nextCallbackAt?, stageId?, constructionStageId? (null = Not known), placedAt?}`. Labels: owner or admin only (403). Returns `{callLogId, status, stage, constructionStage, callMatched}` |
| POST   | `/leads/:id/call-attempts` | `leads.read`         | Records that Call was tapped (who, when); leads you can see only (404 otherwise) |
| GET    | `/leads/:id/call-attempts` | `leads.read`         | Times Call was tapped, newest first |
| GET    | `/device-calls/lead-numbers` | `leads.read`       | `{leads:[{id, phone}]}`: the only numbers the mobile app looks for in the phone's call log; leads you can see. Also the sync heartbeat: each call stamps your "Last synced" (the app only asks while call tracking is on) |
| POST   | `/device-calls/sync`     | `leads.read`           | `{calls:[{deviceCallId, phone, direction, startedAt, durationSeconds, leadId?}]}` (up to 200) → `{received, stored, duplicates, rejected, matchedToLeads, toLog}`. `toLog`: answered incoming calls on your open leads from the last 2 days with no outcome logged since, one per lead (the app asks "How did the call go?" for each). Always stored as your own calls; re-sending a call stores it once; `leadId` counts only if you can see that lead and the number is on it |
| GET    | `/calls/overview`        | `leads.read`           | `from`, `to` (India days, default this month, up to 93), `role` (all\|telecaller\|sales), `personIds` (admins only; others always get their own) → `{from, to, today, seesAll, options, totals, days}`. Totals: `calls, answered, inbound, outbound, missed, talkSeconds, answeredPct, avgTalkSeconds` |
| GET    | `/calls/history`         | `leads.read`           | Same filters plus `direction` (inbound\|outbound), `result` (answered\|not_answered\|missed\|rejected), `search` (lead name or phone digits), `page`, `pageSize` (≤200) → `{total, items:[{id, startedAt, direction, result, durationSeconds, lead, person, outcome}]}` |
| GET    | `/calls/agents`          | `leads.read`           | Same filters → one row per person with the totals above, `firstCallAt`, `lastCallAt`, `lastSyncAt` |
| GET    | `/calls/analysis`        | `leads.read`           | Same filters → `{hours (24 rows), highlights: {busiest, bestToReach}, unreached: [{lead, stage, owner, calls, lastAt}]}` (more than 3 calls made, none answered) |
| POST   | `/calls/export`          | `reports.export`       | `{format: xlsx\|csv, table?: calls\|agents\|days\|hours\|unreached, from?, to?, role?, personIds?}`. Logged as `CALLS_EXPORTED` |
| GET    | `/calls/missed`          | `leads.read`           | Your open missed-call callbacks: `{count, items:[{followUpId, lead, missedAt, rejected, note}]}` |
| POST   | `/live/start`            | `leads.read`           | `{device?}` → `{token, reportPath: "/live/report", everySeconds: 60}`. Turns live status on for you and issues a new device token (the old one stops working) |
| DELETE | `/live/start`            | `leads.read`           | Turns it off (logout): forgets the token |
| POST   | `/live/report`           | public, `X-Live-Token` header | `{state: IDLE\|RINGING\|ON_CALL, since, leadId?}`. 401 for a missing, unknown or switched-off token. `leadId` is kept only if the user can see that lead; there is no phone-number field |
| GET    | `/live/me`               | `leads.read`           | Your own status as the board shows it |
| GET    | `/live`                  | `live.view`            | The board: `{serverTime, offlineAfterSeconds, counts, people:[{id, fullName, role, status (on_call\|ringing\|idle\|offline\|off), statusText, since, lead, lastReportAt, lastCallEndedAt, device}]}` |
| GET    | `/talk-time`             | `leads.read_all` or `reports.view_all` | Talk-time by India day: `from`, `to` (default this month, stops at today, up to 93 days), `role` (all\|telecaller\|sales), `personIds`. Per person per day: talk-time, calls, connected, average per connected call, first/last call; daily and per-person totals; `lastSyncAt` and `flag` (`tracking_off`: outcomes saved from the app today but the phone hasn't synced; `never`; `not_today`); `pendingByDay` |
| GET    | `/talk-time/calls`       | `leads.read_all` or `reports.view_all` | `userId`, `date`: that person's synced calls that day (lead, time, direction, duration, outcome) |
| POST   | `/talk-time/export`      | `reports.export`       | `{format, table?: days\|people\|calls, from?, to?, role?, personIds?}`. Excel holds all three as sheets. Logged as `TALK_TIME_EXPORTED` |
| POST   | `/assistant/ask`         | `leads.read`           | `{text (max 500), lang: en\|ta}` → `{text, speech, items?: [{title, detail?, leadId?}], lang, intent, answered, kind (answer\|choices\|unknown\|greeting\|help\|thanks\|bye\|refusal\|which_person), understood, question, period}`. Read-only; scoped like the lead lists. When `answered` is false the items are questions to tap. Refused and "Did you mean" questions are logged |
| GET    | `/assistant/examples`    | `leads.read`           | `?lang=en\|ta` → example questions for your role |
| GET    | `/assistant/unanswered`  | `assistant.review`     | `?limit` → `{total, recent: [{id, text, language, roleKey, outcome, understood, meaning, meaningSetAt, meaningSetBy, createdAt, user, now: {decision, understood, choices, tokens}}], repeated: [{text, times, lastAt}]}` |
| PATCH  | `/assistant/unanswered/:id/meaning` | `assistant.review` | `{meaning: string\|null}`: teach what the question meant (a question Precon understands; 400 if it doesn't). Same words in any order are then read that way. `null` clears |
| GET    | `/leads/:id/device-calls` | `leads.read`          | Real calls on a lead with durations, newest first (also shown in the web lead page's "Calls, messages & visits"); leads you can see only (404 otherwise) |
| POST   | `/leads/:id/whatsapp`    | `leads.read`           | `{templateId?, message?, fileIds?}` → `{url, message, phone, files}`; each file adds a `Title: <link>` line; logs the message (and shared files) on the lead. 400 if the number can't be used |
| GET    | `/leads/:id/messages`    | `leads.read`           | WhatsApp messages started on the lead |
| GET    | `/reports`               | `reports.view` or `reports.view_all` | Reports you can open, and your scope (`all` / `own`) |
| GET    | `/reports/:key`          | `reports.view` or `reports.view_all` | `from`, `to` (YYYY-MM-DD), optional `format=csv\|xlsx`. Keys: `leads-by-source`, `telecallers`, `pipeline`, `revenue`, `follow-ups` |
| GET    | `/notifications`         | logged in              | `{unread, reminders[], updates[]}` |
| GET    | `/notifications/summary` | logged in              | `{overdue[], dueToday[], assignedToday, handedToday}` |
| POST   | `/notifications/:id/read` | logged in             | Mark one of yours read (404 for anyone else's) |
| POST   | `/notifications/read-all` | logged in             | Mark all yours read |
| GET    | `/lead-assignment`       | `leads.assign`         | `date=YYYY-MM-DD` (default today): `{total, autoAssigned, unassigned, spread, nextUp, members[{fullName, autoAssignEnabled, leads, autoAssignedLeads, lastAutoAssignedAt}], others[]}` |
| PATCH  | `/lead-assignment/members/:userId` | `leads.assign` | `{enabled}`: switch a telecaller or salesperson in or out of their round-robin (they must hold `leads.auto_assign` or `leads.receive_qualified`) |
| GET    | `/api-keys`              | `apikeys.manage`       | Keys with prefix, status, last used (never the key or hash) |
| POST   | `/api-keys`              | `apikeys.manage`       | `{name}` → key details plus `key`, the full key, returned only this once |
| POST   | `/api-keys/:id/revoke`   | `apikeys.manage`       | Revoke a key |
| GET    | `/api-keys/meta-status`  | `apikeys.manage`       | Which Meta env vars are set (true/false only) |
| POST   | `/public/leads`          | **API key** (`X-API-Key`) | Create a lead from an external system: only `phone` is required. See "Getting leads in" |
| GET    | `/webhooks/meta`         | public (verify token)  | Meta webhook verification (`hub.challenge`) |
| POST   | `/webhooks/meta`         | public (Meta signature) | Meta Lead Ads `leadgen` notifications |
| GET    | `/follow-ups`            | `leads.read`           | Follow-ups in your scope. `state=pending\|overdue\|upcoming\|completed`, `from`/`to` (ISO, for the calendar), `fromDate`/`toDate` (YYYY-MM-DD due date, inclusive), `assignedTo=me` |
| POST   | `/leads/:leadId/follow-ups` | `followups.write`   | Schedule: `{scheduledAt, note?}` |
| PATCH  | `/follow-ups/:id`        | `followups.write`      | Reschedule or edit the note |
| POST   | `/follow-ups/:id/complete` | `followups.write`    | Record the outcome: `{outcome, note?}` |
| POST   | `/follow-ups/:id/reopen` | `followups.write`      | Undo a completion |
| GET    | `/sales-orders`          | `sales.read`           | Orders in your scope. Filters: `status`, `from`/`to` (order date), `salespersonId`, `page`, `pageSize`. Includes `amountPaid`/`balanceDue`/`isOverdue` only with `payments.read` |
| GET    | `/sales-orders/summary`  | `sales.read`           | Your orders and value this month, and orders awaiting delivery |
| GET    | `/sales-orders/:id`      | `sales.read`           | One order; its payments are included with `payments.read` |
| POST   | `/sales-orders`          | `sales.write` + `leads.read` | Convert a WON lead: `{leadId, quantity, totalAmount, product? (SUMP|MICROBES), sizeLitres? (required for a sump unless the lead has one), orderDate?, dueDate?, notes?, salespersonId?}` |
| PATCH  | `/sales-orders/:id`      | `sales.write`          | Edit total, dates, notes, salesperson. Product, `sizeLitres` and quantity only before delivery |
| POST   | `/sales-orders/:id/deliver` | `sales.read` + `stock.write` | Mark delivered and reduce stock |
| POST   | `/sales-orders/:id/cancel` | `sales.write`        | Cancel an undelivered order with no payments |
| POST   | `/sales-orders/:id/payments` | `sales.read` + `payments.write` | Record a payment: `{amount, paidOn, mode, reference?, note?}` |
| DELETE | `/payments/:id`          | `sales.read` + `payments.write` | Remove a payment recorded by mistake |
| GET    | `/finance/summary`       | `finance.dashboard`    | Revenue this month, receivable, overdue receivable, payable, overdue payable |
| GET    | `/finance/revenue-by-employee` | `finance.dashboard` or `sales.read` | `from`/`to` (order date). Per salesperson: orders, revenue, collected, outstanding. Without `finance.dashboard` you get only your own row (`scope: "own"`) |
| GET    | `/finance/overdue-balances` | `payments.read`     | Orders with a balance past due, company-wide. `sort=oldest\|largest` |
| GET    | `/vendors`               | `vendors.read`         | Vendors with purchased, paid, outstanding, overdue, oldest unpaid due |
| GET    | `/vendors/:id`           | `vendors.read`         | Vendor with each purchase's unpaid and overdue amount, and its payments |
| POST   | `/vendors`               | `vendors.write`        | `{name, category, contactPerson?, phone?, email?, notes?}` |
| PATCH  | `/vendors/:id`           | `vendors.write`        | Edit a vendor |
| POST   | `/vendors/:id/purchases` | `vendors.write`        | `{item, amount, purchaseDate, dueDate, invoiceNumber?, notes?}` |
| POST   | `/vendors/:id/payments`  | `vendors.write`        | `{amount, paidOn, mode, reference?, note?}` |
| DELETE | `/vendor-payments/:id`   | `vendors.write`        | Remove a vendor payment recorded by mistake |
| GET    | `/stock`                 | `stock.read`           | Stock items (`sku`, `code`, `sizeLitres`, name, quantity on hand, alert level, `isLow`): sumps smallest to largest, then microbes |
| GET    | `/stock/movements`       | `stock.read`           | Latest 50 movements (`productId` optional) |
| POST   | `/stock/:productId/movements` | `stock.write`     | `{change, reason: PRODUCTION\|ADJUSTMENT, note?}`. Refused if it would go below 0 |
| PATCH  | `/stock/:productId`      | `stock.write`          | `{lowStockThreshold?, name?, unit?}` |
| GET    | `/installations`         | `installations.read`   | Schedule. Filters: `status`, `from`/`to` (date), `assignedTo=me`. Includes `isLate` |
| GET    | `/installations/summary` | `installations.read`   | Scheduled in the next 7 days, in progress, late, completed |
| GET    | `/installations/eligible-orders` | `installations.write` | Orders that can be scheduled |
| GET    | `/installations/assignees` | `installations.write` | People who can lead an installation |
| GET    | `/installations/:id`     | `installations.read`   | One installation with its service jobs |
| POST   | `/installations`         | `installations.write`  | `{salesOrderId, scheduledDate, siteAddress, assignedToId?, teamName?, notes?}` |
| PATCH  | `/installations/:id`     | `installations.write`  | Reschedule, reassign or edit (not once completed) |
| POST   | `/installations/:id/start` | `installations.write` | SCHEDULED → IN_PROGRESS |
| POST   | `/installations/:id/complete` | `installations.write` (+ `stock.write` if the order isn't delivered) | → COMPLETED: `{completionNotes?}` |
| GET    | `/service-jobs`          | `service.read`         | Jobs in your scope, unresolved and urgent first. Filters: `status`, `type`, `priority`, `assignedTo=me` |
| GET    | `/service-jobs/summary`  | `service.read`         | Open, in progress, urgent/high, overdue and upcoming service follow-ups |
| GET    | `/service-jobs/eligible-installations` | `service.write` | Completed installations you can raise jobs against |
| GET    | `/service-jobs/assignees` | `service.write`       | People who can be assigned service work |
| GET    | `/service-jobs/:id`      | `service.read`         | One job with its follow-ups |
| POST   | `/service-jobs`          | `service.write`        | `{installationId, type, description, priority?, assignedToId?}` |
| PATCH  | `/service-jobs/:id`      | `service.write`        | `{type?, priority?, status?, description?, assignedToId?, resolutionNotes?}` |
| GET    | `/service-follow-ups`    | `service.read`         | `state=pending\|overdue\|upcoming\|completed`, `from`/`to`, `assignedTo=me` |
| POST   | `/service-jobs/:id/follow-ups` | `service.write`  | `{scheduledAt, note?}` |
| PATCH  | `/service-follow-ups/:id` | `service.write`       | Reschedule or edit the note |
| POST   | `/service-follow-ups/:id/complete` | `service.write` | `{outcome, note?}` |
| POST   | `/service-follow-ups/:id/reopen` | `service.write` | Undo a completion |
| GET    | `/site-visits`           | `sitevisit.read`       | Filters: `tagId`, `personId` or `personIds` (comma-separated), `from`/`to` (India days). Salespeople get only their own |
| GET    | `/site-visits/report`    | `sitevisit.read`       | Same filters (default this month, stops at today, up to 93 days): per salesperson visits, with GPS, distinct leads, first/last check-in; a person x day grid with zeros, daily and per-person totals; `salespeople` for the filter. Salespeople get only their own row |
| POST   | `/site-visits/export`    | `sitevisit.read` + `reports.export` | `{format: xlsx\|csv, table?: visits\|summary\|days, from?, to?, personIds?, tagId?}`. Excel holds all three tables as sheets. Logged as `SITE_VISITS_EXPORTED` |
| GET    | `/site-visits/people`    | `sitevisit.write`      | Who can be recorded as the visitor |
| GET    | `/site-visits/:id`       | `sitevisit.read`       | One visit |
| POST   | `/site-visits`           | `sitevisit.write`      | `{visitDate, customerName, siteAddress, purpose, tagIds, personId?, notes?, installationId?}` |
| PATCH  | `/site-visits/:id`       | `sitevisit.write`      | Edit, including tags |
| GET    | `/site-visit-tags`       | `sitevisit.read`       | Active tags (`includeInactive=true` for all, with usage counts) |
| POST   | `/site-visit-tags`       | `sitevisit.manage_tags` | `{name, description?, color?}`. The name is lowercased and hyphenated |
| PATCH  | `/site-visit-tags/:id`   | `sitevisit.manage_tags` | `{name?, description?, color?, isActive?}`. `isActive: false` retires the tag |
| DELETE | `/site-visit-tags/:id`   | `sitevisit.manage_tags` | Delete an unused tag (409 if in use) |
| GET    | `/leave/mine`            | `leave.apply`          | Your applications for a year (`year=`), each with `days` (working days) |
| GET    | `/leave/balance`         | `leave.apply`          | Casual and sick entitlement, taken, pending, remaining, available, and unpaid days. `userId=` needs `leave.approve` |
| GET    | `/leave/lop/mine`        | `leave.apply`          | Your LOP summary for `month=YYYY-MM` |
| GET    | `/leave/calendar`        | `leave.read`           | `from`/`to` (at most about 2 months): holidays and approved leave (plus pending for approvers) |
| POST   | `/leave`                 | `leave.apply`          | Apply: `{type, startDate, endDate, reason}` |
| POST   | `/leave/:id/cancel`      | `leave.apply`          | Withdraw your own (pending, or approved and not started) |
| GET    | `/leave/applications`    | `leave.approve`        | Everyone's, pending first. Filters: `status`, `userId`, `from`/`to` |
| POST   | `/leave/:id/approve`     | `leave.approve`        | `{note?}` (not your own) |
| POST   | `/leave/:id/reject`      | `leave.approve`        | `{note}` (required) |
| GET    | `/holidays`              | `leave.read`           | Holidays for `year=` |
| GET    | `/holidays/upcoming`     | `leave.read`           | Next 3 holidays |
| POST   | `/holidays`              | `holidays.manage`      | `{date, name}` |
| PATCH  | `/holidays/:id`          | `holidays.manage`      | `{date?, name?}` |
| DELETE | `/holidays/:id`          | `holidays.manage`      | Remove a holiday |
| GET    | `/lop/summary`           | `leave.approve`        | `month=YYYY-MM` (`userId=` optional): per-employee working, paid leave, unpaid, absent, LOP, present-equivalent, paid days, pending, and LOP dates |
| GET    | `/lop/absences`          | `leave.approve`        | Absences recorded in a month |
| POST   | `/lop/absences`          | `leave.approve`        | `{userId, date, note?}` |
| DELETE | `/lop/absences/:id`      | `leave.approve`        | Remove an absence recorded by mistake |
| GET    | `/allowances`            | `allowances.read`      | Yours, or everyone's with `allowances.manage`. Filters: `month`, `userId`, `status` |
| GET    | `/allowances/summary`    | `allowances.read`      | `month=`: approved and pending totals per employee, approved by type |
| GET    | `/allowances/linkable`   | `allowances.claim` or `allowances.manage` | Recent site visits and installations the allowance can link to (`userId=` needs manage) |
| POST   | `/allowances`            | `allowances.claim` or `allowances.manage` | `{type, amount, date, description, siteVisitId?, installationId?, userId?}` |
| POST   | `/allowances/:id/approve` | `allowances.manage`   | Approve a pending claim |
| POST   | `/allowances/:id/reject` | `allowances.manage`    | `{note}` (required) |
| DELETE | `/allowances/:id`        | `allowances.claim` or `allowances.manage` | Withdraw your pending claim, or remove any entry (manage) |
| GET    | `/hr/employees`          | `leave.approve` or `allowances.manage` | Active employees, for pickers |

Interactive docs: `http://localhost:4000/api/docs`.

## Web pages

| Page | Needs | What it shows |
|------|-------|---------------|
| `/` Dashboard | logged in | Lead counts, pipeline breakdown, follow-ups due today and overdue, recent leads |
| `/leads` | `leads.read` | Filterable lead list. Filters live in the URL, e.g. `/leads?status=QUOTED` |
| `/calls` | `leads.read` | Calls: Overview, Call history, Agents, Analysis; your own calls, or everyone's for admins; export with `reports.export` |
| `/live` | `live.view` | Live board: who is on a call (lead, timer), ringing, idle, not reporting; updates by itself |
| `/leads/quick-add` | `leads.quick_add` | Log WhatsApp enquiries fast: phone (+ optional name, first message), Enter, next. Shows who each went to, a WhatsApp button, today's count and split |
| `/leads/new` | `leads.write` | Create a lead. The salesperson picker appears only with `leads.assign` |
| `/leads/:id` | `leads.read` | Details, edit, pipeline buttons, follow-ups (schedule and record outcome) |
| `/leads/import` | `leads.import` | Download the template or the 30-lead sample, tick the telecallers who share this upload (untick anyone on leave; their round-robin switch is unchanged), upload .csv/.xlsx (Meta exports as is), see created, duplicate and failed rows and who got how many |
| `/leads/won` | `leads.read` | Closed/won leads with win date, with date presets / custom range and a count |
| `/follow-ups` | `leads.read` | Overdue, upcoming and completed tabs, with date presets / custom range and a count |
| `/calendar` | `leads.read` | Month calendar of *your* follow-ups. Users with `leads.read_all` can switch to everyone's |
| `/orders` | `sales.read` | Sales orders. Balances and overdue flags appear with `payments.read`. Convert a lead to an order from a won lead's page |
| `/orders/:id` | `sales.read` | Order details, edit, mark delivered (`stock.write`), cancel, payments (`payments.read`/`payments.write`) |
| `/finance/revenue` | `finance.dashboard` or `sales.read` | Revenue by employee (or "My revenue" for sales) with date presets (this month, last month, this financial year, all time) or a custom range |
| `/admin/users` | `users.read` | Users list. With `users.manage`: **New user** (any role, including more admins) and **Edit** (pick a role, which previews the preset's tags; reset password). **Remove** opens a panel: *Deactivate* (recommended: no sign-in, no new leads, history kept, reversible with **Reactivate**; their open leads must first go to one person you pick, or be shared out by round-robin) or *Delete permanently* (offered only when the account has no data). The last active admin can't be removed or demoted. **History** per user and *Recent account changes* show who changed what and when. "View tags" needs `permissions.read` |
| `/admin/permissions` | `permissions.read` | Grid of each role's preset tags |
| `/reports` | `reports.view` or `reports.view_all` | Five reports with date presets, each exportable to CSV and Excel; badge shows "Everyone's data" or "Your own data" |
| `/admin/files` | `files.manage` | File library: upload (PDF/JPG/PNG ≤ 10 MB), title, category, open/copy link, rename, delete |
| `/admin/pipeline-stages` | `pipeline.manage` | Pipeline stages: add after, rename, up/down, active toggle, delete-or-switch-off, with warnings |
| `/admin/message-templates` | `templates.manage` | WhatsApp templates: create, edit, order, switch off, delete; placeholder list and live preview |
| `/admin/overview` | `finance.dashboard` | Business overview: the former admin dashboard (money, operations, people) |
| `/admin/lead-assignment` | `leads.assign` | A day's leads and their split across the telecallers (Even ✓ check), who is next, and on/off switches for both rotations (telecallers; salespeople receiving qualified leads). "Their leads →" opens the leads list filtered to that person |
| `/admin/api-keys` | `apikeys.manage` | Generate (shown once, with a copy button), list and revoke API keys. API docs with a curl example, and Meta webhook status |
| `/admin/assistant` | `assistant.review` | Questions "Ask Precon" refused or wasn't sure about: repeated ones with counts, then each with time, language, person, role, what it understood then and now, and the correct meaning to pick or type (teaches it) |
| `/finance/overdue` | `payments.read` | Balance overdue: orders with money owed past the due date, days overdue, sortable |
| `/vendors` | `vendors.read` | Vendor outstanding: what we owe each vendor, with overdue flagged |
| `/vendors/:id` | `vendors.read` | Purchases (unpaid and overdue per bill), payments, and forms to add both |
| `/stock` | `stock.read` | Product cards with low-stock flags, add production or adjust, alert levels, movement log |
| `/installations` | `installations.read` | Month calendar (late in red, done struck through) or a list filterable by status. "Schedule installation" needs `installations.write` |
| `/installations/:id` | `installations.read` | Details, start, complete, reschedule. "Raise service job" appears after completion, with `service.write` |
| `/service` | `service.read` | Service jobs with status, type and priority filters. Rows with an overdue follow-up are red |
| `/service/:id` | `service.read` | Job details, update (`service.write`), and its service follow-ups |
| `/service/follow-ups` | `service.read` | Overdue, upcoming and completed service follow-ups |
| `/site-visits` | `sitevisit.read` | Filters (salespeople, Today / Yesterday / This week / This month / Last month or a custom range, tags) that the counts, per-salesperson summary, map, day-by-day grid (click a cell for that day's visits) and list follow. Export with `reports.export`. Salespeople see only their own. "Record visit" needs `sitevisit.write` |
| `/site-visits/:id` | `sitevisit.read` | Visit details and edit |
| `/site-visits/tags` | `sitevisit.manage_tags` | Manage the tag list: add, edit, retire or restore, delete if unused |
| `/leave` | `leave.apply` | My leave: balance cards, this month's LOP, apply, history with withdraw |
| `/leave/calendar` | `leave.read` | Month calendar of holidays (amber) and who is on leave. Click a day for details |
| `/holidays` | `leave.read` | Holiday list by year. Add, edit and remove need `holidays.manage` |
| `/allowances` | `allowances.read` | Month picker, totals (per employee for managers), entries, claim or add form, approve or reject |
| `/leave/approvals` | `leave.approve` | Pending first. Approve, or reject with a reason |
| `/hr/lop` | `leave.approve` | Monthly LOP table (click an LOP number to see its dates), "How this is calculated", and record an absence |

### Role dashboards

The landing page (`/`) is designed around the user's **role** (`web/src/components/dashboards/`). Each dashboard only requests data its tags allow, and checks them again, so a user with extra or missing tags just sees more or fewer cards and never a permission error.

| Role | Dashboard |
|------|-----------|
| **admin** | **Master dashboard.** Team numbers for today (leads in, calls logged, new leads not called, overdue callbacks and follow-ups, qualified today, won and revenue this month). **Needs attention**: who is slipping, worst first (uncalled new leads with how long the oldest has waited, overdue callbacks, overdue sales follow-ups, open deals with no follow-up planned). Today's leads by telecaller with an Even ✓ check. **Telecaller scorecard** (leads today, active, not called yet, overdue callbacks, calls today and this week, qualified this month, conversion = share of this month's leads qualified) and **sales scorecard** (qualified received this month, open pipeline, won, revenue, follow-ups overdue, no follow-up planned, follow-up compliance = share of this month's due follow-ups done). OpenStreetMap of sales site check-ins from the last 30 days. The old executive view (money, operations, people) is at **Admin → Business overview** |
| **sales** | Only the leads handed to them. KPIs: revenue and won this month, open pipeline, follow-ups overdue. **Follow-ups overdue and due today** (all in red), each with tap-to-call and Log call. **Pipeline board**: Qualified → Quoted → Won this month → Lost this month, with counts; each card shows who qualified it and the next follow-up. **Site visits**: "I'm at site" GPS check-in, recent visits with coordinates, and an OpenStreetMap of them |
| **telecaller** | **Workbench.** KPIs: my new leads today, callbacks due today, my overdue callbacks (red), calls logged today. The worklist of their New/Contacted leads in call order: overdue callbacks → due today → new (never called) → called but no callback set → later. Each lead: tap-to-call, WhatsApp, status, last call and next callback, and **Log call**, **Set/Change callback**, **Qualify**. **No money anywhere** |
| **factory_supervisor** | Stock, Installations, Service jobs, Service follow-ups, Site visits, own leave and allowances. No CRM or finance | `stock.read` `stock.write` `installations.read` `installations.write` `service.read` `service.read_all` `service.write` `sitevisit.read` `sitevisit.write` + own leave and allowances |

- **Own leave and allowances** means `leave.apply`, `leave.read` (team calendar and holidays), `allowances.read` and `allowances.claim`.
- **"Own" scoping:** sales see only their own leads and orders because they have `leads.read` and `sales.read` without the matching `*_read_all` tag.
- **Revenue (own):** the Revenue page shows a salesperson only their own row. Admins with `finance.dashboard` still see every salesperson.
- **Service for supervisors:** supervisors get `service.read_all` because they run the service team.
- **Sales and service:** service jobs aren't in the sales preset.
- **Per-user overrides:** `PUT /users/:id/permissions` still exists for exceptions, and "View tags" on the Users screen shows anyone's effective tags.

The seed also adds 10 sample leads. Suresh has 5, Priya has 4, and 1 is unassigned. They cover every source, product and status. There are 14 follow-ups, dated relative to the day you seed, so some are always overdue, some due today and some upcoming. The seed adds sample leads only when the leads table is empty. Run `npm run db:reset` to start over.

The finance and stock seed adds the following. Dates are relative to the day you seed.

- **Stock:**
  - Sump 3,000 L: 6 (alert at 3)
  - Sump 4,000 L: 5 (alert at 3)
  - **Sump 5,000 L: 2 (alert at 3), low**
  - Sump 6,000 L: 4 (alert at 2)
  - Sump 8,000 L: 3 (alert at 2)
  - Sump 10,000 L: 7 (alert at 3)
  - **Sump 12,000 L: 2 (alert at 2), low**
  - Sump 15,000 L: 3 (alert at 1)
  - Sump 20,000 L: 2 (alert at 1)
  - Microbes: 40 packs (alert at 25)
- **4 sales orders from won leads:**
  - SO-0001 Senthil Farms (Suresh): 20 packs of microbes. ₹8,000 of ₹18,000 **overdue**
  - SO-0002 Divya Hospital (Priya): 2 × Sump 20,000 L. ₹2,20,000 of ₹4,20,000 **overdue**
  - SO-0003 Sri Murugan Residency (Suresh): 1 × Sump 5,000 L. ₹45,000 due in 10 days, not yet delivered
  - SO-0004 Kongu Engineering College (Priya): 1 × Sump 15,000 L, fully paid
- **2 won leads with no order yet**, for trying the conversion: Sakthi Hardware Stores (Suresh, microbes) and Palani Hill Resorts (Priya, Sump 10,000 L).
- **3 vendors:**
  - Ramco Cement: ₹1,30,000 owed, ₹50,000 of it **overdue**
  - Sri Balaji Steels: ₹1,40,000 owed, not yet due
  - KPN Transports: settled

Each part of the seed is skipped if its table already has data.

The service seed adds the following.

- **4 installations:**
  - Completed: Divya Hospital, Kongu Engineering College and Senthil Farms.
  - Sri Murugan Residency, **scheduled in 3 days**. Its order isn't delivered yet, so completing the installation will deliver it.
- **5 service jobs** on the completed installations:
  - SJ-0001 Divya complaint: high priority, in progress, with an **overdue** follow-up.
  - SJ-0002 Divya pre-monsoon cleaning: urgent, open, unassigned.
  - SJ-0003 Kongu warranty: resolved.
  - SJ-0004 Kongu annual check: open, with an **overdue** follow-up.
  - SJ-0005 Senthil Farms microbe check: open.
- **5 site-visit tags:** survey, measurement, complaint-visit, installation-check and soil-test.
- **4 site visits** that use the tags.

The HR seed adds the following.

- **12 company holidays for 2026.** This is a *sample* Tamil Nadu list; check it against the official one.
- **9 leave applications** covering every status:
  - Suresh: approved casual (last month), approved sick (this month), and pending casual (next week).
  - Priya: approved **unpaid** (2 days, LOP) and a rejected casual request with a reason.
  - Tara: pending casual.
  - Farid: approved casual coming up, and a cancelled sick request.
  - Ravi: approved **unpaid** (1 day, LOP).
- **2 absences without approval**, for Tara and Ravi. In October: Priya has 2 LOP days, Ravi 2 and Tara 1.
- **9 allowance entries:**
  - Approved, pending and rejected ones.
  - Some linked to Ravi's and Farid's site visits or installations.
  - One of Priya's is from last month.

## How access control works

- Each user has one **role**. Each role has default **permission tags**, e.g. `users.read`.
- Admin can **grant** extra tags to a single user or **revoke** tags from them. Effective tags = role tags + granted tags − revoked tags.
- Each tag belongs to a **module**. A user's visible modules are the modules of their tags.
- Every route must declare exactly one policy. A route with no policy is refused (deny by default).
  - `@Public()`: no login needed
  - `@AuthenticatedOnly()`: any logged-in active user
  - `@RequirePermissions('tag', ...)`: needs all the listed tags. Checks tags, never role names.
  - `@RequireAnyPermission('tag', ...)`: needs at least one of the listed tags (e.g. an employee picker used by both approvers and allowance managers).
- Tags are read from the DB on every request, so admin changes take effect immediately.
- Logout revokes the token's `jti`. That token is rejected from then on.
- The tag catalog lives in `api/src/access-control/permission-catalog.ts`. To add a module, add its tags there, re-run the seed, and decorate its endpoints.
- The web UI hides nav items and buttons the user lacks tags for. That's only for convenience. The API enforces every rule.

### CRM tags (Phase 2)

| Tag | Allows |
|-----|--------|
| `leads.read` | See leads assigned to you, their follow-ups, the won list and the calendar |
| `leads.read_all` | Widens `leads.read` to every lead, including unassigned ones |
| `leads.write` | Create leads and edit leads you can see (details, notes, pipeline status) |
| `leads.qualify` | Telecaller preset. Update leads **assigned to you** after a call: name, email, city, product, size, notes and pipeline status. Phone and source stay locked (the phone is what duplicate checks match on); no creating, importing or reassigning |
| `leads.assign` | Choose or change who a lead is assigned to; see Admin → Lead assignment and switch telecallers in or out of the rotation |
| `leads.auto_assign` | Puts the holder in the round-robin for incoming leads (telecaller preset). Not given to admin: admin manages the rotation, it doesn't receive leads |
| `followups.write` | Schedule, reschedule and complete follow-ups on leads you can see |

- Admin sees all leads because they hold `leads.read_all`, not because of their role name.
- A salesperson's lead is auto-assigned to them, and they can't reassign it.
- A lead outside your scope returns 404, not 403, so its ID can't be probed.

### Finance and stock tags (Phase 3)

| Tag | Allows |
|-----|--------|
| `sales.read` | See sales orders credited to you |
| `sales.read_all` | Widens `sales.read` to every order |
| `sales.write` | Convert won leads into orders; edit or cancel orders you can see |
| `payments.read` | See amounts received, balances, and the company-wide balance-overdue list |
| `payments.write` | Record or remove customer payments |
| `vendors.read` / `vendors.write` | View / manage vendors, purchases and vendor payments |
| `stock.read` / `stock.write` | View stock / add production, adjust, set alert levels, **and mark orders delivered** |
| `finance.dashboard` | Revenue for every salesperson and the company-wide finance card. Without it, `sales.read` holders see only their own revenue |

- Admin holds all of these.
- Salespeople hold only `sales.read` and `sales.write`, scoped to their own orders. They don't see payment or balance fields. The API leaves those fields out unless the user holds `payments.read`.
- The factory supervisor holds the stock tags (see **Role presets** above for every role).
- Marking an order delivered needs `sales.read` plus `stock.write`. So by default only admin can deliver. To let the supervisor deliver, an admin grants them `sales.read` and `sales.read_all`.

### Service and installation tags (Phase 5)

| Tag | Allows |
|-----|--------|
| `installations.read` | See the installation schedule (calendar and list) and installation details |
| `installations.write` | Schedule, reassign, reschedule, start and complete installations |
| `service.read` | See service jobs for **customers you sold to** (you're the order's salesperson) **or jobs assigned to you** |
| `service.read_all` | Widens `service.read` to every job |
| `service.write` | Raise service jobs, update them, and schedule or complete their follow-ups (on jobs you can see) |
| `sitevisit.read` / `sitevisit.write` | View / record and edit site visits and choose their tags |
| `sitevisit.manage_tags` | Add, rename, recolour, retire or delete site-visit tags |

- Admin holds all of these.
- The factory supervisor holds the installation, service (all jobs) and site-visit tags.
- Salespeople hold the site-visit tags but no service tags. Grant `service.read` to an individual if they need to see their customers' jobs.

### HR tags

| Tag | Allows |
|-----|--------|
| `leave.apply` | Apply for and withdraw your own leave; see your own history, balance and monthly LOP |
| `leave.read` | Team calendar (holidays and who is on approved leave) and the holiday list |
| `leave.approve` | See every application, approve or reject (never your own), record absences without approval, and see everyone's LOP summary |
| `holidays.manage` | Add, edit and remove company holidays |
| `allowances.read` | See your own allowances and monthly total |
| `allowances.claim` | Submit your own allowance claims (pending until approved) |
| `allowances.manage` | See everyone's allowances, add for anyone (approved immediately), and approve or reject claims |

- Every employee gets `leave.apply`, `leave.read`, `allowances.read` and `allowances.claim`.
- Admin gets all the HR tags.
- The leave type is hidden on the team calendar except from approvers and the person themselves, so sick leave stays private.

## HR rules (leave, holidays, LOP, allowances)

The rules live in `api/src/hr/hr-config.ts` and `api/src/hr/lop.service.ts`. They are deliberately simple: the output feeds payroll later, but this is not payroll.

- **Working days:** every day except the weekly off and company holidays.
  - The weekly off defaults to Sunday. Change it with `WEEKLY_OFF_DAYS`, e.g. `0,6` for a 5-day week.
  - Leave and LOP **day counts are always computed from the dates**, never stored, so editing a holiday updates every number.
- **Leave:** the types are casual, sick and unpaid. Status runs `PENDING → APPROVED` or `REJECTED`, and the employee can `CANCEL` (withdraw) it.
  - Paid leave per calendar year: **12 casual and 6 sick**. Unused days don't carry over, and there's no pro-rating for joining date.
  - Applying for casual or sick leave is refused if it exceeds what's left after approved and pending leave. The error suggests applying the extra days as unpaid.
  - A date range that's all holidays or weekly offs is refused, as is one that overlaps your own pending or approved leave.
  - One application covers at most 60 calendar days.
  - Withdrawing works while pending, or while approved but not yet started.
  - Approvers can't decide their own leave, and rejecting needs a reason.
- **LOP, per employee per month (working days only):**
  - **Paid leave** = approved casual and sick days.
  - **LOP** = approved **unpaid** leave days + **absences without approval**. An absence is a working day an approver recorded as away without approved leave. It's only counted if no approved leave covers that day.
  - **Present-equivalent** = working days − paid leave − LOP. These are days assumed worked, since there's no attendance data yet.
  - **Paid days** = working days − LOP. This is what payroll will use.
  - Pending leave counts as neither. It's reported separately so it can be decided before the month closes.
  - Rejected or cancelled leave counts as nothing. If the person stayed away anyway, record an absence.
  - Absences can only be recorded for today or earlier, on a working day, once per person per day. When GPS attendance arrives with the mobile app, it can create these automatically.
- **Allowances:** the types are travel, food, site and other. Each records an amount, a date (not in the future), a description, and optionally a linked site visit or installation. Without `allowances.manage`, you can only link your own visits or installations assigned to you.
  - Employee claims start **pending**. Entries added by an `allowances.manage` holder are **approved** immediately.
  - Rejecting needs a reason. Employees can withdraw their own pending claims.
  - The monthly total counts **approved** entries only. Pending amounts are shown separately.

## Service and installation rules

- **Installations:** one per sales order. Any order that isn't cancelled can be scheduled. The flow is `SCHEDULED → IN_PROGRESS → COMPLETED`, and "start" can be skipped. Completed installations are locked.
  - An installation past its date and not yet completed is flagged **late**.
  - **Completing an installation is what makes the customer eligible for service jobs.**
  - If the order wasn't delivered yet, completing also delivers it and reduces stock in the same transaction. That needs `stock.write`.
- **Service jobs:**
  - A job can only be raised against a **completed** installation. With `service.read_all` that's any customer; otherwise only customers you sold to.
  - Types are complaint, maintenance and warranty. Priority runs low → urgent. Status runs `OPEN → IN_PROGRESS → RESOLVED`. Resolving records the time, and reopening clears it.
  - The assignee must hold `service.write`.
- **Service follow-ups:** work like sales follow-ups. Each is pending until an outcome is recorded, and it's overdue once its time passes. Overdue ones are shown in red.
- **Site visits:**
  - Each records a date, the person who visited (anyone active), customer or site, address, purpose, and optionally the installation it's about.
  - Tags come from the admin-managed list. A **retired** tag is hidden from new visits but stays on old ones. A tag that's in use can't be deleted, only retired.

## Finance and stock rules

- **Stock items:** every sump size is a separate stock item (SKU `SUMP-3000` … `SUMP-20000`), and microbes is `MICROBES`. The valid sizes are defined in `api/src/stock/product-catalog.ts`. An order points at exactly one stock item, so delivering it reduces that size's count. The Stock screen groups all sump sizes under **Sump**, and Microbes is shown separately.
- **Choosing a product:**
  - When converting a won lead, pick **Sump + size** or **Microbes**.
  - The size defaults to the lead's size. A sump order without a valid size is refused, and so is a size on a microbes order.
  - On a lead, the sump size is optional ("Not decided yet"), and switching a lead to microbes clears it.

- **Money:** stored as Decimal(12,2) rupees and sent over the API as strings ("125000.00"). Business dates (order, due, paid on) are plain dates in `YYYY-MM-DD`. "Today" uses `BUSINESS_TIMEZONE` (default `Asia/Kolkata`).
- **Sales orders:**
  - Only a `WON` lead can be converted, with one order per lead.
  - Revenue goes to the lead's salesperson. Crediting someone else needs `sales.read_all`.
  - The payment due date defaults to the order date + 30 days.
  - A lead with an active order can't be moved out of `WON`. Cancel the order first.
- **Balance due** = total − payments.
  - Overpayment is refused.
  - An order is **overdue** when a balance remains after its due date.
  - A cancelled order owes nothing. Only undelivered orders with no payments can be cancelled.
  - The total can't be lowered below what's already been received.
- **Delivery:** marking an order delivered reduces stock in the same transaction and logs a stock movement. It's refused if stock is short, so stock never goes negative. Product and quantity are locked after delivery.
- **Vendor outstanding** = purchases − payments to that vendor.
  - Payments are applied to the oldest bills first. That shows how much of each bill is unpaid, and the overdue amount is the unpaid part of bills past their pay-by date.
  - Paying more than is owed is refused.
- **Revenue by employee:** order value per salesperson, by order date, excluding cancelled orders. It also shows how much has been collected and how much is still outstanding.

## CRM rules

- **Pipeline:** `NEW → CONTACTED → QUALIFIED → QUOTED → WON`, or `LOST` from any stage. Any status can be set. Entering `WON` or `LOST` sets `closedAt`, and reopening clears it.
- **Follow-ups:** each one is *pending* until an outcome is recorded (connected, no answer, call back, interested, not interested, quote sent, other). It's *overdue* when pending and its time has passed. A completion can be reopened if it was recorded by mistake.
- **Phone numbers:** stored normalized. `98765 43210` becomes `9876543210`.
- **Duplicates from outside:** import, the public API and the Meta webhook never create a second lead for the same phone. Phones match on their **last 10 digits**, so `+919876543210`, `919876543210` and `9876543210` are the same customer. The lead's detail page shows where it came from, for example "Import: march.xlsx", "API key: Website form" or "Meta lead form 123".

## Getting leads in: import, public API, Meta webhook

All three go through one intake service (`api/src/intake/`), so validation, duplicate handling and **round-robin assignment** are the same everywhere.

### Round-robin assignment to telecallers

The business gets 50-60 leads a day from Meta click-to-WhatsApp ads, with name and phone only, shared across 3 telecallers.

- **Who is in the rotation:** active users holding `leads.auto_assign` (the telecaller preset) whom the admin has left **switched on** under Admin → Lead assignment. Switch someone off for leave, and they're skipped until switched back on.
- **Rule:** every new lead from an import, the API or Meta **without a chosen person** goes to the member who has waited longest since their last round-robin lead. With A, B and C that gives A, B, C, A, B, C… within one upload, across uploads and API calls, and through the day. Someone newly added, or switched back on after missing turns, is next.
- **Fair under load:** the pick and the new lead are saved in one database transaction behind a lock, so two leads arriving at the same moment never get the same turn. A duplicate (phone already a lead) is skipped and uses no turn.
- **Not in the rotation:** leads typed in by hand on "New lead" follow the old rule, and import rows that name a salesperson go to that person.
- **Manual change:** admin opens a lead and changes "Assigned to". The lead is then no longer counted as round-robin (`autoAssigned` cleared).
- **No one switched on:** leads arrive unassigned, and the import result and the Lead assignment page say so.
- **Admin view:** Admin → Lead assignment (`leads.assign`) shows a day's leads (today by default), how many came by round-robin, how many are unassigned, and each telecaller's count with an "Even ✓" check. It also shows who is next and each person's on/off switch.

### 1. Bulk import (Leads → Import)

- **Who:** anyone with `leads.write` (admin, sales). Telecallers don't have it.
- **Meta exports work as they are:** only `name` and `phone` are required, and Meta's `full_name` / `phone_number` headings, its `p:+91…` phone values and its UTF‑16 tab-separated CSV download are understood. Other Meta columns (id, ad name…) are ignored and listed. Pick **"Source for rows without one"** (Meta by default) on the import screen.
- **Sample file:** `web/public/samples/meta-leads-sample.csv` (also linked on the import screen). It has 30 name + phone rows; 2 phones already exist in the demo data and 1 is repeated, so on fresh demo data it gives **27 created, 3 skipped, 9 / 9 / 9**.
- **Template:** `.xlsx` (with dropdowns and a "How to fill" sheet) or `.csv`. Columns: `name`*, `phone`*, `city`, `product` (Sump or Microbes; blank = not known yet, and a size on its own means Sump), `sump size` (3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000 or 20000; "10,000 L" also works), `source` (Meta, Manual, Website, Referral, Other; blank uses the import screen's choice), `assigned salesperson` (email or full name), `notes`. Header names are matched loosely ("Mobile", "Sump Size (litres)" and so on); unknown columns are ignored and listed.
- **Assigning:** a blank salesperson means **round-robin** to the telecallers. With `leads.assign` (admin) you can name anyone. Without it (sales) you can only name yourself, to keep a row; naming someone else fails that row.
- **Result:** counts of created, skipped as duplicates (phone already a lead, or repeated earlier in the same file), and failed rows with their row number and reasons. It also shows **who got how many** of the new leads, and who each created lead went to. Valid rows are imported even when other rows fail.
- **Nothing is imported** when the file isn't a readable `.csv`/`.xlsx` (old `.xls` gets a "Save As .xlsx" hint), when the `name` or `phone` heading is missing, when there are no rows, when it's over 2 MB, or when it has over 2,000 rows. The template's "Example - …" rows are refused.

### 2. Public create-lead API (requirement #21)

- **Keys:** Admin → API keys (`apikeys.manage`, admin only). Generate a key, which is shown **once**. Only its SHA-256 hash and first characters are stored. Revoking takes effect immediately, and "last used" is recorded.
- **Endpoint:** `POST http://<server>:4000/api/v1/public/leads`, or through the web app at `http://<server>:3000/api/v1/public/leads`.
- **Headers:** `Content-Type: application/json` and `X-API-Key: precon_…`.
- **Body:** `name`*, `phone`*, `product` (`SUMP`|`MICROBES`; leave it out if not known), `sumpSizeLitres`, `city`, `email`, `notes`, `source` (`API` default, `WEBSITE`, `REFERRAL`, `OTHER`), `externalId` (your id; resending it counts as a duplicate).
- **Responses:**
  - `201 {"status":"created","leadId","assignedTo"}`: `assignedTo` is the telecaller the round-robin picked
  - `200 {"status":"duplicate","reason":"phone"|"externalId","leadId"}`: nothing is created.
  - `400`: validation errors, listed.
  - `401`: missing, wrong or revoked key.
  - `429`: rate limited, with a `Retry-After` header.
- **Rate limit:** `PUBLIC_API_RATE_LIMIT` per key per minute (default 60).
- **Owner:** new API leads go round-robin to the telecallers. They are recorded as created by the admin who made the key.

```bash
curl -X POST http://localhost:4000/api/v1/public/leads \
  -H "Content-Type: application/json" \
  -H "X-API-Key: precon_devsample_website_7f3c9a1e5b2d4f60" \
  -d '{"name":"Ravi Kumar","phone":"+91 98765 43210","product":"SUMP","sumpSizeLitres":10000,"city":"Coimbatore","externalId":"form-0042"}'
```

**Dev sample keys:** seeded only outside production, and only when no keys exist. These values are public, so never use them for real.

| Key | State |
|-----|-------|
| `precon_devsample_website_7f3c9a1e5b2d4f60` | active ("Website contact form (dev sample)") |
| `precon_devsample_revoked_2b8e6d4a9c1f3e70` | revoked, so it gets a 401 |

### 3. Meta (Facebook) Lead Ads webhook (receiving end)

- `GET /api/v1/webhooks/meta`: Meta's subscription check. It replies with `hub.challenge` as plain text when `hub.mode=subscribe` and `hub.verify_token` equals `META_VERIFY_TOKEN`. A wrong token gets 403, and 503 means the token isn't configured.
- `POST /api/v1/webhooks/meta`: "leadgen" notifications.
  1. The `X-Hub-Signature-256` header is checked against `META_APP_SECRET`.
  2. Meta sends only a lead id, so the answers are fetched from the Graph API with `META_PAGE_ACCESS_TOKEN`.
  3. The lead is created with source **Meta**. Duplicates are skipped by leadgen id or phone.
  4. Form fields used: `full_name`, `phone_number`, `email`, `city`, plus optional custom questions `product` and `sump_size`. A lead without them has product "not known yet", and it goes round-robin to a telecaller. Any other answers go into notes. The product defaults to Sump.
  5. Errors for a single lead are logged and reported in the response; they never crash the API.
- With the settings missing, both endpoints answer **503 "not configured"**, and the rest of the API keeps working. Admin → API keys shows which settings are present, never their values.
- **Dev test without Meta:** `npm run meta:test-webhook` (in `/api`) signs a fake notification with your local `META_APP_SECRET` and posts it. The answers are sent inline, which the API accepts **only when `NODE_ENV` isn't `production`**. Add a phone, e.g. `npm run meta:test-webhook -- 9876543210`, to see a duplicate.

**Environment variables (`api/.env`):**

| Variable | What it is |
|----------|------------|
| `META_VERIFY_TOKEN` | Any random string you make up. Enter the same one in the Meta app's webhook setup |
| `META_APP_SECRET` | Meta app → App settings → Basic → App secret. Verifies that requests really come from Meta |
| `META_PAGE_ACCESS_TOKEN` | A long-lived **Page** access token with `leads_retrieval`, used to fetch each lead's answers |
| `META_GRAPH_API_VERSION` | Graph API version, default `v23.0`. Check Meta's current version |
| `PUBLIC_API_RATE_LIMIT` | Public API requests per key per minute (default 60) |

**Manual setup on Meta's side (required to activate it):**
1. **Public HTTPS URL:** Meta must reach `https://<your-domain>/api/v1/webhooks/meta`. A LAN address (192.168.x.x) won't work. This needs hosting or a tunnel, which isn't set up yet.
2. **Meta app:** create one (type Business) at developers.facebook.com, connected to the company's Business Manager.
3. **Webhooks product:** add it to the app → choose **Page** → subscribe to the **`leadgen`** field. Enter the callback URL and your `META_VERIFY_TOKEN`; Meta calls the GET endpoint to verify.
4. **Permissions:** `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`. Using them with real customers needs **App Review** and **Business Verification**.
5. **Page access token:** get a long-lived one (ideally from a system user in Business Manager) and put it in `META_PAGE_ACCESS_TOKEN`. Copy the App secret into `META_APP_SECRET`.
6. **Subscribe the Page to the app:** `POST /{page-id}/subscribed_apps?subscribed_fields=leadgen` with the page token.
7. **Lead access:** in Business Manager → Integrations → Leads Access, give the app (or CRM) access to the page's leads.
8. **Test:** use Meta's Lead Ads Testing Tool (developers.facebook.com/tools/lead-ads-testing) and check that the lead appears with source Meta.

## API endpoints (prefix `/api/v1`)

| Method | Path                     | Access                 | Purpose |
|--------|--------------------------|------------------------|---------|
| GET    | `/health`                | public                 | API + DB up check |
| POST   | `/auth/login`            | public                 | `{email, password}` → `{accessToken, expiresAt, user}` |
| POST   | `/auth/logout`           | logged in              | Revokes the current token (204) |
| GET    | `/auth/me`               | logged in              | Current user, role, effective tags, modules |
| GET    | `/users`                 | `users.read`           | List users, with role and `customTagCount` |
| POST   | `/users`                 | `users.manage`         | Create: `{fullName, email, roleKey, password, phone?}`. Tags come from the role preset |
| PATCH  | `/users/:id`             | `users.manage`         | `{fullName?, phone?, roleKey?, isActive?, password?}`. Changing `roleKey` resets tags to that preset. You can't change your own role or deactivate yourself. `isActive: false` is refused while they hold open leads (use deactivate). The last active admin can't be demoted or switched off ("At least one admin is required") |
| GET    | `/users/history`         | `users.read`           | Recent account changes across everyone (created, role changed, deactivated, reactivated, leads handed over, deleted), with who did it and when |
| GET    | `/users/:id/history`     | `users.read`           | One user's account history, newest first |
| GET    | `/users/:id/removal`     | `users.manage`         | For the Remove dialog: `openLeads` (+ by status), attached `data` lines, `assignees` who can take the leads, `canDeactivate`, `canDelete`, `lastAdmin`, `isSelf` |
| POST   | `/users/:id/deactivate`  | `users.manage`         | `{reassignToId?}` or `{shareOut: true}`, one of them required when they hold open leads (NEW/CONTACTED/QUALIFIED/QUOTED). `reassignToId` gives them all to that active `leads.read` user; `shareOut` takes turns in the round-robin (not-yet-handed-over leads to the telecaller rotation, handed-over ones to the sales rotation, switched-on people only; 400 if a needed rotation is empty). Either way they move first, each with an ASSIGNED history entry and a notification. They then can't sign in (open sessions stop on the next request) or get round-robin leads; all their history stays. Not yourself, not the last active admin |
| POST   | `/users/:id/reactivate`  | `users.manage`         | Undo a deactivation |
| DELETE | `/users/:id`             | `users.manage`         | Permanent delete, only for an account with no data at all (no leads, calls, visits, follow-ups, history, orders...). 409 otherwise: deactivate instead. Not yourself, not the last active admin |
| GET    | `/users/:id/permissions` | `permissions.read`     | Role tags, overrides, effective tags |
| PUT    | `/users/:id/permissions` | `permissions.assign`   | Replace overrides: `{grant: [...], revoke: [...]}`. You can't change your own. Revoking `users.manage` / `permissions.assign` from the last active admin is refused. |
| GET    | `/users/import-access`   | `permissions.read`     | Who can import leads (`leads.import`): active non-admin users with `canImport` and `fromRole` (role preset vs granted to them) |
| PUT    | `/users/:id/import-access` | `permissions.assign` | `{enabled}`: grant or revoke `leads.import` for that one user, keeping their other overrides. Admins always have it (400) |
| GET    | `/roles`                 | `permissions.read`     | Roles with default tags and user counts |
| GET    | `/permissions`           | `permissions.read`     | Full tag catalog |
| GET    | `/leads`                 | `leads.read`           | List leads in your scope. Filters: `status`, `source`, `productInterest`, `assignedToId`, `search` (name/phone/city), `page`, `pageSize`. `status=WON` = closed/won view, newest win first |
| GET    | `/leads/summary`         | `leads.read`           | Dashboard counts: leads by status, open leads, overdue and upcoming follow-ups |
| GET    | `/leads/stage-counts`    | `leads.read`           | Leads per lead status and per construction stage under the list's filters (each without its own filter): `{total, stages: [{stageId, count}], constructionTotal, construction: [{constructionStageId (null = Not known), count}]}` |
| GET    | `/construction-stages`   | `leads.read`           | `{notKnown: {name, leads}, stages: [{id, key, name, position, isActive, leads}]}` in order |
| POST / PATCH / PUT order / DELETE | `/construction-stages…` | `pipeline.manage` | Add (`{name, afterId?}`), rename / switch on-off (`{name?, isActive?}`), reorder (`{ids}`), delete an empty one (409 if leads have it) |
| GET    | `/leads/assignees`       | `leads.assign`         | Active users who hold `leads.read` (assign dropdown) |
| GET    | `/leads/:id`             | `leads.read`           | One lead with all its follow-ups |
| POST   | `/leads`                 | `leads.write`          | Create: `{phone, name?, source? (default MANUAL), productInterest? (SUMP|MICROBES, null = not known yet), sumpSizeLitres?, email?, city?, status?, notes?, assignedToId?}`. **Phone is the only required field**; an Indian mobile is stored as `+91XXXXXXXXXX` however typed. 409 `{message, existingLeadId}` if the number (last 10 digits) is already an open lead. `assignedToId` for someone else needs `leads.assign` |
| PATCH  | `/leads/:id`             | `leads.write` or `leads.qualify` | Edit any field or move it in the pipeline. Changing `assignedToId` needs `leads.assign`. The stage never changes the owner; only the lead's owner (or an admin) can change it. With only `leads.qualify`: your own leads only, and changing `phone` or `source` gets 403 |
| GET    | `/leads/import/telecallers` | `leads.import`       | The checklist for an upload: telecallers who can receive leads, `inRoundRobin` = their global switch (ticked by default) |
| GET    | `/leads/import/template` | `leads.import`         | `format=xlsx` (default) or `csv`: import template download |
| POST   | `/leads/import`          | `leads.import`         | Multipart `file` (.csv/.xlsx; only a phone column is required), optional `defaultSource`, optional `telecallerIds` (comma-separated: blank rows go round-robin among only these, for this upload; empty → 400 "Select at least one telecaller to receive these leads."; left out → the global round-robin) → `{totalRows, created, createdRows[{…, assignedTo}], duplicates[], failed[{row, errors}], ignoredColumns, assignments[{fullName, count}], autoAssigned, unassigned}`. 400 and nothing imported for a bad file |
| GET    | `/lead-assignment`       | `leads.assign`         | `date=YYYY-MM-DD` (default today): `{total, autoAssigned, unassigned, spread, nextUp, members[{fullName, autoAssignEnabled, leads, autoAssignedLeads, lastAutoAssignedAt}], others[]}` |
| PATCH  | `/lead-assignment/members/:userId` | `leads.assign` | `{enabled}`: switch a telecaller in or out of the round-robin (they must hold `leads.auto_assign`) |
| GET    | `/api-keys`              | `apikeys.manage`       | Keys with prefix, status, last used (never the key or hash) |
| POST   | `/api-keys`              | `apikeys.manage`       | `{name}` → key details plus `key`, the full key, returned only this once |
| POST   | `/api-keys/:id/revoke`   | `apikeys.manage`       | Revoke a key |
| GET    | `/api-keys/meta-status`  | `apikeys.manage`       | Which Meta env vars are set (true/false only) |
| POST   | `/public/leads`          | **API key** (`X-API-Key`) | Create a lead from an external system: only `phone` is required. See "Getting leads in" |
| GET    | `/webhooks/meta`         | public (verify token)  | Meta webhook verification (`hub.challenge`) |
| POST   | `/webhooks/meta`         | public (Meta signature) | Meta Lead Ads `leadgen` notifications |
| GET    | `/follow-ups`            | `leads.read`           | Follow-ups in your scope. `state=pending\|overdue\|upcoming\|completed`, `from`/`to` (ISO, for the calendar), `assignedTo=me` |
| POST   | `/leads/:leadId/follow-ups` | `followups.write`   | Schedule: `{scheduledAt, note?}` |
| PATCH  | `/follow-ups/:id`        | `followups.write`      | Reschedule or edit the note |
| POST   | `/follow-ups/:id/complete` | `followups.write`    | Record the outcome: `{outcome, note?}` |
| POST   | `/follow-ups/:id/reopen` | `followups.write`      | Undo a completion |
| GET    | `/sales-orders`          | `sales.read`           | Orders in your scope. Filters: `status`, `from`/`to` (order date), `salespersonId`, `page`, `pageSize`. Includes `amountPaid`/`balanceDue`/`isOverdue` only with `payments.read` |
| GET    | `/sales-orders/summary`  | `sales.read`           | Your orders and value this month, and orders awaiting delivery |
| GET    | `/sales-orders/:id`      | `sales.read`           | One order; its payments are included with `payments.read` |
| POST   | `/sales-orders`          | `sales.write` + `leads.read` | Convert a WON lead: `{leadId, quantity, totalAmount, product? (SUMP|MICROBES), sizeLitres? (required for a sump unless the lead has one), orderDate?, dueDate?, notes?, salespersonId?}` |
| PATCH  | `/sales-orders/:id`      | `sales.write`          | Edit total, dates, notes, salesperson. Product, `sizeLitres` and quantity only before delivery |
| POST   | `/sales-orders/:id/deliver` | `sales.read` + `stock.write` | Mark delivered and reduce stock |
| POST   | `/sales-orders/:id/cancel` | `sales.write`        | Cancel an undelivered order with no payments |
| POST   | `/sales-orders/:id/payments` | `sales.read` + `payments.write` | Record a payment: `{amount, paidOn, mode, reference?, note?}` |
| DELETE | `/payments/:id`          | `sales.read` + `payments.write` | Remove a payment recorded by mistake |
| GET    | `/finance/summary`       | `finance.dashboard`    | Revenue this month, receivable, overdue receivable, payable, overdue payable |
| GET    | `/finance/revenue-by-employee` | `finance.dashboard` or `sales.read` | `from`/`to` (order date). Per salesperson: orders, revenue, collected, outstanding. Without `finance.dashboard` you get only your own row (`scope: "own"`) |
| GET    | `/finance/overdue-balances` | `payments.read`     | Orders with a balance past due, company-wide. `sort=oldest\|largest` |
| GET    | `/vendors`               | `vendors.read`         | Vendors with purchased, paid, outstanding, overdue, oldest unpaid due |
| GET    | `/vendors/:id`           | `vendors.read`         | Vendor with each purchase's unpaid and overdue amount, and its payments |
| POST   | `/vendors`               | `vendors.write`        | `{name, category, contactPerson?, phone?, email?, notes?}` |
| PATCH  | `/vendors/:id`           | `vendors.write`        | Edit a vendor |
| POST   | `/vendors/:id/purchases` | `vendors.write`        | `{item, amount, purchaseDate, dueDate, invoiceNumber?, notes?}` |
| POST   | `/vendors/:id/payments`  | `vendors.write`        | `{amount, paidOn, mode, reference?, note?}` |
| DELETE | `/vendor-payments/:id`   | `vendors.write`        | Remove a vendor payment recorded by mistake |
| GET    | `/stock`                 | `stock.read`           | Stock items (`sku`, `code`, `sizeLitres`, name, quantity on hand, alert level, `isLow`): sumps smallest to largest, then microbes |
| GET    | `/stock/movements`       | `stock.read`           | Latest 50 movements (`productId` optional) |
| POST   | `/stock/:productId/movements` | `stock.write`     | `{change, reason: PRODUCTION\|ADJUSTMENT, note?}`. Refused if it would go below 0 |
| PATCH  | `/stock/:productId`      | `stock.write`          | `{lowStockThreshold?, name?, unit?}` |
| GET    | `/installations`         | `installations.read`   | Schedule. Filters: `status`, `from`/`to` (date), `assignedTo=me`. Includes `isLate` |
| GET    | `/installations/summary` | `installations.read`   | Scheduled in the next 7 days, in progress, late, completed |
| GET    | `/installations/eligible-orders` | `installations.write` | Orders that can be scheduled |
| GET    | `/installations/assignees` | `installations.write` | People who can lead an installation |
| GET    | `/installations/:id`     | `installations.read`   | One installation with its service jobs |
| POST   | `/installations`         | `installations.write`  | `{salesOrderId, scheduledDate, siteAddress, assignedToId?, teamName?, notes?}` |
| PATCH  | `/installations/:id`     | `installations.write`  | Reschedule, reassign or edit (not once completed) |
| POST   | `/installations/:id/start` | `installations.write` | SCHEDULED → IN_PROGRESS |
| POST   | `/installations/:id/complete` | `installations.write` (+ `stock.write` if the order isn't delivered) | → COMPLETED: `{completionNotes?}` |
| GET    | `/service-jobs`          | `service.read`         | Jobs in your scope, unresolved and urgent first. Filters: `status`, `type`, `priority`, `assignedTo=me` |
| GET    | `/service-jobs/summary`  | `service.read`         | Open, in progress, urgent/high, overdue and upcoming service follow-ups |
| GET    | `/service-jobs/eligible-installations` | `service.write` | Completed installations you can raise jobs against |
| GET    | `/service-jobs/assignees` | `service.write`       | People who can be assigned service work |
| GET    | `/service-jobs/:id`      | `service.read`         | One job with its follow-ups |
| POST   | `/service-jobs`          | `service.write`        | `{installationId, type, description, priority?, assignedToId?}` |
| PATCH  | `/service-jobs/:id`      | `service.write`        | `{type?, priority?, status?, description?, assignedToId?, resolutionNotes?}` |
| GET    | `/service-follow-ups`    | `service.read`         | `state=pending\|overdue\|upcoming\|completed`, `from`/`to`, `assignedTo=me` |
| POST   | `/service-jobs/:id/follow-ups` | `service.write`  | `{scheduledAt, note?}` |
| PATCH  | `/service-follow-ups/:id` | `service.write`       | Reschedule or edit the note |
| POST   | `/service-follow-ups/:id/complete` | `service.write` | `{outcome, note?}` |
| POST   | `/service-follow-ups/:id/reopen` | `service.write` | Undo a completion |
| GET    | `/site-visits`           | `sitevisit.read`       | Filters: `tagId`, `personId`, `from`/`to` |
| GET    | `/site-visits/people`    | `sitevisit.write`      | Who can be recorded as the visitor |
| GET    | `/site-visits/:id`       | `sitevisit.read`       | One visit |
| POST   | `/site-visits`           | `sitevisit.write`      | `{visitDate, customerName, siteAddress, purpose, tagIds, personId?, notes?, installationId?}` |
| PATCH  | `/site-visits/:id`       | `sitevisit.write`      | Edit, including tags |
| GET    | `/site-visit-tags`       | `sitevisit.read`       | Active tags (`includeInactive=true` for all, with usage counts) |
| POST   | `/site-visit-tags`       | `sitevisit.manage_tags` | `{name, description?, color?}`. The name is lowercased and hyphenated |
| PATCH  | `/site-visit-tags/:id`   | `sitevisit.manage_tags` | `{name?, description?, color?, isActive?}`. `isActive: false` retires the tag |
| DELETE | `/site-visit-tags/:id`   | `sitevisit.manage_tags` | Delete an unused tag (409 if in use) |
| GET    | `/leave/mine`            | `leave.apply`          | Your applications for a year (`year=`), each with `days` (working days) |
| GET    | `/leave/balance`         | `leave.apply`          | Casual and sick entitlement, taken, pending, remaining, available, and unpaid days. `userId=` needs `leave.approve` |
| GET    | `/leave/lop/mine`        | `leave.apply`          | Your LOP summary for `month=YYYY-MM` |
| GET    | `/leave/calendar`        | `leave.read`           | `from`/`to` (at most about 2 months): holidays and approved leave (plus pending for approvers) |
| POST   | `/leave`                 | `leave.apply`          | Apply: `{type, startDate, endDate, reason}` |
| POST   | `/leave/:id/cancel`      | `leave.apply`          | Withdraw your own (pending, or approved and not started) |
| GET    | `/leave/applications`    | `leave.approve`        | Everyone's, pending first. Filters: `status`, `userId`, `from`/`to` |
| POST   | `/leave/:id/approve`     | `leave.approve`        | `{note?}` (not your own) |
| POST   | `/leave/:id/reject`      | `leave.approve`        | `{note}` (required) |
| GET    | `/holidays`              | `leave.read`           | Holidays for `year=` |
| GET    | `/holidays/upcoming`     | `leave.read`           | Next 3 holidays |
| POST   | `/holidays`              | `holidays.manage`      | `{date, name}` |
| PATCH  | `/holidays/:id`          | `holidays.manage`      | `{date?, name?}` |
| DELETE | `/holidays/:id`          | `holidays.manage`      | Remove a holiday |
| GET    | `/lop/summary`           | `leave.approve`        | `month=YYYY-MM` (`userId=` optional): per-employee working, paid leave, unpaid, absent, LOP, present-equivalent, paid days, pending, and LOP dates |
| GET    | `/lop/absences`          | `leave.approve`        | Absences recorded in a month |
| POST   | `/lop/absences`          | `leave.approve`        | `{userId, date, note?}` |
| DELETE | `/lop/absences/:id`      | `leave.approve`        | Remove an absence recorded by mistake |
| GET    | `/allowances`            | `allowances.read`      | Yours, or everyone's with `allowances.manage`. Filters: `month`, `userId`, `status` |
| GET    | `/allowances/summary`    | `allowances.read`      | `month=`: approved and pending totals per employee, approved by type |
| GET    | `/allowances/linkable`   | `allowances.claim` or `allowances.manage` | Recent site visits and installations the allowance can link to (`userId=` needs manage) |
| POST   | `/allowances`            | `allowances.claim` or `allowances.manage` | `{type, amount, date, description, siteVisitId?, installationId?, userId?}` |
| POST   | `/allowances/:id/approve` | `allowances.manage`   | Approve a pending claim |
| POST   | `/allowances/:id/reject` | `allowances.manage`    | `{note}` (required) |
| DELETE | `/allowances/:id`        | `allowances.claim` or `allowances.manage` | Withdraw your pending claim, or remove any entry (manage) |
| GET    | `/hr/employees`          | `leave.approve` or `allowances.manage` | Active employees, for pickers |

Interactive docs: `http://localhost:4000/api/docs`.

## Web pages

| Page | Needs | What it shows |
|------|-------|---------------|
| `/` Dashboard | logged in | Lead counts, pipeline breakdown, follow-ups due today and overdue, recent leads |
| `/leads` | `leads.read` | Filterable lead list. Filters live in the URL, e.g. `/leads?status=QUOTED` |
| `/leads/new` | `leads.write` | Create a lead. The salesperson picker appears only with `leads.assign` |
| `/leads/:id` | `leads.read` | Details, edit, pipeline buttons, follow-ups (schedule and record outcome) |
| `/leads/import` | `leads.import` | Download the template or the 30-lead sample, tick the telecallers who share this upload (untick anyone on leave; their round-robin switch is unchanged), upload .csv/.xlsx (Meta exports as is), see created, duplicate and failed rows and who got how many |
| `/leads/won` | `leads.read` | Closed/won leads with win date |
| `/follow-ups` | `leads.read` | Overdue, upcoming and completed tabs |
| `/calendar` | `leads.read` | Month calendar of *your* follow-ups. Users with `leads.read_all` can switch to everyone's |
| `/orders` | `sales.read` | Sales orders. Balances and overdue flags appear with `payments.read`. Convert a lead to an order from a won lead's page |
| `/orders/:id` | `sales.read` | Order details, edit, mark delivered (`stock.write`), cancel, payments (`payments.read`/`payments.write`) |
| `/finance/revenue` | `finance.dashboard` or `sales.read` | Revenue by employee (or "My revenue" for sales) with date presets (this month, last month, this financial year, all time) or a custom range |
| `/admin/users` | `users.read` | Users list. With `users.manage`: **New user** (any role, including more admins) and **Edit** (pick a role, which previews the preset's tags; reset password). **Remove** opens a panel: *Deactivate* (recommended: no sign-in, no new leads, history kept, reversible with **Reactivate**; their open leads must first go to one person you pick, or be shared out by round-robin) or *Delete permanently* (offered only when the account has no data). The last active admin can't be removed or demoted. **History** per user and *Recent account changes* show who changed what and when. "View tags" needs `permissions.read` |
| `/admin/permissions` | `permissions.read` | Grid of each role's preset tags |
| `/admin/lead-assignment` | `leads.assign` | A day's leads and their split across the telecallers (Even ✓ check), who is next, and on/off switches for the rotation. "Their leads →" opens the leads list filtered to that person |
| `/admin/api-keys` | `apikeys.manage` | Generate (shown once, with a copy button), list and revoke API keys. API docs with a curl example, and Meta webhook status |
| `/finance/overdue` | `payments.read` | Balance overdue: orders with money owed past the due date, days overdue, sortable |
| `/vendors` | `vendors.read` | Vendor outstanding: what we owe each vendor, with overdue flagged |
| `/vendors/:id` | `vendors.read` | Purchases (unpaid and overdue per bill), payments, and forms to add both |
| `/stock` | `stock.read` | Product cards with low-stock flags, add production or adjust, alert levels, movement log |
| `/installations` | `installations.read` | Month calendar (late in red, done struck through) or a list filterable by status. "Schedule installation" needs `installations.write` |
| `/installations/:id` | `installations.read` | Details, start, complete, reschedule. "Raise service job" appears after completion, with `service.write` |
| `/service` | `service.read` | Service jobs with status, type and priority filters. Rows with an overdue follow-up are red |
| `/service/:id` | `service.read` | Job details, update (`service.write`), and its service follow-ups |
| `/service/follow-ups` | `service.read` | Overdue, upcoming and completed service follow-ups |
| `/site-visits` | `sitevisit.read` | Visits with tag filter chips. "Record visit" needs `sitevisit.write` |
| `/site-visits/:id` | `sitevisit.read` | Visit details and edit |
| `/site-visits/tags` | `sitevisit.manage_tags` | Manage the tag list: add, edit, retire or restore, delete if unused |
| `/leave` | `leave.apply` | My leave: balance cards, this month's LOP, apply, history with withdraw |
| `/leave/calendar` | `leave.read` | Month calendar of holidays (amber) and who is on leave. Click a day for details |
| `/holidays` | `leave.read` | Holiday list by year. Add, edit and remove need `holidays.manage` |
| `/allowances` | `allowances.read` | Month picker, totals (per employee for managers), entries, claim or add form, approve or reject |
| `/leave/approvals` | `leave.approve` | Pending first. Approve, or reject with a reason |
| `/hr/lop` | `leave.approve` | Monthly LOP table (click an LOP number to see its dates), "How this is calculated", and record an absence |

### Role dashboards

The landing page (`/`) is designed around the user's **role** (`web/src/components/dashboards/`). Each dashboard only requests data its tags allow, and checks them again, so a user with extra or missing tags just sees more or fewer cards and never a permission error.

| Role | Dashboard |
|------|-----------|
| **admin** | Executive view. **Money:** total revenue so far, revenue this month, collected so far (advances and payments), what customers owe (red if overdue). **Operations:** installations today (plus next 7 days and late), stock with low items flagged. **People:** leave and allowance claims awaiting approval, who's off today, LOP days this month, and the first few items waiting for a decision |
| **sales** | My open leads, overdue follow-ups (red), my won deals, my revenue this month, pipeline by stage, follow-ups due today and overdue, my week ahead, my latest leads |
| **telecaller** | My assigned leads, calls still to make today, overdue calls (red), upcoming follow-ups, today's call list, my week ahead, assigned leads with tap-to-call numbers. **No money anywhere** |
| **factory_supervisor** | My installations today and this week (switchable to everyone's), with status, site and crew. Open service jobs, most urgent first (overdue follow-ups in red). Low-stock items. **No CRM or finance** |
| any other role | The general dashboard: every card the user's tags allow |

## Useful scripts (in `/api`)

- `npm run db:migrate`: create and apply a new migration after editing `prisma/schema.prisma`
- `npm run db:seed`: re-sync roles and tags and create missing demo users (safe to re-run)
- `npm run db:reset`: **erases the local database**, then re-migrates and re-seeds. Development only.
- `CONFIRM_DEMO_RESET=yes npm run db:reset-demo`, then `npm run db:seed`: empties only the **demo business data** and restarts order and job numbering, then rebuilds it. User accounts, roles and permissions are kept. It refuses to run in production or against a non-local database.
- `npm run meta:test-webhook`: send a signed fake Meta lead to the local API (development only)
- `npm test`: unit tests
- `npm run test:e2e`: end-to-end auth/RBAC tests against the local DB

## Look and feel (web)

- **Primary accent:** a confident blue (`brand-600` = `#2557eb`). It's used on primary buttons, the active sidebar item, links and key highlights.
- **Module colours,** shown on sidebar section dots and icons, page breadcrumbs, and dashboard cards (top bar and icon chip):
  - CRM: **violet**
  - Finance: **emerald**
  - Operations: **amber**
  - HR: **cyan**
  - Admin: **slate**
- **Red is reserved** for overdue or urgent items. Those always also carry a text label ("Overdue", "needs action", "Low"), so meaning never depends on colour alone.
- **Where to change it:** colour tokens are in `web/src/app/globals.css`, module colours in `web/src/lib/modules.ts`, and shared components and styles in `web/src/components/ui.tsx`.
