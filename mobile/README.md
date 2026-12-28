# BillPay Manager for Android 0.4.1


For manual Android sync on Cloudflare use the [D1 deployment](../cloud/d1/README.md). The D1 endpoint also hosts the Linkwa console.
This is a single-device test build for sample data. The debug APK installs as zw.co.ikmsoftwares.billpay.test041 alongside the previous app. It starts with its own empty storage. Do not uninstall the old app or clear its data. The Android workflow creates an installable debug APK and an unsigned release bundle. The debug signing key can change with the runner, so incompatible updates may require uninstalling and losing the test records. Keep real records outside this app.

Android runs the same React screens and Hono routes with an embedded SQLite adapter. IndexedDB stores one database in the app WebView. Cloud sync and the legacy [server sandbox](../cloud/README.md) require a server. Direct Android test-device registration works independently. There is no automatic backup, database encryption layer or production ZIMRA connection. Clearing storage or uninstalling removes the records. Use a current Android System WebView. Camera permission is requested on scanning. Manual codes work without the camera. PDF sharing uses the Android share sheet.

## Build

Use Node 24, JDK 21 and Android SDK 36. Start from a clean checkout with no generated mobile/android directory. From the repository root run

```sh
npm ci
npm ci --prefix mobile
npx vite build --mode android --config mobile/vite.config.js
npx playwright install chromium
BILLPAY_DEVICE=1 node --test tests/browser.test.mjs
cd mobile
npx cap add android
node prepare.mjs
cd android
bash gradlew assembleDebug bundleRelease
```

The Android project is generated from pinned Capacitor packages. For subsequent web changes rebuild the bundle then run npx cap sync android inside mobile. Test camera permission denial, repeat scans, cold restart, PDF sharing and device navigation on hardware before distribution. The browser suite exercises local storage and generated barcode frames. It does not operate a physical phone camera.

## Stock AI

In POS & books, select Stock AI. Each product learns from up to 84 days of this business’s checkout records in the selected currency. Only paid POS sales have stock codes. The list ranks units sold over 28 days including today. The forecast uses completed days and skips dates without inventory. At least seven stocked days and three distinct selling days in the past 28 completed days are required. The model learns how much weight to put on matching weekdays versus recent average sales from earlier prediction errors. Order suggestions assume immediate delivery, no pending orders and unchanged purchase cost. No transactions are posted by the advisor.

To test with existing sample history, keep the previous app. Sync the original first. In the new test app create an empty business with the identical name and use the same server and pairing key to download the records. Verify the counts before trading. Never use two divergent copies at once.

## Counter tools

In Checkout, Sell adds each scan to the cart and Price check displays products without changing the sale. A product must be registered in Buy stock with its actual barcode in the selected business and currency. The optional cash field checks the amount and calculates change. Only the sale total enters the books. The purchase form compares cost and selling price before saving. In Books, pick a date to review money in and out separately from the cost of units sold.

In Stock AI, choose the forecast period and open Shopping list. Review the suggested quantities, add or remove products and compare the estimate with a buying budget. Copy the list before leaving. The clipboard version omits prices and the budget. A draft never changes inventory.

## Auto-name

In POS & books → Buy stock, scan a barcode and check the editable name before entering quantity, purchase cost and selling price. The local product record wins. For a new valid retail barcode, Auto-name checks the BillPay Worker and Open Food Facts over HTTPS. Coverage varies by product. If the lookup fails, type the name once. Price check can identify a new product and transfer it to Buy stock. Disable Auto-name on the barcode row to skip online lookups. The setting applies to this workspace on this device. Manual sync remains separate.

Public catalogue data © Open Food Facts contributors, ODbL. https://world.openfoodfacts.org/data

## Virtual fiscal device

From **Cloud & ZIMRA → ZIMRA**, choose **Create test device** for the [official form](https://fdmsops.zimra.co.zw/fdms-public/add-device). [Find activation details](https://fdmsops.zimra.co.zw/fdms-public/activation-details) uses the device serial and test TIN. Use an authorised, fresh test ID for a single phone and business. Do not invent registration details. Ask ZIMRA for test data if needed. For live onboarding use [TaRMS](https://mytaxselfservice.zimra.co.zw/) and [regional support](https://www.zimra.co.zw/public-notices?download=4522%3Apublic-notice-37-of-2026-new-fdms-support-emails-per-region&start=20).

1. Fill in the test ID, serial, model, version and activation key. Select Verify taxpayer. Check the returned name, TIN and branch before confirming. Registration uses a P-256 Android Keystore key and a signed certificate request sent to ZIMRA's test host. The activation key is excluded from persistent records. Keep this build installed. Removing the app destroys the key. Private keys, test certificates and device activity are excluded from Cloudflare sync.
2. Refresh status, then open a test day. Use sample data only. Create a fully paid fictional cash invoice or a checkout today. Select the sale, match the test tax, supply the common eight-digit HS code, review the lines, confirm and send. POS sales include no VAT and can only use an applicable 0% tax. See Recent test activity for returned IDs. Closing sends a signed day summary. Refresh status to verify closure.
3. If registration or a write is unconfirmed, stop and reconcile with FDMS support. Preserve the installation and any operation ID. Never re-register or submit the same transaction elsewhere to bypass the lock. The test device and its log belong to this installation only. Neither a cloud restore nor a new app package transfers the device.

This integration is sandbox-only. Device registration, mutual TLS and signed submission need a physical Android test with ZIMRA credentials. Automated tests use a simulated transport. Mixed or exempt taxes, returns, certificate renewal, offline submission, server signature verification, fiscal QR and live filing are outside this version. FDMS practice in POS & books is an offline simulation.

## Collections

Choose USD or ZiG on Home. Debts shows the full customer balance with the oldest due date first. Tap an age range to filter customers. Expand a customer for individual invoices and payment history. Overdue begins the day after the due date in Harare.

Reconcile records external receipts. Enter the date, amount, method and a unique receipt or transfer reference. Alternatively import a CSV with headings `date,currency,amount,reference,memo` using positive decimal amounts, ISO dates, USD or ZWG, no quoted fields and up to 200 credits in one currency. Rows stay on the screen until you leave. Review the suggested invoice or select a customer and apply the payment to one invoice or up to 30 oldest due invoices. Check existing manual payments, especially those without a reference. Confirm only new payments. The payment updates the invoice, cashbook and reports together. Existing sync handles these transactions. No direct bank or wallet connection is required.

Open Reminders to prepare a WhatsApp or email draft, or copy it. You control sending in those apps. On Android enable daily owner alerts for unpaid invoices due today or overdue. Notifications use Android background scheduling during 09:00–18:59 Harare time and may be delayed by battery restrictions. Check the queue when opening the app.

Optional automatic email uses your verified Resend sender and a domain-restricted sending-only key encrypted with Android Keystore. Approve only consenting test recipients. Approval is per invoice and exact email address. Only use one sending phone. This phone continues checking while signed out and knows only its local data. Keep balances current and sync before sending. Disconnect the sender to stop all automatic customer emails for the workspace. A message already in transit cannot be recalled.

The first email is due on or after the due date, then at least seven days apart, up to four accepted messages per invoice. Paid invoices leave the queue. Address changes remove approval. Provider acceptance does not prove delivery. Review rejected or uncertain messages with the provider. Ambiguous sends are held against automatic repetition. Use manual follow-up after checking. The schedule, sending key and provider status are local to this installation. Use test data only until physical device and email delivery testing are complete.

## Version 0.4.1

Sign in once per installation for up to 30 days. The Android Keystore protects the saved session. Use Sign out before sharing your phone. Settings → Sounds & vibration lets you preview both outcomes and mute each type of feedback. Navigation taps follow Android haptic settings.

Keep the old installation. Sync the original business first. Create an empty matching business on the new installation and sync it using the same origin and phone pairing key. Verify balances and history before continuing. Android Keystore material, fiscal device identity, notification setup and accounts stay on their original phone installation. Do not register an existing device again.

Open Linkwa for USD invoices with at least US$1 outstanding. ZiG billing, sales and other manual payment methods remain available.

- Basic links let you copy invoice details, create a link in Linkwa, and paste it back to copy a message for the payer. Confirm the recipient and amount before sharing. Verify payment from your own Linkwa dashboard, then reconcile manually using the exact Linkwa reference. No subscription key is needed. Never collect the same invoice through both flows.
- For API checkout, configure the owner console first. Enter the phone pairing key in Android and choose Sync & load. Select an invoice and create a single-use link. Open it or copy the link. After the payer returns, check status. For a missing callback, enter the payment reference from Linkwa. A completed test never reduces the balance. For a verified live payment, confirm the date and record it once, then sync. A paid checkout is distinct from settlement to your wallet.

Keep one device in charge of posting payments. If a payment is uncertain, review the original request before sending another link. Verify all flows using sandbox credentials before enabling real payments.
