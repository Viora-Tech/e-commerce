import { useLoaderData } from '@tanstack/react-router'
import Link from '@/components/layout/link'

/** The Next `/dev/emails` page's list, from `devEmails.list`. */
export default function DevEmailsPage() {
  // Hooks
  const templates = useLoaderData({ from: '/_admin/dev/emails/' })

  // Render logic
  return (
    <div className="mx-auto max-w-[40rem] p-8">
      <h1 className="mb-1 text-xl font-semibold">Email previews</h1>
      <p className="mb-6 text-body text-muted-foreground">
        Rendered with sample data, straight from @commerce/notifications. Not linked from production
        navigation.
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {templates.map((t) => (
          <li key={t.id}>
            <Link
              href={`/dev/emails/${t.id}`}
              className="flex items-center justify-between px-4 py-3 text-body hover:bg-muted"
            >
              <span>{t.name}</span>
              <span className="text-muted-foreground">{t.id}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
