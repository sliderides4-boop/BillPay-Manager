# Cloudflare D1 for Android synchronization

The standalone billpay-sync Worker and D1 database serve one test business. The Android 0.2.1 app already understands these routes. The web billing app and the FDMS sandbox service are separate. This endpoint refuses fiscal requests. It does not handle tax certificates or register devices.

## Update the existing Workers Free installation

This release workflow is **update-only** for the existing billpay-sync Worker at https://billpay-sync.sliderides4.workers.dev. It will not create a Worker, create a database, apply migrations or rotate credentials. New installations require a separate, explicitly reviewed provisioning process.

1. Keep the existing Cloudflare account and CI secrets unchanged. The existing BILLPAY_NAME and BILLPAY_TOKEN are used only to authenticate a read-only snapshot-head check; the deployment inherits the Worker's pairing and owner secrets. Never create replacement keys or paste them into chat.
2. In GitHub Actions run Deploy BillPay D1 sync on main with **preflight** first. The script verifies the account subdomain, sole active/latest Worker version, exact SYNC UUID and existing protected bindings, confirms the current migration history and checks the existing pairing against the live origin. It rejects a live-enabled or unverified SmileCash flag.
3. If preflight passes, verify existing owner sign-in privately, then select **update** during a quiet sync window. The script repeats preflight, deploys without replacing secret values, keeps existing variables, and checks the active version, SYNC binding, authenticated snapshot head and the new owner page after deployment. Confirm existing owner sign-in again. A failed continuity check requires investigation; do not blindly rerun or roll back.
4. Existing Android devices retain their origin and pairing. Do not uninstall, reset, upload a test snapshot, or migrate a different business to demonstrate continuity.

## Limits and recovery

Sync is manual. Use fictional data until tested on the target devices. Sync before and after each trading session. Two independently changed copies stop for reconciliation. Never delete one of them to resolve a conflict. The 5 MB request ceiling includes JSON metadata. D1 retains only the latest three successful snapshots as chunks. They are not independent backups. The entire dataset is processed per request, so Workers Free CPU limits may be reached earlier. Monitor the Cloudflare usage dashboard. Keep private backups. If a pairing key is compromised, use a dedicated reviewed key-rotation procedure that accounts for existing encrypted payment settings and devices. One shared key grants access to every record of this business.

For development run node --test tests/cloud.test.mjs after installing both lockfiles. The zero database ID is only for local Wrangler. The deployment script writes the real resource binding into an ignored temporary file and removes it on exit.

## Checking a deployment

GET /health returns {"ok":true} when the production configuration is present and the Worker can query the D1 snapshot table. This does not test the phone key. The deployment script checks the original BILLPAY_TOKEN against the deployed BILLPAY_TOKEN_SHA256 and does not replace the existing verifier. This verifier is the lowercase hex SHA-256 digest of the UTF-8 string "Bearer " followed by the exact 64-character key. Never use the verifier as the phone key. Reuse the same pairing key for updates. Do not rotate it as part of this deployment.

## Public product suggestions

Apply 0002_catalog.sql before deploying. GET /billpay/v1/catalog/{code} accepts GTIN-8, UPC-A, EAN-13 or GTIN-14 with a valid check digit. It returns just the requested code and a product name, empty for no match. The public route does not accept business data, write client-supplied names or use the sync secret. It looks up public metadata with Open Food Facts and stores successful results separately in D1 for seven days. It limits upstream attempts to 45 a minute and 3,000 a day across this installation. The Worker and D1 share quotas with sync. Monitor usage before a wider rollout.

Attribution: [Open Food Facts](https://world.openfoodfacts.org/data), [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Keep attribution with public catalogue data. Manually entered names remain in the private stock history. For a different Worker, update the lookup origin in src/ProductLookup.tsx, mobile/vite.config.js and public/_headers.

## Owner console

The private controls are served at /owner. Generate a distinct 32-byte random owner key represented as 64 lowercase hex characters. Set OWNER_SHA256 as a Worker secret containing the lowercase SHA-256 hex digest of the exact UTF-8 text "owner:" followed by the owner key, without spaces or newline. Preserve the existing business, phone secret and SYNC binding. The public login page holds no account information. Its API requires a same-origin request and the owner credential. Inactivity locks the UI after 15 minutes. The key remains valid until rotated. Never put either access key in Git, chat or the app bundle.

## SmileCash via Smile&Pay (ZB)

Use the [ZB sandbox merchant portal](https://zbnet.zb.co.zw/wallet_sandbox_merchant/login) and [official API documentation](https://smileandpay.zb.co.zw/documentation). In the private /owner console, enter the merchant API key and API secret from the sandbox; choose the currency and save. Use fictitious invoices only. Production onboarding is separate: [ZB merchant portal](https://zbnet.zb.co.zw/merchant_gateway/). Merchant verification and approval are required for live credentials. ZB's [standard terms, section 3](https://smileandpay.zb.co.zw/terms) prohibit a standard merchant from acting as an aggregator. Keep this single-business configuration limited to the approved merchant's own invoices; do not collect other shops' money under these credentials. Obtain written ZB approval for any separately credentialed multi-merchant/platform model. Confirm applicable fees and settlement destination with ZB.

The Worker calls ZB's documented Standard Checkout with paymentMethod WALLETPLUS (SmileCash), numeric currency codes 840/924 and the server-side x-api-key and x-api-secret headers. The customer completes payment on ZB's hosted page, not within BillPay; no customer PIN, OTP or card data enters BillPay. The browser return and callback are not authoritative. The callback carries an opaque per-order token and triggers an independently authenticated status check; the Worker matches order/transaction references, amount, currency and wallet method before a success can be recorded. Sandbox success never posts real receipts. The public documentation does not give a full status endpoint response example: verify actual status fields and production checkout URL using authorized sandbox/merchant testing before unlocking live mode. Live new orders require SMILEPAY_LIVE_ENABLED=true as a Worker variable AND owner-confirmed live credentials; intentionally unset by default. Do not enable without real sandbox acceptance.

The existing sync binding, receipt and legacy payment history are preserved. New checkout tables are smile_settings and smile_orders. Old Linkwa payment creation is disabled for all app versions; existing callbacks and data are retained so pending payments are not lost. A past live provider request is held for reconciliation before a new live request on that invoice. Check old merchant dashboard and reconcile; existing links may still pay. No deletion or payout request takes place. Unknown initiation outcomes block repeats. Disputes/refunds require manual review.

Merchant and order tables are created on first authorised use. Credentials are AES-GCM encrypted under a key derived from both Worker secret verifiers. Previous settings remain available for old orders. Plan re-encryption before rotating either secret. Losing either verifier prevents recovery of existing settings. Restrict Cloudflare and D1 access. No production security review or merchant acceptance test has been performed. The dashboard copy in bundle.js is built from worker.mjs with esbuild --bundle --format=esm --target=es2022 --minify. Always rebuild after source changes.
