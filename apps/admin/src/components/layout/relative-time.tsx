import { isValidDate } from '@commerce/dates'
import { formatDateTime, formatWhen } from '@/lib/format-date'

type RelativeTimeProps = {
  value: Date | string
  className?: string
}

/** "Today, 9:15 pm" / "Yesterday, 4:02 pm" / "3 days ago" / "12 Sept", full date and time on hover. */
export default function RelativeTime({ value, className }: RelativeTimeProps) {
  const at = new Date(value)
  return (
    <time
      // An unreadable value renders "—", never throws `toISOString`'s "Invalid time value".
      dateTime={isValidDate(at) ? at.toISOString() : undefined}
      title={formatDateTime(value)}
      className={className}
    >
      {formatWhen(value)}
    </time>
  )
}
