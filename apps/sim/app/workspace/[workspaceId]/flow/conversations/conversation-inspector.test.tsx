/**
 * @vitest-environment jsdom
 */

import { act } from 'react'
import { flushMacrotask } from '@sim/testing'
import { authClientMock, authClientMockFns } from '@sim/testing/mocks/auth-client.mock'
import { NuqsTestingAdapter, type UrlUpdateEvent } from 'nuqs/adapters/testing'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const queryMocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  turns: vi.fn(),
}))

vi.mock('@/lib/auth/client', () => authClientMock)
vi.mock('@/hooks/queries/flow-conversations', () => ({
  useFlowConversationList: queryMocks.list,
  useFlowConversationDetail: queryMocks.detail,
  useFlowConversationTurns: queryMocks.turns,
}))

import { ApiClientError } from '@/lib/api/client/errors'
import { ConversationInspector } from '@/app/workspace/[workspaceId]/flow/conversations/conversation-inspector'

const WORKSPACE = 'workspace-a'
const USER = 'user-a'
const DIALOGUE = '11111111-1111-4111-8111-111111111111'
const NEXT_DIALOGUE = '22222222-2222-4222-8222-222222222222'
const PUBLICATION = '33333333-3333-4333-8333-333333333333'
const ROUTE = '44444444-4444-4444-8444-444444444444'
const TURN = '55555555-5555-4555-8555-555555555555'
const TRACE = '66666666-6666-4666-8666-666666666666'

const dialogue = {
  dialogueId: DIALOGUE,
  publicationId: PUBLICATION,
  workflowId: 'workflow:customer-care',
  publicationVersion: 17,
  publicationStatus: 'retired' as const,
  applicationId: 'application:secretaria',
  packageVersion: '2026.12.13',
  applicationContractHash: 'a'.repeat(64),
  corpusSemanticHash: 'b'.repeat(64),
  modelRouteVersionId: ROUTE,
  modelCapabilityVersion: 3 as const,
  runtimeVersion: 'bla-runtime-v4',
  schemaVersion: 4,
  boundary: 'external_wait' as const,
  stateRevision: '9223372036854775807',
  createdAt: '2026-12-13T20:00:00.123456Z',
  updatedAt: '2026-12-13T20:00:01.654321Z',
}

const turn = {
  turnId: TURN,
  dialogueId: DIALOGUE,
  publicationId: PUBLICATION,
  traceId: TRACE,
  boundary: 'wait_user' as const,
  stateRevisionBefore: '9223372036854775806',
  stateRevisionAfter: '9223372036854775807',
  createdAt: '2026-12-13T20:00:00.999999Z',
}

function success<T>(data: T) {
  return {
    data,
    isPending: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }
}

function pending() {
  return {
    data: undefined,
    isPending: true,
    isFetching: true,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }
}

function renderInspector(
  searchParams = '',
  onUrlUpdate = vi.fn<(event: UrlUpdateEvent) => void>()
) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  act(() => {
    root.render(
      <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
        <ConversationInspector workspaceId={WORKSPACE} />
      </NuqsTestingAdapter>
    )
  })
  return {
    container,
    onUrlUpdate,
    unmount() {
      act(() => root.unmount())
      container.remove()
    },
  }
}

function click(container: HTMLElement, label: string) {
  const button = Array.from(container.querySelectorAll('button')).find((element) =>
    element.textContent?.includes(label)
  )
  expect(button).toBeDefined()
  act(() => button?.click())
}

async function clickAndFlush(container: HTMLElement, label: string) {
  const button = Array.from(container.querySelectorAll('button')).find((element) =>
    element.textContent?.includes(label)
  )
  expect(button).toBeDefined()
  await act(async () => {
    button?.click()
    await flushMacrotask()
    await flushMacrotask()
  })
}

afterEach(() => {
  queryMocks.list.mockReset()
  queryMocks.detail.mockReset()
  queryMocks.turns.mockReset()
  authClientMockFns.mockUseSession.mockReset()
  document.body.innerHTML = ''
})

describe('ConversationInspector', () => {
  it('uses a canonical dialogue URL destination and rejects malformed deep links before detail reads', async () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    queryMocks.list.mockReturnValue(
      success({
        workspaceId: WORKSPACE,
        status: 'ready',
        items: [dialogue],
        nextBefore: null,
      })
    )
    queryMocks.detail.mockReturnValue(pending())
    queryMocks.turns.mockReturnValue(pending())

    const invalid = renderInspector('?dialogue=not-a-uuid')
    expect(queryMocks.detail).toHaveBeenLastCalledWith(
      expect.objectContaining({ dialogueId: null, userId: USER, workspaceId: WORKSPACE })
    )
    await clickAndFlush(invalid.container, DIALOGUE)
    expect(invalid.onUrlUpdate).toHaveBeenCalled()
    const event = invalid.onUrlUpdate.mock.calls.at(-1)?.[0]
    expect(event?.queryString).toBe(`?dialogue=${DIALOGUE}`)
    expect(event?.options.history).toBe('push')
    invalid.unmount()
  })

  it('renders exact immutable pins, microsecond UTC strings, BIGINT revisions, and structural turns', () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    queryMocks.list.mockReturnValue(
      success({ workspaceId: WORKSPACE, status: 'ready', items: [dialogue], nextBefore: null })
    )
    queryMocks.detail.mockReturnValue(success({ workspaceId: WORKSPACE, dialogue }))
    queryMocks.turns.mockReturnValue(
      success({ workspaceId: WORKSPACE, dialogueId: DIALOGUE, items: [turn], nextAfter: null })
    )

    const page = renderInspector(`?dialogue=${DIALOGUE}`)
    const text = page.container.textContent ?? ''
    expect(text).toContain('Retired')
    expect(text).toContain('Waiting externally')
    expect(text).toContain(dialogue.updatedAt)
    expect(text).toContain(dialogue.stateRevision)
    expect(text).toContain(dialogue.applicationContractHash)
    expect(text).toContain(dialogue.corpusSemanticHash)
    expect(text).toContain(TRACE)
    expect(text).toContain(turn.createdAt)
    expect(text).toContain(turn.stateRevisionBefore)
    expect(text).toContain(turn.stateRevisionAfter)
    expect(
      page.container.querySelector('[data-layout="conversation-inspector"]')?.className
    ).toContain('lg:grid-cols')
    expect(page.container.querySelector('main')?.className).toContain('overflow-y-auto')
    expect(page.container.querySelector('main')?.className).toContain('lg:overflow-hidden')
    expect(page.container.querySelector('[aria-label="Conversations"]')?.className).toContain(
      'h-full'
    )
    expect(
      page.container.querySelector('[aria-label="Conversations"] ol')?.className
    ).toContain('lg:flex-1')
    page.unmount()
  })

  it('keeps list cursors local, pages forward/back, and never places cursors in the URL', () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    const cursor = {
      organizationId: 'operator-org',
      workspaceId: WORKSPACE,
      updatedAt: dialogue.updatedAt,
      dialogueId: DIALOGUE,
    }
    queryMocks.list.mockImplementation(({ before }) =>
      success({
        workspaceId: WORKSPACE,
        status: 'ready',
        items: before ? [{ ...dialogue, dialogueId: NEXT_DIALOGUE }] : [dialogue],
        nextBefore: before ? null : cursor,
      })
    )
    queryMocks.detail.mockReturnValue(pending())
    queryMocks.turns.mockReturnValue(pending())

    const page = renderInspector()
    click(page.container, 'Next page')
    expect(queryMocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ before: cursor }))
    expect(page.onUrlUpdate).not.toHaveBeenCalled()
    click(page.container, 'Previous page')
    expect(queryMocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ before: null }))
    page.unmount()
  })

  it('shows bounded empty/unconfigured/error states without rendering raw error data', () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    queryMocks.detail.mockReturnValue(pending())
    queryMocks.turns.mockReturnValue(pending())

    queryMocks.list.mockReturnValueOnce(
      success({ workspaceId: WORKSPACE, status: 'unconfigured', items: [], nextBefore: null })
    )
    const unconfigured = renderInspector()
    expect(unconfigured.container.textContent).toContain('Flow is not configured')
    expect(unconfigured.container.textContent).not.toContain('Initialize Flow')
    unconfigured.unmount()

    queryMocks.list.mockReturnValueOnce({
      data: undefined,
      isPending: false,
      isFetching: false,
      isError: true,
      error: new ApiClientError({ status: 403, message: 'secret-token-do-not-render', body: {} }),
      refetch: vi.fn(),
    })
    const denied = renderInspector()
    expect(denied.container.textContent).toContain('Conversation evidence is unavailable')
    expect(denied.container.textContent).not.toContain('secret-token-do-not-render')
    denied.unmount()

    queryMocks.list.mockReturnValueOnce(
      success({ workspaceId: WORKSPACE, status: 'ready', items: [], nextBefore: null })
    )
    const empty = renderInspector()
    expect(empty.container.textContent).toContain('No conversations available')
    empty.unmount()
  })
})
