import { createRouteContext } from '@sim/testing/helpers/http'
import { authMockFns } from '@sim/testing/mocks/auth.mock'
import { rateLimiterMock, rateLimiterMockFns } from '@sim/testing/mocks/rate-limiter.mock'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const routeMocks = vi.hoisted(() => {
  const operation = {
    id: 'flow.workspace.bla.demo.publish',
    minimumRole: 'admin',
    workspaceApiKey: 'deny',
    principalKinds: ['session'],
    capability: 'none',
  }
  return { operation, execute: vi.fn() }
})

vi.mock('@/lib/core/rate-limiter', () => rateLimiterMock)
vi.mock('@/lib/flow/application/operations', () => ({
  flowWorkspaceOperations: { blaDemoPublish: routeMocks.operation },
}))
vi.mock('@/lib/flow/application/publish-bla-demo', () => ({
  publishFlowBlaDemoUseCase: {
    operation: routeMocks.operation,
    execute: routeMocks.execute,
  },
}))

import { POST } from '@/app/api/flow/workspaces/[workspaceId]/bla-demo-publication/route'

const workspaceId = 'workspace-target'
const body = {
  sourceWorkspaceId: 'workspace-library',
  sourceWorkflowId: 'workflow-library',
  requestId: 'h1-bla-product-demo-v1-client-a',
  expectedRouteVersionId: '23fb2276-65fc-45fa-8da7-064e4e49e0f3',
}
const projection = {
  workspaceId,
  workflowId: 'workflow-target',
  publicationId: '7be6d84b-636f-447e-b2ab-6c1226c0c775',
  publicationVersion: 1,
  status: 'active',
  routeVersionId: body.expectedRouteVersionId,
}

async function request(payload: unknown = body, workspace = workspaceId, raw?: string) {
  const response = await POST(
    new NextRequest(`http://localhost/api/flow/workspaces/${workspace}/bla-demo-publication`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw ?? JSON.stringify(payload),
    }),
    createRouteContext({ workspaceId: workspace })
  )
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response
}

describe('POST /api/flow/workspaces/[workspaceId]/bla-demo-publication', () => {
  beforeEach(() => {
    routeMocks.execute.mockReset().mockResolvedValue(projection)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-user', email: 'operator@example.invalid' },
      session: { id: 'operator-session' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockReset().mockResolvedValue(null)
  })

  it('requires session and rate admission before entering the operation', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(routeMocks.execute).not.toHaveBeenCalled()
  })

  it('uses the path workspace and authenticated session for the one publication operation', async () => {
    expect((await request()).status).toBe(200)
    expect(routeMocks.execute).toHaveBeenCalledExactlyOnceWith({
      principal: {
        kind: 'session',
        userId: 'operator-user',
        sessionId: 'operator-session',
      },
      input: { ...body, workspaceId },
      request: expect.anything(),
    })
  })

  it.each([
    { ...body, workspaceId: 'caller-selected-workspace' },
    { ...body, provenance: { verified: true } },
    { ...body, sourceExportSha256: 'a'.repeat(64) },
    { ...body, requestId: 'caller-generated-request' },
  ])('rejects caller-owned scope or provenance before use-case execution', async (payload) => {
    const response = await request(payload)
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      error: 'Invalid BLA demo publication request',
    })
    expect(routeMocks.execute).not.toHaveBeenCalled()
  })

  it('rejects invalid paths and oversized requests before use-case execution', async () => {
    expect((await request(body, 'workspace id')).status).toBe(400)
    expect((await request(body, workspaceId, 'x'.repeat(64 * 1024 + 1))).status).toBe(413)
    expect(routeMocks.execute).not.toHaveBeenCalled()
  })

  it('fails closed when Flow returns a response outside the public contract', async () => {
    routeMocks.execute.mockResolvedValueOnce({ ...projection, privatePayload: 'hidden' })
    const response = await request()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('hidden')
  })
})
