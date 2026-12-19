/**
 * @vitest-environment jsdom
 */

import { act, type ReactNode } from 'react'
import { authClientMock, authClientMockFns } from '@sim/testing/mocks/auth-client.mock'
import { NuqsTestingAdapter } from 'nuqs/adapters/testing'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const queryMocks = vi.hoisted(() => ({
  usage: vi.fn(),
  workbench: vi.fn(),
}))

vi.mock('@/lib/auth/client', () => authClientMock)
vi.mock('@/hooks/queries/flow', () => ({
  useFlowUsageSummary: queryMocks.usage,
  useFlowBlaWorkbench: queryMocks.workbench,
}))

import type { FlowBlaWorkbench, FlowUsageSummary } from '@/lib/flow/contracts'
import { FlowUsage } from '@/app/workspace/[workspaceId]/flow/usage/usage'
import { Workbench } from '@/app/workspace/[workspaceId]/flow/workbench/workbench'

const WORKSPACE = 'flow-workspace'
const USER = 'flow-user'
const NOW = '2026-12-17T12:00:00.000000Z'

const workbenchResult: FlowBlaWorkbench = {
  workspaceId: WORKSPACE,
  fixtureId: 'product-demo',
  mode: 'scripted',
  corpusSemanticHash: 'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6',
  packageSha256: '79a05edcd223971a56aad39fd9bc622384feb67e3890fbabfa6c2d3602a5be4f',
  suiteSha256: '79853c73a49d69790eab6de692d0f69c16118cbceb5c79f403a97fdee3e73a02',
  noEffect: true,
  snapshots: Array.from({ length: 5 }, (_, index) => ({
    boundary: index === 4 ? ('idle' as const) : ('wait_user' as const),
    activeFlowId: `flow-${index}`,
    activeStepId: `step-${index}`,
    activeStatus: index === 4 ? 'completed' : 'waiting',
  })),
  actions: Array.from({ length: 10 }, (_, index) => ({
    semanticActionName: `action-${index}`,
    semanticActionVersion: 1,
    executionMode: index % 2 === 0 ? ('fixture' as const) : ('virtualized' as const),
    resultCode: `result-${index}`,
  })),
}

function usageTotal(overrides: Record<string, number | string | null> = {}) {
  return {
    attemptCount: 2,
    executionCount: 1,
    completedCount: 1,
    ongoingCount: 1,
    knownCostCount: 1,
    unknownCostCount: 1,
    reportedCostSum: '0',
    estimatedCostSum: null,
    knownEffectiveCostSum: '0',
    reportedCostCount: 1,
    estimatedCostCount: 0,
    estimatedCatalogCount: 0,
    estimatedCatalogSum: null,
    estimatedPaidEquivalentCount: 0,
    estimatedPaidEquivalentSum: null,
    estimatedUnclassifiedCount: 0,
    estimatedUnclassifiedSum: null,
    unknownEstimatedCostCount: 2,
    matchingAttemptCount: 0,
    otherKnownAttemptCount: 0,
    unassignedAttemptCount: 2,
    matchingExecutionCount: 0,
    otherKnownExecutionCount: 0,
    unassignedExecutionCount: 1,
    ...overrides,
  }
}

const usageResult: FlowUsageSummary = {
  workspaceId: WORKSPACE,
  status: 'ready',
  scope: 'tenant',
  workflowId: null,
  summary: { total: usageTotal(), groups: [] },
}

function mount(element: ReactNode, searchParams = '') {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  act(() => {
    root.render(<NuqsTestingAdapter searchParams={searchParams}>{element}</NuqsTestingAdapter>)
  })
  return {
    container,
    unmount() {
      act(() => root.unmount())
      container.remove()
    },
  }
}

function metricValue(container: HTMLElement, label: string): string | undefined {
  const term = Array.from(container.querySelectorAll('dt')).find(
    (element) => element.textContent === label
  )
  return term?.nextElementSibling?.textContent ?? undefined
}

afterEach(() => {
  queryMocks.usage.mockReset()
  queryMocks.workbench.mockReset()
  authClientMockFns.mockUseSession.mockReset()
  document.body.innerHTML = ''
})

describe('Flow evidence views', () => {
  it('keeps Workbench evidence bounded to the pinned no-effect result and hides raw failures', () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    queryMocks.workbench.mockReturnValue({
      result: workbenchResult,
      error: null,
      isPending: false,
      run: vi.fn(),
      reset: vi.fn(),
    })

    const completed = mount(<Workbench workspaceId={WORKSPACE} />)
    expect(
      completed.container.querySelectorAll('[aria-label="Workbench evidence"] ol')[0]?.children
    ).toHaveLength(5)
    expect(
      completed.container.querySelectorAll('[aria-label="Workbench evidence"] ol')[1]?.children
    ).toHaveLength(10)
    expect(completed.container.textContent).toContain('No effect confirmed')
    completed.unmount()

    queryMocks.workbench.mockReturnValue({
      result: undefined,
      error: new Error('private provider token must not render'),
      isPending: false,
      run: vi.fn(),
      reset: vi.fn(),
    })
    const failed = mount(<Workbench workspaceId={WORKSPACE} />)
    expect(failed.container.textContent).not.toContain('private provider token')
    failed.unmount()
  })

  it('preserves known zero cost separately from unknown cost in Usage', () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    queryMocks.usage.mockReturnValue({
      data: usageResult,
      isPending: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    })

    const page = mount(<FlowUsage workspaceId={WORKSPACE} initialNow={NOW} />)
    expect(metricValue(page.container, 'Executions')).toBe('1')
    expect(metricValue(page.container, 'Completed attempts')).toBe('1')
    expect(metricValue(page.container, 'Ongoing attempts')).toBe('1')
    expect(metricValue(page.container, 'Reported cost sum (USD)')).toBe('0')
    expect(metricValue(page.container, 'Estimated cost sum (USD)')).toBe('Unknown')
    expect(metricValue(page.container, 'Known effective cost sum (USD)')).toBe('0')
    expect(metricValue(page.container, 'Attempts with known effective cost')).toBe('1')
    expect(metricValue(page.container, 'Attempts with unknown effective cost')).toBe('1')
    expect(metricValue(page.container, 'Unknown estimates')).toBe('2')
    expect(page.container.textContent).toContain('No usage rows match these filters.')
    page.unmount()
  })

  it('keeps raw Usage failures out of the workspace page', () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    queryMocks.usage.mockReturnValue({
      data: undefined,
      isPending: false,
      isFetching: false,
      isError: true,
      error: new Error('private database diagnostic must not render'),
      refetch: vi.fn(),
    })

    const page = mount(<FlowUsage workspaceId={WORKSPACE} initialNow={NOW} />)
    expect(page.container.textContent).not.toContain('private database diagnostic')
    page.unmount()
  })

  it('does not query Usage for a custom window longer than 31 days', () => {
    authClientMockFns.mockUseSession.mockReturnValue({ data: { user: { id: USER } } })
    queryMocks.usage.mockReturnValue({
      data: undefined,
      isPending: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    })

    const page = mount(
      <FlowUsage workspaceId={WORKSPACE} initialNow={NOW} />,
      '?range=custom&fromAt=2026-01-01T00%3A00%3A00.000000Z&toAt=2026-02-02T00%3A00%3A00.000000Z'
    )
    expect(queryMocks.usage).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      expect.objectContaining({
        fromAt: '2026-01-01T00:00:00.000000Z',
        toAt: '2026-02-02T00:00:00.000000Z',
      }),
      false
    )
    page.unmount()
  })
})
