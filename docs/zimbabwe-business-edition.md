# Zimbabwe Business Edition 0.2.0

## Accounting foundation
Use tenant-scoped immutable balanced journal postings, integer minor units, explicit currency and idempotency keys. Post sales, VAT liabilities, receivables, settlements, purchases, inventory cost, expenses and reversals atomically. Cashbook is derived from cash/bank ledger movements, not invoice totals. Never aggregate USD and ZiG without explicit exchange rates. Support trial balance, profit and loss, balance sheet, cash flow, aged receivables/payables and product margin. Reconcile all reports to ledger. Test duplicate requests, partial payments, returns and tenant isolation.

## Android POS
Preserve existing React UI; evaluate Capacitor and bundled ML Kit barcode recognition. Continuous camera scanning with permission handling, autofocus, torch, duplicate suppression, manual entry and offline product lookup. Inventory registration associates barcode with SKU, cost, price and tax category. Support stock movements, weighted-average costing, stocktaking and low-stock alerts. Build signed APK/AAB through CI; validate on physical Android hardware.

## FDMS
Implement a transport abstraction with simulated, authorized sandbox and production modes. Default to simulation; label all simulated receipts NOT FISCAL. No fabricated taxpayer credentials or live submission. Obtain official API version and authorized test device details before implementing protocol-specific signatures, counters, certificates, QR and fiscal-day operations. Protect tenant-specific private keys, validate mutual TLS support, reconcile submissions and handle ambiguous responses without duplicate fiscal receipts. Production remains disabled until approval and integration testing.

## Release gates
Existing tests remain green. Add accounting invariants, currency isolation, inventory reconciliation, scanner device tests and FDMS sandbox tests. Obtain accounting/tax review and ZIMRA validation before compliance claims. Do not commit secrets. Keep main unchanged until reviewed.

## Development build walkthrough

Apply local migrations before starting the updated app. Use fictional records only.
Open POS & books and choose USD or ZiG. Buy stock registers a code and records a paid purchase. Repeat the same code to restock at a new cost or change the selling price. Checkout accepts manual codes, keyboard scanners and live camera input where the browser exposes BarcodeDetector on a secure origin. Move the code away before scanning another unit. Record a sale only after payment. No money is transferred. Use Expense for paid operating costs.

Books includes historical invoices and payments automatically. Checkout is a separate internal sale with no VAT. Never issue another invoice for the same sale. Existing invoice lines have no stock links or cost basis, so operating profit can be overstated. Each currency has its own stock pool. Funds combines cash, bank and other receipts, with no opening balance. All-time totals use the complete event history in memory. Review capacity, pagination, corrections and reconciliation before production use.

FDMS practice uses temporary fictional entries. It only demonstrates day state, adjustments, queueing and reconnection. There is no live or sandbox connection, registration, device certificate, signature, durable offline storage or compliant fiscal output.
