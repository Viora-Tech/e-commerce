# Tests that broke when the year rolled over

Branch `feat/api-rs-finish`. Test-only; the real adapters are unchanged.

- api-rs `courier_book_fixtures::bookings_match_the_ts_adapters`: the request comparison now
  masks Ekart's `invoice_date` (today's date) like the other order dates, and the Blue Dart
  fixture token (`tools/courier_book_fixtures/bookings.json`, in the login answer and the
  request headers) expires in 2100 instead of 31 Dec 2026, so Rust no longer signs in again
  before each booking.
- packages/core `GatewayDouble` (`src/payments/gateway-double.test-util.ts`) declares `refund`
  and `parseWebhook` with the `PaymentProvider` signatures, so suites that override them with
  the full parameter list (`market-currency-payment.test.ts`) type-check.
