import { Suspense } from 'react'
import type { Metadata } from 'next'
import FlowUsageLoading from '@/app/workspace/[workspaceId]/flow/usage/loading'
import { FlowUsage } from '@/app/workspace/[workspaceId]/flow/usage/usage'

export const metadata: Metadata = { title: 'Flow Usage', robots: { index: false } }

interface FlowUsagePageProps {
  params: Promise<{ workspaceId: string }>
}

export default async function FlowUsagePage({ params }: FlowUsagePageProps) {
  const { workspaceId } = await params
  const initialNow = new Date().toISOString().replace(/\.(\d{3})Z$/, '.$1000Z')

  return (
    <Suspense fallback={<FlowUsageLoading />}>
      <FlowUsage workspaceId={workspaceId} initialNow={initialNow} />
    </Suspense>
  )
}
