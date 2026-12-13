import type { Metadata } from 'next'
import { ConversationInspector } from '@/app/workspace/[workspaceId]/flow/conversations/conversation-inspector'

export const metadata: Metadata = {
  title: 'Flow Conversations',
  robots: { index: false },
}

interface FlowConversationsPageProps {
  params: Promise<{ workspaceId: string }>
}

export default async function FlowConversationsPage({ params }: FlowConversationsPageProps) {
  const { workspaceId } = await params
  return <ConversationInspector workspaceId={workspaceId} />
}
