import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/ai/loading'
import AiSettings from '@/components/settings/ai-settings'
import { aiContent } from '@/data/ai'
import { getCopy } from '@/lib/copy-server'

export const Route = createFileRoute('/_admin/settings/ai/')({
  loader: async () => ({ title: await getCopy(aiContent).then((c) => c.settings.title) }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? aiContent.settings.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(AiSettings),
})
