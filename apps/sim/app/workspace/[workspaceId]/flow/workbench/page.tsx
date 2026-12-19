import type { Metadata } from 'next'
import { Workbench } from '@/app/workspace/[workspaceId]/flow/workbench/workbench'

export const metadata: Metadata = { title: 'Flow Workbench', robots: { index: false } }

interface WorkbenchPageProps {
  params: Promise<{ workspaceId: string }>
}

export default async function WorkbenchPage({ params }: WorkbenchPageProps) {
  const { workspaceId } = await params
  return <Workbench workspaceId={workspaceId} />
}
