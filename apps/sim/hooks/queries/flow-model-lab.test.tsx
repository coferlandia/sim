/**
 * @vitest-environment jsdom
 */

import { act } from 'react'
import { flushMacrotask } from '@sim/testing'
import {
  apiClientRequestMock,
  apiClientRequestMockFns,
} from '@sim/testing/mocks/api-client-request.mock'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/client/request', () => apiClientRequestMock)

import { useFlowModelLabSnapshot } from '@/hooks/queries/flow-model-lab'

const mockRequest = apiClientRequestMockFns.mockRequestJson

afterEach(() => mockRequest.mockReset())

describe('Model Lab snapshot ownership', () => {
  it('cancels stale reads on session changes, conceals stale results, and denies cached data after error', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const root = createRoot(document.createElement('div'))
    const capabilityDefinitionId = '11111111-1111-4111-8111-111111111111'
    let sessionId = 'session-a'
    let userId: string | undefined = 'user-a'
    let staleSignal: AbortSignal | undefined
    let resolveStale: ((value: unknown) => void) | undefined
    let latest: ReturnType<typeof useFlowModelLabSnapshot> | undefined
    const snapshot = {
      capability: {
        capability_definition_id: capabilityDefinitionId,
        key: 'fixture',
        name: 'Current',
        version: 1,
        required_model_features: [],
      },
      scope: { type: 'system', tenant_id: null, workflow_id: null },
      profiles: [],
      explicit_route: null,
      effective_route: null,
      history: [],
    }
    mockRequest
      .mockImplementationOnce((_contract, input) => {
        staleSignal = input.signal
        return new Promise((resolve) => {
          resolveStale = resolve
        })
      })
      .mockResolvedValueOnce(snapshot)
      .mockRejectedValueOnce(new Error('denied'))

    function requireLatest() {
      if (!latest) throw new Error('Model Lab snapshot probe has not rendered')
      return latest
    }
    function Probe() {
      latest = useFlowModelLabSnapshot({ userId, sessionId, capabilityDefinitionId })
      return null
    }
    function render() {
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <Probe />
          </QueryClientProvider>
        )
      )
    }
    async function flush() {
      await act(async () => {
        await flushMacrotask()
        await flushMacrotask()
      })
    }
    try {
      render()
      await flush()
      sessionId = 'session-b'
      render()
      expect(requireLatest().data).toBeUndefined()
      await flush()
      expect(staleSignal?.aborted).toBe(true)
      expect(requireLatest().data).toEqual(snapshot)
      resolveStale?.({ ...snapshot, capability: { ...snapshot.capability, name: 'Stale' } })
      await flush()
      expect(requireLatest().data).toEqual(snapshot)
      await act(async () => {
        await requireLatest().refetch()
      })
      await flush()
      expect(requireLatest().data).toBeUndefined()
      userId = undefined
      render()
      expect(requireLatest().data).toBeUndefined()
      expect(mockRequest).toHaveBeenCalledTimes(3)
    } finally {
      act(() => root.unmount())
      client.clear()
    }
  })
})
