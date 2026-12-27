import { createHash } from 'node:crypto'
import { loadEnv, merchantGoogleSignIn, reviewerSignIn } from '@commerce/config'
import { base } from '../procedures'

/**
 * The login page's switches, for the browser-only admin (the Next page reads the env itself).
 * Public on purpose: the page is shown signed out. Never a key: whether Google sign-in is set
 * up, and only a SHA-256 of the app-store reviewer's address (the form spots it without
 * learning it), exactly what the Next login page already sends to the browser.
 */
export const signInPageRouter = {
  options: base.handler(() => {
    const env = loadEnv(process.env)
    const reviewer = reviewerSignIn(env)
    return {
      google: merchantGoogleSignIn(env) !== null,
      reviewerHash: reviewer ? createHash('sha256').update(reviewer.email).digest('hex') : null,
    }
  }),
}
