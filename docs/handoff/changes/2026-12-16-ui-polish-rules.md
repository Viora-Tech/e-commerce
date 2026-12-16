# 16 Dec: UI polish rules

The owner shared two Instagram posts and asked for coding rules from the tips that are correct.

- `docs/conventions.md`, "UI polish": 16 rules and a table of which transitions we use and where.
- `scripts/sweeps/ui-polish.test.ts`: no thin text, no `100vh` heights. Nothing in the code broke
  them, so there is no allow-list.
- The `koomerce-conventions` skill points to the list.

Changed from the posts: 60 fps, not 24; `dvh` stays for drawers and panels; hold to confirm never
replaces the dialog for a permanent delete; magnetic buttons, tilt and the filling heart are
storefront decoration only, never near payment.

No screen was changed. Existing screens have not been checked against the rules a script cannot test.
