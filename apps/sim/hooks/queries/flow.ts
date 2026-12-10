import { useQuery } from '@tanstack/react-query'
import { requestJson } from '@/lib/api/client/request'
import { readFlowWorkspaceSummaryContract } from '@/lib/api/contracts/flow'

const FLOW_SUMMARY_STALE_TIME = 30_000

const flowKeys = {
  summary: (workspaceId: string, userId: string | undefined) =>
    ['flow', 'workspace-summary', workspaceId, userId ?? 'signed-out'] as const,
}

export function useFlowWorkspaceSummary(workspaceId: string, userId: string | undefined) {
  return useQuery({
    queryKey: flowKeys.summary(workspaceId, userId),
    queryFn: ({ signal }) =>
      requestJson(readFlowWorkspaceSummaryContract, {
        params: { workspaceId },
        query: {},
        signal,
      }),
    enabled: Boolean(workspaceId && userId),
    staleTime: FLOW_SUMMARY_STALE_TIME,
    retry: false,
  })
}
