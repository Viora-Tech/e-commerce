/**
 * Stand-in for the `server-only` package. In Next it throws when a server module lands in the
 * browser bundle; the SPA has no server bundle, so a module that imports it and still gets here
 * is a bug to fix at the import (the build output names it), not something to hide.
 */
export {}
