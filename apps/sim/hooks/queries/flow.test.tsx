/**
 * @vitest-environment jsdom
 */

import { act, type ReactNode } from 'react'
import {
  apiClientRequestMock,
  apiClientRequestMockFns,
} from '@sim/testing/mocks/api-client-request.mock'
import { sleep } from '@sim/utils/helpers'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/client/request', () => apiClientRequestMock)

import { useFlowWorkspaceSummary } from '@/hooks/queries/flow'

const mockRequestJson = apiClientRequestMockFns.mockRequestJson

function renderHookWithClient<T>(useHook: () => T) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const container = document.createElement('div')
  const root: Root = createRoot(container)
  let latest: T

  function Probe() {
    latest = useHook()
    return null
  }

  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }

  const render = () =>
    act(() => {
      root.render(
        <Wrapper>
          <Probe />
        </Wrapper>
      )
    })

  render()

  return {
    result: () => latest,
    rerender: render,
    unmount: () => {
      act(() => root.unmount())
      queryClient.clear()
    },
  }
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
      await sleep(1)
    }
  })
}

afterEach(() => {
  mockRequestJson.mockReset()
})

describe('useFlowWorkspaceSummary', () => {
  it('cancels the stale workspace request and never exposes its result after a switch', async () => {
    let workspaceId = 'workspace-a'
    const userId = 'user-1'
    let firstSignal: AbortSignal | undefined
    let resolveFirst: ((value: unknown) => void) | undefined

    mockRequestJson.mockImplementation((_contract, input) => {
      if (input.params.workspaceId === 'workspace-a') {
        firstSignal = input.signal
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      }
      return Promise.resolve({
        workspaceId: 'workspace-b',
        flowTenantId: null,
        status: 'unconfigured',
      })
    })

    const hook = renderHookWithClient(() => useFlowWorkspaceSummary(workspaceId, userId))
    await flush()

    workspaceId = 'workspace-b'
    hook.rerender()
    await flush()

    expect(firstSignal?.aborted).toBe(true)
    expect(hook.result().data).toEqual({
      workspaceId: 'workspace-b',
      flowTenantId: null,
      status: 'unconfigured',
    })

    resolveFirst?.({
      workspaceId: 'workspace-a',
      flowTenantId: '12345678-1234-4234-8234-123456789abc',
      status: 'ready',
    })
    await flush()

    expect(hook.result().data?.workspaceId).toBe('workspace-b')
    hook.unmount()
  })

  it('does not reuse one operator session summary for another user', async () => {
    const workspaceId = 'workspace-a'
    let userId = 'user-1'
    let call = 0

    mockRequestJson.mockImplementation(async () => {
      call++
      return {
        workspaceId,
        flowTenantId:
          call === 1
            ? '11111111-1111-4111-8111-111111111111'
            : '22222222-2222-4222-8222-222222222222',
        status: 'ready',
      }
    })

    const hook = renderHookWithClient(() => useFlowWorkspaceSummary(workspaceId, userId))
    await flush()
    expect(hook.result().data?.flowTenantId).toBe('11111111-1111-4111-8111-111111111111')

    userId = 'user-2'
    hook.rerender()
    expect(hook.result().data).toBeUndefined()
    await flush()

    expect(hook.result().data?.flowTenantId).toBe('22222222-2222-4222-8222-222222222222')
    expect(mockRequestJson).toHaveBeenCalledTimes(2)
    hook.unmount()
  })
})
