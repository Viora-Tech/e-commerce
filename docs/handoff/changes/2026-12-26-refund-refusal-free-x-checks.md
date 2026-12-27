# 26 Dec: gateway refund refusals, free X account checks

- **Refunds (#1968):** a gateway that refuses a refund (Razorpay: low balance, payment not
  settled) now answers `REFUND_NOT_ALLOWED` with the gateway's own words ("Razorpay refused the
  refund: ..."), not "Internal server error". Seen cancelling #2643 with a cancellation charge.
  `gatewayRefusal` in `packages/core/src/order/refund.ts`, test `gateway-refusal.test.ts`.
- **Migration 0328 (#1966):** widens two checks for the free X account: `social_account.login`
  allows `x_assisted`, `social_post_target.status` allows `ready_manual`. Only widens checks.
