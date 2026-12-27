import { loadEnv } from '@commerce/config'
import {
  renderEmail,
  sampleTemplateDataByTemplate,
  TEMPLATE_IDS,
  TEMPLATE_NAMES,
} from '@commerce/notifications'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { protectedProcedure } from '../procedures'

/** Development only, like the Next `/dev/emails` pages: production answers "not found". */
const devOnly = protectedProcedure.use(({ next }) => {
  if (process.env.NODE_ENV === 'production') throw new ORPCError('NOT_FOUND')
  return next()
})

/** Email previews for the browser-only admin: every template, rendered with sample data. */
export const devEmailsRouter = {
  list: devOnly.handler(() => TEMPLATE_IDS.map((id) => ({ id, name: TEMPLATE_NAMES[id] }))),

  render: devOnly.input(z.object({ template: z.string().max(100) })).handler(async ({ input }) => {
    const id = TEMPLATE_IDS.find((t) => t === input.template)
    if (!id) throw new ORPCError('NOT_FOUND')
    // The local storefront hosts the email icons (public/email), so the preview loads them.
    const shopUrl = new URL(loadEnv(process.env).STOREFRONT_URL).origin
    // Sample data from the package's main entry: `/testing` pulls in vitest and breaks the server.
    const sample = sampleTemplateDataByTemplate[id]
    const data = { ...sample, brand: { ...sample.brand, shopUrl } }
    const email = await renderEmail(id, data)
    return {
      id,
      name: TEMPLATE_NAMES[id],
      subject: email.subject,
      html: email.html,
      text: email.text,
    }
  }),
}
