import { createRouteContext } from '@sim/testing/helpers/http'
import { authMockFns } from '@sim/testing/mocks/auth.mock'
import { rateLimiterMock, rateLimiterMockFns } from '@sim/testing/mocks/rate-limiter.mock'
import { workspaceAuthzMock, workspaceAuthzMockFns } from '@sim/testing/mocks/workspace-authz.mock'
import {
  workspaceContextMock,
  workspaceContextMockFns,
} from '@sim/testing/mocks/workspace-context.mock'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { authorizeFlowWorkspace, requestFlowBlaWorkbench } = vi.hoisted(() => ({
  authorizeFlowWorkspace: vi.fn(),
  requestFlowBlaWorkbench: vi.fn(),
}))

vi.mock('@/lib/core/rate-limiter', () => rateLimiterMock)
vi.mock('@sim/platform-authz/workspace', () => workspaceAuthzMock)
vi.mock('@/lib/workspaces/application/context', () => workspaceContextMock)
vi.mock('@/lib/flow/application/workspace-authorization', () => ({
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId: (context: { workspaceOrganizationId: string }) =>
    context.workspaceOrganizationId,
}))
vi.mock('@/lib/flow/studio-client.server', () => ({
  requestFlowBlaWorkbench,
}))

import { NoWorkspaceAccessError } from '@/lib/core/application/workspace-authorization'
import { OrchestrationError } from '@/lib/core/orchestration/types'
import { POST } from '@/app/api/flow/workspaces/[workspaceId]/bla-workbench-run/route'

const workspaceId = 'workspace-1'
const input = {
  fixtureId: 'product-demo',
  expectedCorpusSemanticHash: 'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6',
  mode: 'scripted',
} as const

const projection = {
  workspaceId,
  fixtureId: 'product-demo',
  mode: 'scripted',
  corpusSemanticHash: input.expectedCorpusSemanticHash,
  packageSha256: '79a05edcd223971a56aad39fd9bc622384feb67e3890fbabfa6c2d3602a5be4f',
  suiteSha256: '79853c73a49d69790eab6de692d0f69c16118cbceb5c79f403a97fdee3e73a02',
  noEffect: true,
  snapshots: Array.from({ length: 5 }, (_, index) => ({
    boundary: index === 4 ? 'idle' : 'wait_user',
    activeFlowId: 'product_demo',
    activeStepId: 'fixture-step',
    activeStatus: index === 4 ? 'completed' : 'active',
  })),
  actions: Array.from({ length: 10 }, () => ({
    semanticActionName: 'fixture-action',
    semanticActionVersion: 1,
    executionMode: 'fixture',
    resultCode: 'ok',
  })),
}

async function request(body: unknown = input, query = '', rawBody?: string) {
  const response = await POST(
    new NextRequest(
      `http://localhost/api/flow/workspaces/${workspaceId}/bla-workbench-run${query}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: rawBody ?? JSON.stringify(body),
      }
    ),
    createRouteContext({ workspaceId })
  )
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response
}

describe('POST /api/flow/workspaces/[workspaceId]/bla-workbench-run', () => {
  beforeEach(() => {
    workspaceContextMockFns.mockResolveActiveWorkspaceApplicationContext
      .mockReset()
      .mockResolvedValue({
        workspaceId,
        workspaceOrganizationId: 'operator-org',
        allowPersonalApiKeys: true,
        billedAccountUserId: 'billing-user',
      })
    authorizeFlowWorkspace.mockReset().mockResolvedValue(undefined)
    workspaceAuthzMockFns.mockResolveEffectiveWorkspacePermission
      .mockReset()
      .mockResolvedValue('admin')
    requestFlowBlaWorkbench.mockReset().mockResolvedValue(projection)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-1', email: 'operator@example.invalid' },
      session: { id: 'session-1' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockReset().mockResolvedValue(null)
  })

  it('requires session and rate admission before protected work', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(
      workspaceContextMockFns.mockResolveActiveWorkspaceApplicationContext
    ).not.toHaveBeenCalled()
    expect(requestFlowBlaWorkbench).not.toHaveBeenCalled()
  })

  it('uses the authenticated actor, not the billing identity, for the fixed fixture', async () => {
    const response = await request()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(projection)
    expect(requestFlowBlaWorkbench).toHaveBeenCalledExactlyOnceWith({
      organizationId: 'operator-org',
      workspaceId,
      actorUserId: 'operator-1',
      ...input,
    })
  })

  it.each([
    { ...input, assertion: { actorUserId: 'other' } },
    { ...input, tenantId: 'other' },
    { ...input, mode: 'live' },
    { ...input, fixtureId: 'other' },
    { ...input, expectedCorpusSemanticHash: 'a'.repeat(64) },
  ])('rejects unadmitted body %j before private execution', async (body) => {
    const response = await request(body)
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({ error: 'Invalid BLA Workbench request' })
    expect(requestFlowBlaWorkbench).not.toHaveBeenCalled()
  })

  it('rejects query assertions and oversized JSON before protected execution', async () => {
    expect((await request(input, '?actorUserId=other')).status).toBe(400)
    expect((await request(input, '', 'x'.repeat(8193))).status).toBe(413)
    expect(requestFlowBlaWorkbench).not.toHaveBeenCalled()
  })

  it('conceals inaccessible workspaces without changing same-scope role denial', async () => {
    authorizeFlowWorkspace.mockRejectedValueOnce(new NoWorkspaceAccessError())
    expect((await request()).status).toBe(404)
    authorizeFlowWorkspace.mockRejectedValueOnce(new OrchestrationError('forbidden', 'Denied'))
    expect((await request()).status).toBe(403)
    expect(requestFlowBlaWorkbench).not.toHaveBeenCalled()
  })

  it('fails closed on a private or out-of-contract response', async () => {
    requestFlowBlaWorkbench.mockResolvedValueOnce({ ...projection, privatePayload: 'hidden' })
    const response = await request()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('hidden')
  })
})
