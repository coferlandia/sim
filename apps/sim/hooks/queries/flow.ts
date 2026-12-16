import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { requestJson } from '@/lib/api/client/request'
import {
  initializeFlowWorkspaceContract,
  readFlowWorkspaceSummaryContract,
} from '@/lib/api/contracts/flow'

const FLOW_SUMMARY_STALE_TIME = 30_000

const flowKeys = {
  all: ['flow'] as const,
  initialize: (workspaceId: string, userId: string | undefined) =>
    [...flowKeys.all, 'workspace-initialize', workspaceId, userId ?? 'signed-out'] as const,
  summary: (workspaceId: string, userId: string | undefined) =>
    [...flowKeys.all, 'workspace-summary', workspaceId, userId ?? 'signed-out'] as const,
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

export function useInitializeFlowWorkspace(workspaceId: string, userId: string | undefined) {
  const queryClient = useQueryClient()
  const mutationKey = flowKeys.initialize(workspaceId, userId)
  const mutation = useMutation({
    mutationKey,
    retry: false,
    mutationFn: (scope: { workspaceId: string; userId: string }) =>
      requestJson(initializeFlowWorkspaceContract, {
        params: { workspaceId: scope.workspaceId },
        query: {},
        body: {},
      }),
    async onSettled(_data, _error, scope) {
      const queryKey = flowKeys.summary(scope.workspaceId, scope.userId)
      // A timeout may have lost only the response, not the committed binding.
      // Reconcile from the authoritative read, never from optimistic state.
      await queryClient.cancelQueries({ queryKey, exact: true })
      await queryClient.invalidateQueries({ queryKey, exact: true })
    },
  })
  const isCurrent =
    mutation.variables?.workspaceId === workspaceId && mutation.variables?.userId === userId

  return {
    initialize() {
      if (!workspaceId || !userId || queryClient.isMutating({ mutationKey, exact: true })) return
      mutation.mutate({ workspaceId, userId })
    },
    isPending: isCurrent && mutation.isPending,
    error: isCurrent ? mutation.error : null,
    reset: mutation.reset,
  }
}
