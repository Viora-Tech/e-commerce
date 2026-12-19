# Every saved row gets a v7 id (19 Dec 2026)

Table ids were already UUID v7 (`newId()` in `packages/db/src/schema.ts`). These rows still got v4
and now use v7:

- shipments (`shipping/shipments.ts`), member sign-ins, step-up codes and passkey challenges,
  mobile sessions: `newId()`
- catalog products when a catalog stops selling everything, and A/B test events: made inside one
  `insert … select`, so they use the new `newIdSql`. Postgres 17 has no `uuidv7()`; from 18 on
  `newIdSql` can become `sql`uuidv7()``.

Left random on purpose: ids that leave the server or are only a name (visitor and checkout device
cookies, pixel event ids, file names, editor block ids, email Message-IDs), because a v7 id shows
when it was made. Better Auth's user and session ids are its own text format.

Existing rows keep their ids; both versions live in the same `uuid` column. No migration.
