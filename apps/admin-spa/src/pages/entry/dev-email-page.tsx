import { useLoaderData } from '@tanstack/react-router'
import Link from '@/components/layout/link'

/** The Next `/dev/emails/[template]` page, from `devEmails.render`. */
export default function DevEmailPage() {
  // Hooks
  const email = useLoaderData({ from: '/_admin/dev/emails/$template' })

  // Render logic
  return (
    <div className="mx-auto flex max-w-[48rem] flex-col gap-4 p-8">
      <Link href="/dev/emails" className="text-body text-muted-foreground hover:underline">
        ← All templates
      </Link>
      <div>
        <h1 className="text-xl font-semibold">{email.name}</h1>
        <p className="text-body text-muted-foreground">Subject: {email.subject}</p>
      </div>
      <iframe
        title={`${email.id} preview`}
        srcDoc={email.html}
        className="h-[42rem] w-full rounded-lg border border-border bg-white"
      />
      <details className="rounded-lg border border-border p-4">
        <summary className="cursor-pointer text-body font-medium">Plain text version</summary>
        <pre className="mt-3 whitespace-pre-wrap text-period text-muted-foreground">
          {email.text}
        </pre>
      </details>
    </div>
  )
}
