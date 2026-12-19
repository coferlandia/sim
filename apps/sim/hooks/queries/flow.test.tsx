/**
 * @vitest-environment jsdom
 */

import { act, type ReactNode } from 'react'
import { flushMacrotask } from '@sim/testing'
import {
  apiClientRequestMock,
  apiClientRequestMockFns,
} from '@sim/testing/mocks/api-client-request.mock'
import { authClientMock, authClientMockFns } from '@sim/testing/mocks/auth-client.mock'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/client', () => authClientMock)
vi.mock('@/lib/api/client/request', () => apiClientRequestMock)

import { ApiClientError } from '@/lib/api/client/errors'
import { FlowWorkspaceSummary } from '@/app/workspace/[workspaceId]/flow/flow-workspace-summary'
import {
  useFlowBlaWorkbench,
  useFlowUsageSummary,
  useFlowWorkspaceSummary,
  useInitializeFlowWorkspace,
} from '@/hooks/queries/flow'

const mockRequestJson = apiClientRequestMockFns.mockRequestJson

function renderHookWithClient<T>(useHook: () => T, renderResult?: (value: T) => ReactNode) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const container = document.createElement('div')
  const root: Root = createRoot(container)
  let latest: T

  function Probe() {
    latest = useHook()
    return renderResult ? renderResult(latest) : null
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
    container,
    rerender: render,
    unmount: () => {
      act(() => root.unmount())
      queryClient.clear()
    },
  }
}

async function flush() {
  await act(async () => {
    await flushMacrotask()
    await flushMacrotask()
  })
}

afterEach(() => {
  mockRequestJson.mockReset()
  authClientMockFns.mockUseSession.mockReset()
})

describe('Flow Usage and Workbench session isolation', () => {
  it('reads Usage again on a session change without exposing the prior result', async () => {
    let userId = 'user-1'
    const input = { fromAt: '2026-12-01T00:00:00Z', toAt: '2026-12-02T00:00:00Z' }
    const ready = { workspaceId: 'workspace-a', status: 'ready' }
    const unconfigured = { workspaceId: 'workspace-a', status: 'unconfigured' }
    mockRequestJson.mockResolvedValueOnce(ready).mockResolvedValueOnce(unconfigured)
    const hook = renderHookWithClient(() => useFlowUsageSummary('workspace-a', userId, input))
    try {
      await flush()
      expect(hook.result().data).toEqual(ready)
      userId = 'user-2'
      hook.rerender()
      expect(hook.result().data).toBeUndefined()
      await flush()
      expect(hook.result().data).toEqual(unconfigured)
    } finally {
      hook.unmount()
    }
  })

  it('keeps a late Workbench result within the session that ran it', async () => {
    let userId = 'user-1'
    let resolveRun: ((result: unknown) => void) | undefined
    mockRequestJson.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRun = resolve
        })
    )
    const hook = renderHookWithClient(() => useFlowBlaWorkbench('workspace-a', userId))
    try {
      act(() => hook.result().run())
      await flush()
      expect(hook.result().isPending).toBe(true)
      userId = 'user-2'
      hook.rerender()
      await flush()
      expect(hook.result().isPending).toBe(false)
      resolveRun?.({ workspaceId: 'workspace-a', noEffect: true })
      await flush()
      expect(hook.result().result).toBeUndefined()
    } finally {
      hook.unmount()
    }
  })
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

describe('useInitializeFlowWorkspace', () => {
  it('initializes explicitly and refreshes only the confirmed workspace summary', async () => {
    const workspaceId = 'workspace-a'
    const userId = 'user-1'
    const unconfigured = { workspaceId, flowTenantId: null, status: 'unconfigured' }
    const ready = {
      workspaceId,
      flowTenantId: '12345678-1234-4234-8234-123456789abc',
      status: 'ready',
    }
    let resolveMutation: ((value: unknown) => void) | undefined
    let initialized = false
    mockRequestJson.mockImplementation((contract, input) => {
      if (contract.method === 'POST') {
        expect(input.params).toEqual({ workspaceId })
        expect(input.body).toEqual({})
        return new Promise((resolve) => {
          resolveMutation = resolve
        })
      }
      return Promise.resolve(initialized ? ready : unconfigured)
    })

    const hook = renderHookWithClient(() => ({
      summary: useFlowWorkspaceSummary(workspaceId, userId),
      initialization: useInitializeFlowWorkspace(workspaceId, userId),
    }))
    await flush()
    expect(hook.result().summary.data).toEqual(unconfigured)
    expect(mockRequestJson).toHaveBeenCalledTimes(1)
    act(() => hook.result().initialization.initialize())
    await flush()
    expect(hook.result().initialization.isPending).toBe(true)
    expect(hook.result().summary.data).toEqual(unconfigured)
    act(() => hook.result().initialization.initialize())
    await flush()
    expect(mockRequestJson).toHaveBeenCalledTimes(2)
    initialized = true
    resolveMutation?.(ready)
    await flush()
    expect(hook.result().summary.data).toEqual(ready)
    expect(hook.result().initialization.isPending).toBe(false)
    hook.unmount()
  })

  it('does not expose a pending initialization or its completion to another user or workspace', async () => {
    let workspaceId = 'workspace-a'
    let userId = 'user-1'
    let resolveMutation: ((value: unknown) => void) | undefined

    mockRequestJson.mockImplementation((contract, input) => {
      if (contract.method === 'POST') {
        return new Promise((resolve) => {
          resolveMutation = resolve
        })
      }
      return Promise.resolve({
        workspaceId: input.params.workspaceId,
        flowTenantId: null,
        status: 'unconfigured',
      })
    })

    const hook = renderHookWithClient(() => ({
      summary: useFlowWorkspaceSummary(workspaceId, userId),
      initialization: useInitializeFlowWorkspace(workspaceId, userId),
    }))
    await flush()
    act(() => hook.result().initialization.initialize())
    await flush()
    expect(hook.result().initialization.isPending).toBe(true)

    userId = 'user-2'
    hook.rerender()
    await flush()
    expect(hook.result().initialization.isPending).toBe(false)
    workspaceId = 'workspace-b'
    hook.rerender()
    await flush()
    resolveMutation?.({
      workspaceId: 'workspace-a',
      flowTenantId: '12345678-1234-4234-8234-123456789abc',
      status: 'ready',
    })
    await flush()
    expect(hook.result().summary.data).toEqual({
      workspaceId: 'workspace-b',
      flowTenantId: null,
      status: 'unconfigured',
    })
    expect(hook.result().initialization.error).toBeNull()
    hook.unmount()
  })
})

describe('Flow workspace initialization recovery', () => {
  const workspaceId = 'workspace-a'
  const unconfigured = { workspaceId, flowTenantId: null, status: 'unconfigured' }
  const ready = {
    workspaceId,
    flowTenantId: '12345678-1234-4234-8234-123456789abc',
    status: 'ready',
  }

  function failure(status: number) {
    return new ApiClientError({ status, message: 'Flow unavailable', body: null })
  }

  function renderFlowPage() {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: 'user-1' } } })
    return renderHookWithClient(
      () => null,
      () => <FlowWorkspaceSummary workspaceId={workspaceId} />
    )
  }

  function button(container: HTMLElement, label: string) {
    return Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === label
    )
  }

  function click(container: HTMLElement, label: string) {
    const element = button(container, label)
    expect(element).toBeDefined()
    expect(element?.disabled).toBe(false)
    act(() => element?.click())
  }

  it('requires reconciliation after 409 and never posts again while conflict persists', async () => {
    let posts = 0
    mockRequestJson.mockImplementation(async (contract) => {
      if (contract.method === 'POST') {
        posts++
        throw failure(409)
      }
      if (posts) throw failure(409)
      return unconfigured
    })
    const page = renderFlowPage()
    await flush()
    click(page.container, 'Initialize Flow')
    await flush()
    expect(button(page.container, 'Initialize Flow')).toBeUndefined()
    click(page.container, 'Retry')
    await flush()
    expect(button(page.container, 'Initialize Flow')).toBeUndefined()
    expect(posts).toBe(1)
    page.unmount()
  })

  it('recovers a committed binding after a lost 503 response without another POST', async () => {
    let posts = 0
    mockRequestJson.mockImplementation(async (contract) => {
      if (contract.method === 'POST') {
        posts++
        throw failure(503)
      }
      return posts ? ready : unconfigured
    })
    const page = renderFlowPage()
    await flush()
    expect(page.container.textContent).not.toContain(ready.flowTenantId)
    click(page.container, 'Initialize Flow')
    await flush()
    expect(page.container.textContent).toContain(ready.flowTenantId)
    expect(button(page.container, 'Initialize Flow')).toBeUndefined()
    expect(
      page.container.querySelector('a[href="/workspace/workspace-a/flow/conversations"]')
        ?.textContent
    ).toBe('Conversations')
    expect(posts).toBe(1)
    page.unmount()
  })

  it('allows explicit retry only after checking authoritative unconfigured status', async () => {
    let posts = 0
    let reads = 0
    let resolveCheck: ((value: unknown) => void) | undefined
    mockRequestJson.mockImplementation((contract) => {
      if (contract.method === 'POST') {
        posts++
        return posts === 1 ? Promise.reject(failure(503)) : Promise.resolve(ready)
      }
      reads++
      if (reads === 3) {
        return new Promise((resolve) => {
          resolveCheck = resolve
        })
      }
      return Promise.resolve(posts === 2 ? ready : unconfigured)
    })
    const page = renderFlowPage()
    await flush()
    click(page.container, 'Initialize Flow')
    await flush()
    expect(button(page.container, 'Initialize Flow')).toBeUndefined()
    click(page.container, 'Check status')
    await flush()
    expect(posts).toBe(1)
    expect(button(page.container, 'Initialize Flow')?.disabled).toBe(true)
    resolveCheck?.(unconfigured)
    await flush()
    click(page.container, 'Initialize Flow')
    await flush()
    expect(posts).toBe(2)
    expect(page.container.textContent).toContain(ready.flowTenantId)
    page.unmount()
  })

  it('cancels a stale summary read on settlement and ignores its late result', async () => {
    let reads = 0
    let staleSignal: AbortSignal | undefined
    let resolveStale: ((value: unknown) => void) | undefined
    mockRequestJson.mockImplementation((contract, input) => {
      if (contract.method === 'POST') return Promise.resolve(ready)
      reads++
      if (reads === 2) {
        staleSignal = input.signal
        return new Promise((resolve) => {
          resolveStale = resolve
        })
      }
      return Promise.resolve(reads === 1 ? unconfigured : ready)
    })
    const hook = renderHookWithClient(() => ({
      summary: useFlowWorkspaceSummary(workspaceId, 'user-1'),
      initialization: useInitializeFlowWorkspace(workspaceId, 'user-1'),
    }))
    await flush()
    act(() => {
      void hook.result().summary.refetch()
    })
    await flush()
    act(() => hook.result().initialization.initialize())
    await flush()
    expect(staleSignal?.aborted).toBe(true)
    expect(hook.result().summary.data).toEqual(ready)
    resolveStale?.(unconfigured)
    await flush()
    expect(hook.result().summary.data).toEqual(ready)
    hook.unmount()
  })

  it('ignores a late mutation error after switching user and workspace', async () => {
    let activeWorkspace = workspaceId
    let userId = 'user-1'
    let rejectMutation: ((error: Error) => void) | undefined
    mockRequestJson.mockImplementation((contract, input) => {
      if (contract.method === 'POST') {
        return new Promise((_resolve, reject) => {
          rejectMutation = reject
        })
      }
      return Promise.resolve({ ...unconfigured, workspaceId: input.params.workspaceId })
    })
    const hook = renderHookWithClient(() => ({
      summary: useFlowWorkspaceSummary(activeWorkspace, userId),
      initialization: useInitializeFlowWorkspace(activeWorkspace, userId),
    }))
    await flush()
    act(() => hook.result().initialization.initialize())
    await flush()
    activeWorkspace = 'workspace-b'
    userId = 'user-2'
    hook.rerender()
    await flush()
    rejectMutation?.(failure(409))
    await flush()
    expect(hook.result().initialization.error).toBeNull()
    expect(hook.result().initialization.isPending).toBe(false)
    expect(hook.result().summary.data).toEqual({
      ...unconfigured,
      workspaceId: activeWorkspace,
    })
    hook.unmount()
  })
})
