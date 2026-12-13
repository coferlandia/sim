import { useQuery } from '@tanstack/react-query'
import { requestJson } from '@/lib/api/client/request'
import {
  readFlowConversationDetailContract,
  readFlowConversationListContract,
  readFlowConversationTurnsContract,
} from '@/lib/api/contracts/flow'
import type { FlowDialogueCursor, FlowTurnCursor } from '@/lib/flow/contracts'

export const FLOW_CONVERSATION_STALE_TIME = 0
export const FLOW_CONVERSATION_PAGE_SIZE = 50

export const flowConversationKeys = {
  all: ['flow', 'conversations'] as const,
  lists: () => [...flowConversationKeys.all, 'list'] as const,
  list: (
    workspaceId: string,
    userId: string | undefined,
    limit: number,
    before: FlowDialogueCursor | null
  ) =>
    [
      ...flowConversationKeys.lists(),
      workspaceId,
      userId ?? 'signed-out',
      limit,
      before,
    ] as const,
  details: () => [...flowConversationKeys.all, 'detail'] as const,
  detail: (workspaceId: string, userId: string | undefined, dialogueId: string | null) =>
    [...flowConversationKeys.details(), workspaceId, userId ?? 'signed-out', dialogueId] as const,
  turns: () => [...flowConversationKeys.all, 'turns'] as const,
  turnPage: (
    workspaceId: string,
    userId: string | undefined,
    dialogueId: string | null,
    limit: number,
    after: FlowTurnCursor | null
  ) =>
    [
      ...flowConversationKeys.turns(),
      workspaceId,
      userId ?? 'signed-out',
      dialogueId,
      limit,
      after,
    ] as const,
}

interface FlowConversationListQuery {
  workspaceId: string
  userId: string | undefined
  before: FlowDialogueCursor | null
  limit?: number
}

interface FlowConversationDetailQuery {
  workspaceId: string
  userId: string | undefined
  dialogueId: string | null
}

interface FlowConversationTurnsQuery extends FlowConversationDetailQuery {
  detailReady: boolean
  after: FlowTurnCursor | null
  limit?: number
}

function concealUnavailableData<T extends { data: unknown; isError: boolean; isFetching: boolean }>(
  query: T,
  enabled: boolean
) {
  return !enabled || query.isFetching || query.isError ? { ...query, data: undefined } : query
}

export function useFlowConversationList({
  workspaceId,
  userId,
  before,
  limit = FLOW_CONVERSATION_PAGE_SIZE,
}: FlowConversationListQuery) {
  const enabled = Boolean(workspaceId && userId)
  const query = useQuery({
    queryKey: flowConversationKeys.list(workspaceId, userId, limit, before),
    queryFn: ({ signal }) =>
      requestJson(readFlowConversationListContract, {
        params: { workspaceId },
        query: {},
        body: { limit, before },
        signal,
      }),
    enabled,
    staleTime: FLOW_CONVERSATION_STALE_TIME,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })

  return concealUnavailableData(query, enabled)
}

export function useFlowConversationDetail({
  workspaceId,
  userId,
  dialogueId,
}: FlowConversationDetailQuery) {
  const enabled = Boolean(workspaceId && userId && dialogueId)
  const query = useQuery({
    queryKey: flowConversationKeys.detail(workspaceId, userId, dialogueId),
    queryFn: ({ signal }) =>
      requestJson(readFlowConversationDetailContract, {
        params: { workspaceId },
        query: {},
        body: { dialogueId: dialogueId as string },
        signal,
      }),
    enabled,
    staleTime: FLOW_CONVERSATION_STALE_TIME,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })

  return concealUnavailableData(query, enabled)
}

export function useFlowConversationTurns({
  workspaceId,
  userId,
  dialogueId,
  detailReady,
  after,
  limit = FLOW_CONVERSATION_PAGE_SIZE,
}: FlowConversationTurnsQuery) {
  const enabled = Boolean(workspaceId && userId && dialogueId && detailReady)
  const query = useQuery({
    queryKey: flowConversationKeys.turnPage(workspaceId, userId, dialogueId, limit, after),
    queryFn: ({ signal }) =>
      requestJson(readFlowConversationTurnsContract, {
        params: { workspaceId },
        query: {},
        body: { dialogueId: dialogueId as string, limit, after },
        signal,
      }),
    enabled,
    staleTime: FLOW_CONVERSATION_STALE_TIME,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })

  return concealUnavailableData(query, enabled)
}
