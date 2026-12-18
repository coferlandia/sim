import type { Metadata } from 'next'
import { FlowWorkspaceSummary } from '@/app/workspace/[workspaceId]/flow/flow-workspace-summary'

export const metadata: Metadata = { title: 'Flow', robots: { index: false } }

interface FlowPageProps {
  params: Promise<{ workspaceId: string }>
}

export default async function FlowPage({ params }: FlowPageProps) {
  const { workspaceId } = await params
  return <FlowWorkspaceSummary workspaceId={workspaceId} />
}
