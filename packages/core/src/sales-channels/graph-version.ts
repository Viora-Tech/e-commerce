/** SOURCE OF TRUTH: Meta Graph API version — WHAT: the one version string every Meta call uses / WHY: import-free, so apps (Social posting) and their tests can read it without loading core */

/**
 * The Graph API version every Meta call uses. v26.0 is the newest (29 Jul 2026); v21.0, which
 * this used before, stops on 21 Jan 2027 (developers.facebook.com/docs/graph-api/changelog/versions).
 */
export const META_GRAPH_VERSION = 'v26.0'
