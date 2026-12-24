import { useRouterState } from '@tanstack/solid-router'

/** A page this Solid trial has no screen for yet: one link to it in today's admin. */
export default function NotPorted() {
  const path = useRouterState({ select: (s) => s.location.href })
  return (
    <div class="flex flex-col items-start gap-3 px-6 py-8">
      <h1 class="text-page-title">Not in the Solid admin yet</h1>
      <p class="text-body text-muted-foreground">Only Orders is ported for the comparison.</p>
      <a class="text-body font-medium underline" href={`http://localhost:3200${path()}`}>
        Open this page in today's admin
      </a>
    </div>
  )
}
