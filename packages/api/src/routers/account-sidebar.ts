/** SOURCE OF TRUTH: Account, sidebar pins — WHAT: which app and sales channel rows this member keeps in the admin sidebar / WHY: pins follow the person to any computer, so they live on their own staff row, never in the browser */
import { z } from 'zod'
import { storeProcedure } from '../procedures'
import {
  loadSidebarPins,
  SIDEBAR_PIN_KEY_MAX,
  SIDEBAR_PINS_MAX,
  saveSidebarPins,
} from '../services/sidebar-pins.service'

export const accountSidebarProcedures = {
  /** Sidebar pins: the app and sales channel rows this member keeps in the sidebar (null: never set, so the defaults show). */
  sidebarPins: storeProcedure.handler(({ context }) =>
    loadSidebarPins(context.tx, context.scope.storeId, context.scope.userId),
  ),

  /** Sidebar pins, save: replaces this member's pinned rows (Pin or Unpin on a sidebar row). */
  setSidebarPins: storeProcedure
    .input(
      z.object({
        pins: z.array(z.string().min(1).max(SIDEBAR_PIN_KEY_MAX)).max(SIDEBAR_PINS_MAX),
      }),
    )
    .handler(({ context, input }) =>
      saveSidebarPins(context.tx, context.scope.storeId, context.scope.userId, input.pins),
    ),
}
