# Cloudflare D1 for Android synchronization

The standalone billpay-sync Worker and D1 database serve one test business. The Android 0.2.1 app already understands these routes. The web billing app and the FDMS sandbox service are separate. This endpoint refuses fiscal requests. It does not handle tax certificates or register devices.

## Deploy on Workers Free

1. Choose the Cloudflare account and enable its workers.dev subdomain. Confirm the names billpay-sync (Worker and D1 database) are available or already belong to this installation. The workflow reuses that database and updates that Worker.
2. In GitHub Settings → Secrets and variables → Actions, add four repository secrets. CLOUDFLARE_ACCOUNT_ID identifies the account. CLOUDFLARE_API_TOKEN needs Workers Scripts Edit and D1 Edit for that account. BILLPAY_NAME must exactly match the business in the Android app. BILLPAY_TOKEN must be a new random 32-byte secret encoded as 64 lowercase hexadecimal characters. Keep the pairing key in a password manager and never enter a Cloudflare API token on a phone.
3. In Actions run Deploy BillPay D1 sync on main. It tests the adapter, finds or creates D1, applies migrations and deploys the Worker. Copy the HTTPS workers.dev origin from the deployment output. Opening the URL in a browser returns 404 by design.
4. On the original phone open Cloud & ZIMRA. Enter that origin without a path and the pairing key. Tap Sync now. On a second device create an empty business with the same name and sync. Never uninstall an app to re-pair. Devices already linked to a different origin need a separate migration. This workflow does not transfer records from Render.

## Limits and recovery

Sync is manual. Use fictional data until tested on the target devices. Sync before and after each trading session. Two independently changed copies stop for reconciliation. Never delete one of them to resolve a conflict. The 5 MB request ceiling includes JSON metadata. D1 retains only the latest three successful snapshots as chunks. They are not independent backups. The entire dataset is processed per request, so Workers Free CPU limits may be reached earlier. Monitor the Cloudflare usage dashboard. Keep private backups and rotate a compromised pairing key by updating the secret and redeploying. One shared key grants access to every record of this business.

For development run node --test tests/cloud.test.mjs after installing both lockfiles. The zero database ID is only for local Wrangler. The deployment script writes the real resource binding into an ignored temporary file and removes it on exit.

## Checking a deployment

GET /health returns {"ok":true} when the production configuration is present and the Worker can query the D1 snapshot table. This does not test the phone key. The deployment script accepts the original BILLPAY_TOKEN secret and stores only BILLPAY_TOKEN_SHA256 in the Worker. This verifier is the lowercase hex SHA-256 digest of the UTF-8 string "Bearer " followed by the exact 64-character key. Never use the verifier as the phone key. Reuse the same pairing key for future deployments unless rotating it intentionally.

## Public product suggestions

Apply 0002_catalog.sql before deploying. GET /billpay/v1/catalog/{code} accepts GTIN-8, UPC-A, EAN-13 or GTIN-14 with a valid check digit. It returns just the requested code and a product name, empty for no match. The public route does not accept business data, write client-supplied names or use the sync secret. It looks up public metadata with Open Food Facts and stores successful results separately in D1 for seven days. It limits upstream attempts to 45 a minute and 3,000 a day across this installation. The Worker and D1 share quotas with sync. Monitor usage before a wider rollout.

Attribution: [Open Food Facts](https://world.openfoodfacts.org/data), [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Keep attribution with public catalogue data. Manually entered names remain in the private stock history. For a different Worker, update the lookup origin in src/ProductLookup.tsx, mobile/vite.config.js and public/_headers.
