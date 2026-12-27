# Production baseline before Rust (27 Dec 2026)

The live admin at admin.koomerce.app runs the Next.js admin on Node, on the Hostinger server in Mumbai.
These are its numbers on 27 Dec 2026, measured from the owner's Chrome in India, so that the Rust API +
React admin can be measured the same way after go-live. Local numbers (this PC, same pages) are kept
next to them.

## How it was measured

- **Pages:** each page was loaded fresh in a hidden frame 3 times. The middle value is kept.
  - *First byte*: time until the server's first byte.
  - *Page ready*: DOM content loaded.
  - *Data shown*: time until the last API answer arrived.
  - *Slowest call*: the longest single API call on that page.
- **API:** 10 calls of each, one after another with a 150 ms pause (never a burst on the live site).
  The median and the worst are kept. Live times include the internet trip to Mumbai (about 50 ms;
  the sign-in check, which does almost no work, takes 50 ms).
- Re-run the same script after go-live (see "How to re-measure").

## Live, Next.js admin (production)

### Page loading, run 2 (17:00 IST, 3 loads each)

| Page | First byte | Page ready | Load event | Data shown | Slowest call |
|---|---|---|---|---|---|
| Home | 0.01 s | 0.66 s | 0.83 s | 1.42 s | 0.12 s |
| Orders | 0.01 s | 0.53 s | 0.61 s | 1.39 s | 0.11 s |
| Products | 0.01 s | 0.48 s | 0.56 s | 1.12 s | 0.10 s |
| Customers | 0.01 s | 0.43 s | 0.50 s | 1.05 s | 0.11 s |
| Analytics | 0.01 s | 0.43 s | 0.50 s | 3.38 s | **2.69 s** |
| Store details | 0.02 s | 0.29 s | 0.36 s | 0.72 s | 0.18 s |
| Delhivery app | 0.01 s | 0.32 s | 0.41 s | 0.66 s | 0.20 s |
| Themes | 0.01 s | 0.83 s | 0.93 s | 0.87 s | 0.19 s |

The first byte is tiny here because the frames reuse the open connection; run 1 below shows a cold load.

### Page loading, run 1 (afternoon, one full reload each)

| Page | First byte | Page ready | Load event | Data shown | API calls |
|---|---|---|---|---|---|
| Home | 0.69 s | 0.90 s | 2.29 s | 1.72 s | 0.15 + 0.13 s |
| Orders | 0.14 s | 1.42 s | 1.56 s | 2.25 s | 0.17 + 0.09 s |
| Products | 0.93 s | 1.12 s | 3.48 s | 3.56 s | 0.14 + 0.19 s |
| Customers | 0.56 s | 0.86 s | 0.98 s | 2.22 s | 0.22 + 0.12 s |
| Analytics | 0.32 s | 0.51 s | 0.83 s | 4.11 s | 0.14 + **2.86 s** |

### API response time (10 calls each)

| Call | Median | Worst |
|---|---|---|
| orders.list | 125 ms | 141 ms |
| products.list | 114 ms | 203 ms |
| customers.list | 105 ms | 147 ms |
| analytics.checkoutDropOff | 111 ms | 390 ms |
| store.setupChecklist | 103 ms | 138 ms |
| sign-in check (get-session) | 50 ms | 53 ms |

### Server RAM and CPU

Not measured yet: only the owner reads the live server. To record it, run on the server:

```sh
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"
free -m
uptime
```

and paste the result here (admin, storefront, worker, Postgres, Redis containers).

## Local comparison (this PC, 27 Dec 2026)

Local DB copy of 20 Dec, release Rust build, production React admin build, old admin in Next dev mode.

### Page loading (data shown)

| Page | Old Next (live) | React + Rust (local) |
|---|---|---|
| Home | 1.72 s | 0.32 s |
| Orders | 2.25 s | 0.57 s |
| Products | 3.56 s | 0.36 s |
| Customers | 2.22 s | 0.20 s |
| Analytics | 4.11 s | 0.18 s |

### 1,200 API calls, 40 at a time (local only, never on live)

| | Old Next admin (dev mode) | React admin + Rust |
|---|---|---|
| Total time | 32.5 s | 5.8 s (3.5 s straight to Rust) |
| Median call | 613 ms | 76 ms |
| Slowest 5% | 1,111 ms | 183 ms |
| Failed | 0 | 0 |

### Memory

| | Old Next admin (dev mode) | Rust API | React admin file server (Bun) |
|---|---|---|---|
| At rest | 1.58 GB reserved | 20 MB | 207 MB reserved, 50 MB in use |
| After 1,200 calls | 1.5 GB in use, 2.05 GB reserved, peak 3.5 GB | 32 MB (peak 36 MB) | 52 MB in use (peak 91 MB) |

In production a plain web server (or Rust itself) can hand out the React admin's files, so the Bun
server's memory is not needed there.

### Builds

| Build | Time | Peak memory |
|---|---|---|
| Rust API, from scratch, release, 8 jobs (12-core PC) | 6 min 28 s | see below |
| Rust API, only our code changed | about 5 min | — |
| React admin (Vite) | — | — |

## How to re-measure after go-live

Open admin.koomerce.app in Chrome, signed in, and run the two scripts kept with this note in the
session log (page loading in hidden frames, 3 loads per page; 10 sequential calls per API). Compare
"Data shown" per page and the API medians. Ask the owner for the same `docker stats` output.
