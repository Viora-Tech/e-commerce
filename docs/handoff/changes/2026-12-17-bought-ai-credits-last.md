# 17 Dec: bought AI credits last until the last one

Use past the plan's monthly credits is taken out of the bought credits (`spendExtraCredits`), and
`checkQuota` and `aiAllowanceLeft` then subtracted the same use again. A shop that bought 100
credits was stopped after about 50. Both now read the bought credits as what is still left.

Test: `packages/core/src/ai/bought-credits.test.ts` (fails with 49 left on the old code).
No migration. Stores that were stopped early get their unused credits back at once.
