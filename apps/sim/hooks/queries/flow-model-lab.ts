import { useMutation, useQuery } from '@tanstack/react-query'
import { requestJson } from '@/lib/api/client/request'
import {
  readFlowModelLabCapabilitiesContract,
  readFlowModelLabSnapshotContract,
  rollbackFlowModelLabContract,
  saveFlowModelLabContract,
} from '@/lib/api/contracts/flow'
import type { FlowModelLabRollbackInput, FlowModelLabSaveInput } from '@/lib/flow/contracts'

interface Identity {
  userId: string | undefined
  sessionId: string | undefined
}

interface SnapshotIdentity extends Identity {
  capabilityDefinitionId: string | undefined
}

export const flowModelLabKeys = {
  all: ['flow', 'model-lab'] as const,
  capabilities: ({ userId, sessionId }: Identity) =>
    [...flowModelLabKeys.all, userId, sessionId, 'capabilities'] as const,
  snapshot: ({ userId, sessionId, capabilityDefinitionId }: SnapshotIdentity) =>
    [...flowModelLabKeys.all, userId, sessionId, 'snapshot', capabilityDefinitionId] as const,
}

function conceal<T extends { data: unknown; isFetching: boolean; isError: boolean }>(
  query: T,
  enabled: boolean
) {
  return !enabled || query.isFetching || query.isError ? { ...query, data: undefined } : query
}

export function useFlowModelLabCapabilities(identity: Identity) {
  const enabled = Boolean(identity.userId && identity.sessionId)
  const query = useQuery({
    queryKey: flowModelLabKeys.capabilities(identity),
    queryFn: ({ signal }) =>
      requestJson(readFlowModelLabCapabilitiesContract, {
        params: {},
        query: {},
        body: {},
        signal,
      }),
    enabled,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
  return conceal(query, enabled)
}

export function useFlowModelLabSnapshot(identity: SnapshotIdentity) {
  const enabled = Boolean(identity.userId && identity.sessionId && identity.capabilityDefinitionId)
  const query = useQuery({
    queryKey: flowModelLabKeys.snapshot(identity),
    queryFn: ({ signal }) =>
      requestJson(readFlowModelLabSnapshotContract, {
        params: {},
        query: {},
        body: { capabilityDefinitionId: identity.capabilityDefinitionId as string },
        signal,
      }),
    enabled,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
  return conceal(query, enabled)
}

type ModelLabMutation =
  | { kind: 'save'; body: FlowModelLabSaveInput }
  | { kind: 'rollback'; body: FlowModelLabRollbackInput }

export function useFlowModelLabMutation() {
  return useMutation({
    retry: false,
    mutationFn: async (mutation: ModelLabMutation) => {
      if (mutation.kind === 'save') {
        return requestJson(saveFlowModelLabContract, { params: {}, query: {}, body: mutation.body })
      }
      return requestJson(rollbackFlowModelLabContract, {
        params: {},
        query: {},
        body: mutation.body,
      })
    },
  })
}
