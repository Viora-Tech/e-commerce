/**
 * `@orpc/server` for the SPA: server pages only use it to recognise an API error, and in the
 * browser that error comes from the oRPC client, so its class is the one they compare against.
 */
export { ORPCError } from '@orpc/client'
