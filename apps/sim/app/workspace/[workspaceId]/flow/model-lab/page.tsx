import type { Metadata } from 'next'
import { ModelLab } from '@/app/workspace/[workspaceId]/flow/model-lab/model-lab'

export const metadata: Metadata = {
  title: 'Flow Model Lab',
  robots: { index: false },
}

export default async function FlowModelLabPage({
  params,
}: {
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params
  return <ModelLab workspaceId={workspaceId} />
}
