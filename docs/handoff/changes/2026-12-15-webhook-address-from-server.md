# Webhook addresses come from the running server

**Bug:** on the live shop, Apps > Snapmint > Connect showed
`http://localhost:4100/webhooks/payments/snapmint/<store id>` as the payment updates URL. Seven app
components read `process.env.NEXT_PUBLIC_WORKER_URL` in the browser with a localhost fallback. That
value is fixed when the image is built, and the platform's workflow (`platform-koomerce.yml`, in use
since about 9 Dec 2026) passes no such build arg, so the fallback was shown.

**Not affected:** the server reads the value at run time (`workerPublicUrl`). The addresses saved
into Razorpay and Cashfree, and the ones on Settings > Payments, stayed right.

**Fix:** the admin layout passes `workerPublicUrl(env)` down through `WorkerUrlProvider`, and the
components read it with `useWorkerUrl()`: Snapmint, Decentro, Delhivery, Shiprocket, the shared
courier fields and webhook card (Ekart, Shadowfax, XpressBees and others) and Amazon SES.

**Tests:** `apps/admin/src/hooks/use-worker-url.test.tsx`; it also fails when a component reads the
build value again.

**After release:** open Apps > Snapmint > Connect on live; the address must start with
`https://api.koomerce.app`.
