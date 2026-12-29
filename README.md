# BillPay Manager

Home opens with invoice balances and the Debts, Reconcile and Reminders tools. See [Collections](mobile/README.md#collections) for statement import, Android notifications and opt-in reminder emails.

[Cloudflare D1 setup for Android sync](cloud/d1/README.md)

See [Android test builds](mobile/README.md) for setup and storage limits and [POS and accounting](docs/zimbabwe-business-edition.md) for the trading workflow.

A local billing workspace for Zimbabwean small businesses. Manage customers, issue internal invoices and quotations, download document PDFs and record payments received outside the app. Reports keep USD and ZiG (ZWG) totals separate.

## Start locally

Have Node.js 24 or newer and npm available. On Windows, double-click `start-local.cmd`, then open [http://127.0.0.1:8787](http://127.0.0.1:8787) when the server is ready.

On macOS or Linux, run these commands from the repository directory.

```sh
npm ci
npm run build
npm run db:migrate
npm run dev
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). Register with fictional names and an invented email under `example.test`. The app does not need a Cloudflare account for local use. The supplied D1 identifier is for local development. The default local database lives under `.wrangler/state`.

During frontend development, run `npm run dev:web` in a second terminal and open the Vite URL it prints. Vite proxies API requests to the local Worker.

## Smoke test

1. Create an owner account and first business. Add a fictional customer.
2. Issue a USD invoice for two units at 100.00 each. Leave VAT off and verify the 200.00 total.
3. Download `INV-0001.pdf` and open it. Verify the number, original customer details, total and internal-document label.
4. Record a payment of 50.00. The invoice should show 150.00 outstanding and a part-paid status. Try recording 151.00 and verify that it is rejected.
5. Issue a ZiG quotation and another ZiG invoice. Verify that the quotation has its own number sequence and that Reports keeps the two invoice currencies separate.
6. Add a second business and verify that its documents and customers start empty. Switch back to see the first business’s records.
7. Refresh the page and verify you are still signed in. Sign out and sign back in to verify account access.

## Automated checks

```sh
npm test
npx playwright install chromium
npm run test:browser
```

Both suites start an isolated local Worker and use a temporary D1 database with synthetic records. The API suite checks authentication, workspace boundaries, issued-document snapshots, separate numbering, retry safety, concurrent payments, VAT, PDFs and report totals. The Playwright suite covers the mobile workflow from registration to PDF download, partial payment, business switching and sign-out. Set `CHROMIUM_PATH` to an existing compatible executable if needed.

## Billing rules

- Each business has separate invoice and quotation sequences. Customer details are copied into billing documents when issued. Editing a customer applies to future documents.
- Amounts are stored as integer minor units. Each document uses one currency. Reports sum invoices for each currency and exclude quotations.
- VAT is off by default. Enabling it applies the configured 15.5% rate to the document subtotal, rounded to the nearest minor unit. Confirm the rate and your obligations before using it beyond local testing.
- Manual payments apply to invoices, use the invoice currency and must be dated between the issue date and today in Harare. Duplicate retries reuse their original record, and the database rejects payments above the outstanding balance.

## Scope

This milestone is for local testing with fictional data. Its invoices and quotations are internal, non-fiscal documents. The Android app has an optional [ZIMRA test connection](mobile/README.md#virtual-fiscal-device). Production fiscalisation is disabled. No compliance or approval is claimed. Android 0.4.2 supports [SmileCash via ZB Smile&Pay hosted checkout](cloud/d1/README.md#owner-console) on the separate sync Worker. Password recovery, account verification, team roles, reversals and credit notes are outside this milestone. The PDF font replaces unsupported characters with question marks.

The application uses React, TypeScript and Vite with a Hono Worker, D1 migrations and pdf-lib. Only the local Worker and local database are configured. Before a public deployment, a deployment-specific review would need to cover authentication, rate limiting, monitoring, backups and the applicable billing requirements.
