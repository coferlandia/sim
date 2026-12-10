import { authMockFns } from '@sim/testing'
import { createRouteContext } from '@sim/testing/helpers/http'
import { rateLimiterMock, rateLimiterMockFns } from '@sim/testing/mocks/rate-limiter.mock'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, authorize } = vi.hoisted(() => ({
  execute: vi.fn(),
  authorize: vi.fn(),
}))

vi.mock('@/lib/core/rate-limiter', () => rateLimiterMock)
vi.mock('@/lib/flow/application/read-workspace-summary', async () => {
  const { flowWorkspaceOperations } = await import('@/lib/flow/application/operations')
  return {
    readFlowWorkspaceSummaryUseCase: {
      operation: flowWorkspaceOperations.summaryRead,
      execute,
      authorize,
    },
  }
})

import { GET } from '@/app/api/flow/workspaces/[workspaceId]/summary/route'
import {
  InsufficientWorkspacePermissionsError,
  NoWorkspaceAccessError,
} from '@/lib/core/application/workspace-authorization'
import {
  FlowStudioReconciliationConflictError,
  FlowStudioUnavailableError,
} from '@/lib/flow/errors'

const workspaceId = 'workspace-1'
const ready = {
  workspaceId,
  flowTenantId: '12345678-1234-4234-8234-123456789abc',
  status: 'ready',
}
const unconfigured = { workspaceId, flowTenantId: null, status: 'unconfigured' }

async function request(method = 'GET', query = '', id = workspaceId) {
  const response = await GET(
    new NextRequest(
      'http://localhost/api/flow/workspaces/' + encodeURIComponent(id) + '/summary' + query,
      { method }
    ),
    createRouteContext({ workspaceId: id })
  )
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response
}

describe('GET /api/flow/workspaces/[workspaceId]/summary', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(ready)
    authorize.mockReset().mockResolvedValue(undefined)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-1', email: 'operator@example.invalid' },
      session: { id: 'session-1' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockClear().mockResolvedValue(null)
  })

  it('requires a session before invoking the application', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    expect(execute).not.toHaveBeenCalled()
  })

  it('honors the user-scoped rate limit before invoking the application', async () => {
    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(rateLimiterMockFns.mockEnforceUserRateLimit).toHaveBeenCalledWith(
      'flow.workspace.summary.read',
      'operator-1',
      undefined
    )
    expect(execute).not.toHaveBeenCalled()
  })

  it.each(['?actorUserId=other', '?organizationId=other', '?tenantId=other'])(
    'rejects untrusted scope assertions %s',
    async (query) => {
      expect((await request('GET', query)).status).toBe(400)
      expect(execute).not.toHaveBeenCalled()
    }
  )

  it.each(['bad id', 'a'.repeat(161)])('rejects an invalid workspace ID %s', async (id) => {
    expect((await request('GET', '', id)).status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([ready, unconfigured])('returns the direct summary DTO ($status)', async (summary) => {
    execute.mockResolvedValueOnce(summary)
    const response = await request()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(summary)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: { kind: 'session', userId: 'operator-1', sessionId: 'session-1' },
        input: { workspaceId },
      })
    )
  })

  it('refuses an invalid application response instead of returning tenant data', async () => {
    execute.mockResolvedValueOnce({ ...ready, internalToken: 'not-for-browser' })
    const response = await request()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('not-for-browser')
  })

  it.each([
    [new NoWorkspaceAccessError(), 404, 'Workspace not found'],
    [new InsufficientWorkspacePermissionsError(), 403, 'Insufficient workspace permissions'],
    [new FlowStudioReconciliationConflictError(), 409, 'Flow workspace requires reconciliation'],
    [new FlowStudioUnavailableError(), 503, 'Flow Studio is unavailable'],
  ] as const)('projects %s to its native HTTP status', async (error, status, message) => {
    execute.mockRejectedValueOnce(error)
    const response = await request()
    expect(response.status).toBe(status)
    await expect(response.json()).resolves.toMatchObject({ error: message })
  })

  it('authorizes HEAD without executing the summary read', async () => {
    const response = await request('HEAD')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: { kind: 'session', userId: 'operator-1', sessionId: 'session-1' },
        input: { workspaceId },
      })
    )
    expect(execute).not.toHaveBeenCalled()
  })

  it('conceals a denied HEAD without executing the summary read', async () => {
    authorize.mockRejectedValueOnce(new NoWorkspaceAccessError())
    expect((await request('HEAD')).status).toBe(404)
    expect(execute).not.toHaveBeenCalled()
  })
})
