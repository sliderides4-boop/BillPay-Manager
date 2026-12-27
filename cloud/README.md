# Android sync and ZIMRA sandbox

This service is separate from the web Worker. It supports one test business and one dedicated sandbox device per instance. The Android app works locally without it. Do not use production records or credentials.

## Hosting

Run one Node 24 process on a persistent server with a private encrypted volume, backups and a trusted HTTPS reverse proxy. Bind the public proxy to your own domain and forward only /billpay/v1/* to 127.0.0.1:8788 on the same host. Disable redirects, request body and authorization logging, apply a 5 MB limit and rate limits. Run as an unprivileged service account with secrets injected by the host. Never commit secrets or put private keys on phones.

Set BILLPAY_NAME to the exact business name, BILLPAY_DB to a private persistent SQLite file outside the checkout and BILLPAY_TOKEN to a unique 32-byte random value in 64 lowercase hexadecimal characters. Generate it in a password manager. Anyone holding this token has read, write and sandbox access for that business. Rotate the token and restart the server to revoke access. Start with node cloud/service.mjs. For containers build from the repository root with cloud/Dockerfile and use a proxy in the same network namespace and a writable /data volume. The server listens on loopback only.

## Sync

In Android open the menu, choose Cloud & ZIMRA and enter the trusted HTTPS origin and key. Press Sync now on the original phone first. On a second phone create a local owner and an empty business of the same name, then sync. Each device keeps its own login. Sync before trading, then after changes. Avoid editing on two offline devices at once. There is no scheduled background upload.

The server retains each accepted snapshot. It contains customers, documents, payments and stock events, including references, customer information and invoice notes. No local login records are copied. The 5 MB limit applies to a whole snapshot. There is no pruning. Monitor disk capacity. If both sides changed, preserve both devices, compare the server versions and reconcile entries manually on copies. No forced overwrite is provided. A shared pairing key cannot enforce individual staff permissions.

## FDMS sandbox

Only a registered test device can connect. Configure FDMS_ID, FDMS_MODEL, FDMS_VERSION, FDMS_TIN, FDMS_CERT (client certificate PEM path), FDMS_KEY (matching private key PEM path), FDMS_TAX_ID and FDMS_HS (eight-digit test commodity code). Mount the key read-only with access limited to the service. Use a fresh test device with no other submitters. For this Node service registration and certificate renewal are external. The separate Android test device in mobile/README.md uses its own ID and key. Review the [official gateway](https://fdmsapitest.zimra.co.zw/swagger/index.html) before testing.

Sync, check status and open a test day. Create a fictional invoice dated today in Harare, fully record a cash payment and sync again. Only submit a sample with one matching tax rate and one HS code. Check the sandbox response, request closure and check status again because closure is asynchronous. POS-only sales are excluded. No output is a legal tax invoice.

The operations table records the request before sending. An unresolved write blocks further FDMS changes. Preserve the database and reconcile against the test portal and FDMS support before recovery. Do not delete a pending operation to retry it. No automatic resubmission, production endpoint, server signature validation, fiscal QR, multi-tax, exempt, credit/debit note or offline fiscal filing is enabled. Practice mode is separate. Test cases use generated keys and a fake transport. ZIMRA approval is outstanding.

## Render test hosting

Create a Blueprint from this repository using the custom path cloud/render.yaml. Review the paid web service and disk before accepting. Supply BILLPAY_NAME and BILLPAY_TOKEN privately in Render. Use the HTTPS origin assigned to the service in Cloud & ZIMRA. The Render entry point listens on all interfaces behind Render’s managed HTTPS proxy. It has no public landing page. Unauthenticated requests return 403. Leave FDMS variables unset until you have an authorized sandbox device. Use Render secret files for certificate and key and set their environment paths under /etc/secrets/. This configuration is for a single test business and requires separate backups. Automatic deploys are off.
