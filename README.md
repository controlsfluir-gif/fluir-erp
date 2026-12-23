# FLUIR CONTROLS ERP

Production, operations, accounts, sales, purchase, inventory, quality, dispatch and HR in one system, with a management dashboard on top.

Needs [Node.js](https://nodejs.org) 22 or newer. Nothing else is required to try it.

## Try it with demonstration data

```
npm install
npm run build
npm run demo
```

Open http://localhost:4100 and choose a role on the sign-in page. The first start loads a year of fictional business, which takes about half a minute. `npm run demo:reset` (with the demo stopped) puts it back to the start.

## Start your live company

```
npm start
```

Or double-click `Start FLUIR ERP.cmd` on Windows. Open http://localhost:4000. Live starts empty and never shares a database, documents or backups with the demo.

1. Create the first Director account.
2. **Settings:** company name, address, **state** and GSTIN, and bank details. The official logo and colours are already set and can be changed here. The state decides whether an invoice carries CGST and SGST or IGST, so set it before the first invoice.
3. **Bank & cash accounts:** add each account with its opening balance.
4. **Journal vouchers:** enter the other opening balances (capital, loans, fixed assets) with your accountant. Enter opening stock as stock movements.
5. Add employees, customers, vendors and items.
6. **Users and roles:** create a login for each person. They choose their own password at first sign-in.

## Roles

| Role | Works in |
|---|---|
| Director | Everything, including users, settings, approvals and the activity log |
| Production | Production orders, stages, output, material issue and requisitions |
| Operations | Customer orders, projects, dispatch |
| Accounts | Invoices, notes, receipts, payments, expenses, GST and financial reports |
| Purchase | Vendors, requisitions, quotations, purchase orders, receipts, stock |
| Quality | Inspections, tests, third-party inspection, certificates |
| Sales, HR | Added so that sales staff need not see accounts, and salaries stay with HR |
| Employee | Own tasks, stages, leave and attendance |

Rates, values and salaries are removed on the server for roles that should not see them. The rules are in `server/entities.js`.

## How the accounts work

- There is one ledger. It is calculated from posted documents, so reports and dashboards cannot drift away from the records.
- An invoice gets its number when it is posted. Posted documents cannot be edited or deleted, only cancelled with a reason.
- Stock is valued at moving average cost. Material issued to a production order becomes work in progress, then finished goods, and becomes cost of goods sold on dispatch.
- Settings has a **Books closed up to** date. Nothing dated on or before it can be changed.
- The activity log records who created, edited, approved, cancelled or deleted what, with old and new values. The database refuses changes to it.

**GST:** the GSTR-1, GSTR-3B and reconciliation reports are working papers for your accountant. They are not filed from here. Reverse charge, e-invoice (IRN) and direct e-way bill generation are not included; e-way bill numbers are typed in.

## Put it on a server

Use a PostgreSQL server for more than a handful of people, or when the app runs in the cloud. Copy `.env.example` to `.env` and fill it in.

For Render, follow [RENDER.md](RENDER.md).

With Docker, add `POSTGRES_PASSWORD`, `SETUP_CODE` and `APP_URL` to `.env`, then:

```
docker compose up -d --build
```

Without Docker, set `DATABASE_URL` and `SETUP_CODE` in `.env`, then `npm ci`, `npm run build` and `npm start` under a service manager.

Always put an HTTPS proxy (Caddy, Nginx or your cloud provider's) in front, and set `SECURE_COOKIES=true` and `TRUST_PROXY=true`. The Docker setup already sets both, so signing in works only over HTTPS.

Run one copy of the app per database. Live screen updates and alerts are sent from that one process.

## Backups

A backup of all records and documents is taken every day while the app runs, and the last 30 are kept in `live/backups` inside the data folder (`DATA_DIR` in `.env`). Set `BACKUP_COPY_DIR` in `.env` to a folder on another disk or a synced drive, and each backup is copied there too. If that folder cannot be reached, the ERP warns the Director and tries again every hour. To restore from that copy, give its full folder path.

```
npm run backup
npm run restore -- <backup name> --yes
```

Restoring replaces everything in the live database. Stop the app first. Backups contain all business data, so protect that folder.

## Email alerts

Set the `SMTP_` values in `.env`, restart, and switch email on in Settings. Each person chooses their alerts in their profile.

## Checks

```
npm test
```

runs the calculation, permission, security and backup tests on a temporary database. Set `TEST_DATABASE_URL` to run them on a PostgreSQL server. With the demo running, `node tests/tieout.mjs` checks that the ledgers agree and `node tests/sweep.mjs` opens every screen's data, report, export and printout as every role.

## Where things are

| Path | Contents |
|---|---|
| `server/entities.js` | Every module: fields, permissions, lists, approvals. Add a field here and the table, form, list and export follow. |
| `server/hooks.js` | Business rules: stock, posting, cancelling, order stages |
| `server/schema.js` | Tables, and the ledger as a database view |
| `server/reports.js`, `dashboards.js`, `finance.js`, `gst.js` | Figures |
| `server/notify.js`, `backup.js`, `export.js`, `files.js`, `auth.js` | Alerts, backups, Excel and PDF, documents, sign-in |
| `client/src` | The screens (React) |
