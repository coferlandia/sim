import { useCallback, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { requestJson } from '@/lib/api/client/request'
import {
  initializeFlowWorkspaceContract,
  readFlowWorkspaceSummaryContract,
  readFlowUsageSummaryContract,
  runFlowBlaWorkbenchContract,
} from '@/lib/api/contracts/flow'
import type { FlowBlaWorkbenchInput, FlowUsageSummaryInput } from '@/lib/flow/contracts'

const FLOW_SUMMARY_STALE_TIME = 30_000

const flowKeys = {
  all: ['flow'] as const,
  initialize: (workspaceId: string, userId: string | undefined) =>
    [...flowKeys.all, 'workspace-initialize', workspaceId, userId ?? 'signed-out'] as const,
  summary: (workspaceId: string, userId: string | undefined) =>
    [...flowKeys.all, 'workspace-summary', workspaceId, userId ?? 'signed-out'] as const,
}

const flowUsageKeys = {
  all: ['flow', 'usage-summary'] as const,
  summary: (
    workspaceId: string,
    userId: string | undefined,
    input: FlowUsageSummaryInput
  ) =>
    [
      ...flowUsageKeys.all,
      workspaceId,
      userId ?? 'signed-out',
      input.fromAt,
      input.toAt,
      input.provider ?? '',
      input.model ?? '',
      input.workflowId ?? '',
    ] as const,
}

export function useFlowUsageSummary(
  workspaceId: string,
  userId: string | undefined,
  input: FlowUsageSummaryInput,
  enabled = true
) {
  const queryEnabled = enabled && Boolean(workspaceId && userId)
  return useQuery({
    queryKey: flowUsageKeys.summary(workspaceId, userId, input),
    queryFn: ({ signal }) =>
      requestJson(readFlowUsageSummaryContract, {
        params: { workspaceId },
        query: {},
        body: input,
        signal,
      }),
    enabled: queryEnabled,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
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

const WORKBENCH_INPUT: FlowBlaWorkbenchInput = {
  fixtureId: 'product-demo',
  expectedCorpusSemanticHash: 'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6',
  mode: 'scripted',
}

export function useFlowBlaWorkbench(workspaceId: string, userId: string | undefined) {
  const queryClient = useQueryClient()
  const mutationKey = useMemo(
    () => ['flow', 'bla-workbench', workspaceId, userId ?? 'signed-out'] as const,
    [workspaceId, userId]
  )
  const mutation = useMutation({
    mutationKey,
    retry: false,
    mutationFn: () =>
      requestJson(runFlowBlaWorkbenchContract, {
        params: { workspaceId },
        query: {},
        body: WORKBENCH_INPUT,
      }),
  })

  const run = useCallback(() => {
    if (!workspaceId || !userId || queryClient.isMutating({ mutationKey, exact: true })) return
    mutation.mutate()
  }, [workspaceId, userId, queryClient, mutationKey, mutation.mutate])
  const reset = useCallback(() => mutation.reset(), [mutation.reset])

  return {
    result: mutation.data,
    error: mutation.error,
    isPending: mutation.isPending,
    run,
    reset,
  }
}
