/**
 * @vitest-environment jsdom
 */

import { act, type ReactNode } from 'react'
import { flushMacrotask } from '@sim/testing'
import {
  apiClientRequestMock,
  apiClientRequestMockFns,
} from '@sim/testing/mocks/api-client-request.mock'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/client/request', () => apiClientRequestMock)

import {
  readFlowConversationDetailContract,
  readFlowConversationListContract,
  readFlowConversationTurnsContract,
} from '@/lib/api/contracts/flow'
import type { FlowDialogueCursor } from '@/lib/flow/contracts'
import {
  useFlowConversationDetail,
  useFlowConversationList,
  useFlowConversationTurns,
} from '@/hooks/queries/flow-conversations'

const mockRequestJson = apiClientRequestMockFns.mockRequestJson

const WORKSPACE_A = 'workspace-a'
const WORKSPACE_B = 'workspace-b'
const USER_A = 'user-a'
const USER_B = 'user-b'
const DIALOGUE_A = '11111111-1111-4111-8111-111111111111'
const DIALOGUE_B = '22222222-2222-4222-8222-222222222222'

const LIST_PAGE = {
  workspaceId: WORKSPACE_A,
  status: 'ready' as const,
  items: [],
  nextBefore: null,
}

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
    await flushMacrotask()
    await flushMacrotask()
  })
}

afterEach(() => {
  mockRequestJson.mockReset()
})

describe('Flow conversation queries', () => {
  it('uses the native list contract, exact cursor, bounded limit, and cancels the old workspace request', async () => {
    let workspaceId = WORKSPACE_A
    const before: FlowDialogueCursor = {
      organizationId: 'operator-org',
      workspaceId: WORKSPACE_A,
      updatedAt: '2026-12-13T20:00:00.123456Z',
      dialogueId: DIALOGUE_A,
    }
    let firstSignal: AbortSignal | undefined

    mockRequestJson.mockImplementation((_contract, input) => {
      if (input.params.workspaceId === WORKSPACE_A) {
        firstSignal = input.signal
        return new Promise(() => {})
      }
      return Promise.resolve({ ...LIST_PAGE, workspaceId: WORKSPACE_B })
    })

    const hook = renderHookWithClient(() =>
      useFlowConversationList({
        workspaceId,
        userId: USER_A,
        before: workspaceId === WORKSPACE_A ? before : null,
      })
    )
    await flush()

    expect(mockRequestJson.mock.calls[0][0]).toBe(readFlowConversationListContract)
    expect(mockRequestJson.mock.calls[0][1]).toMatchObject({
      params: { workspaceId: WORKSPACE_A },
      query: {},
      body: { limit: 50, before },
    })

    workspaceId = WORKSPACE_B
    hook.rerender()
    await flush()

    expect(firstSignal?.aborted).toBe(true)
    expect(hook.result().data?.workspaceId).toBe(WORKSPACE_B)
    hook.unmount()
  })

  it('isolates operator cache entries and disables reads without a session identity', async () => {
    let userId: string | undefined = USER_A
    let call = 0
    mockRequestJson.mockImplementation(async () => {
      call += 1
      return {
        ...LIST_PAGE,
        items: [
          {
            dialogueId: call === 1 ? DIALOGUE_A : DIALOGUE_B,
            publicationId: '33333333-3333-4333-8333-333333333333',
            workflowId: 'workflow',
            publicationVersion: 1,
            publicationStatus: 'active',
            applicationId: 'app',
            packageVersion: '1',
            applicationContractHash: 'a'.repeat(64),
            corpusSemanticHash: 'b'.repeat(64),
            modelRouteVersionId: '44444444-4444-4444-8444-444444444444',
            modelCapabilityVersion: 3,
            runtimeVersion: 'runtime',
            schemaVersion: 4,
            boundary: 'idle',
            stateRevision: '1',
            createdAt: '2026-12-13T20:00:00.123456Z',
            updatedAt: '2026-12-13T20:00:01.123456Z',
          },
        ],
      }
    })

    const hook = renderHookWithClient(() =>
      useFlowConversationList({ workspaceId: WORKSPACE_A, userId, before: null })
    )
    await flush()
    expect(hook.result().data?.items[0]?.dialogueId).toBe(DIALOGUE_A)

    userId = USER_B
    hook.rerender()
    expect(hook.result().data).toBeUndefined()
    await flush()
    expect(hook.result().data?.items[0]?.dialogueId).toBe(DIALOGUE_B)

    userId = undefined
    hook.rerender()
    await flush()
    expect(mockRequestJson).toHaveBeenCalledTimes(2)
    expect(hook.result().data).toBeUndefined()
    hook.unmount()
  })

  it('conceals cached evidence while same-scope revalidation is pending and after denial', async () => {
    let rejectRevalidation: ((error: Error) => void) | undefined
    let calls = 0
    mockRequestJson.mockImplementation(() => {
      calls += 1
      if (calls === 1) return Promise.resolve(LIST_PAGE)
      return new Promise((_resolve, reject) => {
        rejectRevalidation = reject
      })
    })

    const hook = renderHookWithClient(() =>
      useFlowConversationList({ workspaceId: WORKSPACE_A, userId: USER_A, before: null })
    )
    await flush()
    expect(hook.result().data).toEqual(LIST_PAGE)

    act(() => {
      void hook.result().refetch()
    })
    await flush()
    expect(hook.result().data).toBeUndefined()

    rejectRevalidation?.(new Error('permission revoked'))
    await flush()
    expect(hook.result().isError).toBe(true)
    expect(hook.result().data).toBeUndefined()
    hook.unmount()
  })

  it('validates detail first and only then enables the scoped turn timeline', async () => {
    let detailReady = false
    mockRequestJson.mockImplementation((contract, input) => {
      if (contract === readFlowConversationDetailContract) {
        return Promise.resolve({
          workspaceId: WORKSPACE_A,
          dialogue: {
            dialogueId: DIALOGUE_A,
            publicationId: '33333333-3333-4333-8333-333333333333',
            workflowId: 'workflow',
            publicationVersion: 1,
            publicationStatus: 'active',
            applicationId: 'app',
            packageVersion: '1',
            applicationContractHash: 'a'.repeat(64),
            corpusSemanticHash: 'b'.repeat(64),
            modelRouteVersionId: '44444444-4444-4444-8444-444444444444',
            modelCapabilityVersion: 3,
            runtimeVersion: 'runtime',
            schemaVersion: 4,
            boundary: 'idle',
            stateRevision: '9223372036854775807',
            createdAt: '2026-12-13T20:00:00.123456Z',
            updatedAt: '2026-12-13T20:00:01.654321Z',
          },
        })
      }
      if (contract === readFlowConversationTurnsContract) {
        expect(input.body).toEqual({ dialogueId: DIALOGUE_A, limit: 50, after: null })
        return Promise.resolve({
          workspaceId: WORKSPACE_A,
          dialogueId: DIALOGUE_A,
          items: [],
          nextAfter: null,
        })
      }
      throw new Error('unexpected contract')
    })

    const hook = renderHookWithClient(() => ({
      detail: useFlowConversationDetail({
        workspaceId: WORKSPACE_A,
        userId: USER_A,
        dialogueId: DIALOGUE_A,
      }),
      turns: useFlowConversationTurns({
        workspaceId: WORKSPACE_A,
        userId: USER_A,
        dialogueId: DIALOGUE_A,
        detailReady,
        after: null,
      }),
    }))
    await flush()

    expect(mockRequestJson).toHaveBeenCalledTimes(1)
    expect(mockRequestJson.mock.calls[0][0]).toBe(readFlowConversationDetailContract)
    expect(mockRequestJson.mock.calls[0][1]).toMatchObject({
      params: { workspaceId: WORKSPACE_A },
      query: {},
      body: { dialogueId: DIALOGUE_A },
    })

    detailReady = true
    hook.rerender()
    await flush()
    expect(mockRequestJson).toHaveBeenCalledTimes(2)
    expect(mockRequestJson.mock.calls[1][0]).toBe(readFlowConversationTurnsContract)
    hook.unmount()
  })
})
