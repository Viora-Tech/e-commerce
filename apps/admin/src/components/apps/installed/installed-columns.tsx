import { APP_ICONS, APP_LOGOS } from '@commerce/core/app-logos'
import { appIcon } from '@/apps/app-icons'
import { appTileTone } from '@/apps/app-tile'
import AppLogo from '@/components/apps/app-logo'
import IconBadge from '@/components/layout/icon-badge'
import RelativeTime from '@/components/layout/relative-time'
import StatusChip from '@/components/layout/status-chip'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { installedAppsContent } from '@/data/installed-apps'
import { STATUS_TONE } from '@/lib/app-access'
import type { AppSummary } from '@/lib/app-summary'

type Copy = typeof installedAppsContent

const TWO_LINES = 'flex min-w-0 flex-col'
const MAIN = 'truncate text-body text-foreground'
const SUB = 'truncate text-caption text-muted-foreground'

/** "Issued invoice INV-2041" over "12 min ago"; a connection that never connected says so. */
function activityCell(app: AppSummary, copy: Copy) {
  if (app.status === 'needsSetup' && !app.lastActivityAt) {
    return (
      <div className={TWO_LINES}>
        <span className={MAIN}>{copy.activity.notConnected}</span>
        <span className={SUB}>—</span>
      </div>
    )
  }
  if (!app.lastActivityAt) return <span className={SUB}>{copy.activity.none}</span>
  return (
    <div className={TWO_LINES}>
      <span className={MAIN}>{app.problem ?? app.lastActivity ?? copy.activity.generic}</span>
      <RelativeTime value={app.lastActivityAt} className={SUB} />
    </div>
  )
}

/**
 * Columns of the Apps list, as Shopify's Settings › Apps: the app (icon, name, maker, plus a
 * Needs setup or Error chip) and its last activity. What it can access and when it was installed
 * are in View details (the permissions dialog).
 */
export function installedColumns(
  copy: Copy,
  byline: (app: AppSummary) => string,
): ResourceColumnSpec<AppSummary>[] {
  return [
    {
      id: 'app',
      title: copy.columns.app,
      sortValue: (a) => a.name.toLowerCase(),
      sortLabels: { asc: copy.sort.az, desc: copy.sort.za, first: 'asc' },
      hideable: false,
      className: 'min-w-[17rem]',
      render: (a) => (
        <div className="flex min-w-0 items-center gap-3">
          {APP_ICONS[a.id] || APP_LOGOS[a.id] ? (
            <AppLogo id={a.id} icon={a.admin.icon} size={44} className="size-9 rounded-lg" />
          ) : (
            <IconBadge icon={appIcon(a.admin.icon)} tone={appTileTone(a.id, a.category)} />
          )}
          <div className={TWO_LINES}>
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={MAIN}>{a.name}</span>
              {a.status === 'needsSetup' || a.status === 'error' ? (
                <StatusChip tone={STATUS_TONE[a.status]} className="h-4.5 shrink-0 text-period">
                  {copy.status[a.status]}
                </StatusChip>
              ) : null}
              {a.switchedOff ? (
                <StatusChip className="h-4.5 shrink-0 text-period">{copy.off}</StatusChip>
              ) : null}
              {a.tested ? null : (
                <StatusChip tone="attention" className="h-4.5 shrink-0 text-period">
                  {copy.untested}
                </StatusChip>
              )}
            </span>
            <span className={SUB}>{byline(a)}</span>
          </div>
        </div>
      ),
    },
    {
      id: 'activity',
      title: copy.columns.activity,
      className: 'w-[14.25rem]',
      render: (a) => activityCell(a, copy),
    },
  ]
}
