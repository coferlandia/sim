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
vi.mock('@/lib/flow/application/initialize-workspace', async () => {
  const { flowWorkspaceOperations } = await import('@/lib/flow/application/operations')
  return {
    initializeFlowWorkspaceUseCase: {
      operation: flowWorkspaceOperations.initialize,
      execute,
      authorize,
    },
  }
})

import {
  FlowStudioReconciliationConflictError,
  FlowStudioUnavailableError,
} from '@/lib/flow/errors'
import { POST } from '@/app/api/flow/workspaces/[workspaceId]/initialize/route'

const workspaceId = 'workspace-1'
const ready = {
  workspaceId,
  flowTenantId: '12345678-1234-4234-8234-123456789abc',
  status: 'ready',
}

async function request(body: unknown = {}, query = '') {
  const response = await POST(
    new NextRequest(
      `http://localhost/api/flow/workspaces/${workspaceId}/initialize${query}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }
    ),
    createRouteContext({ workspaceId })
  )
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response
}

describe('POST /api/flow/workspaces/[workspaceId]/initialize', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(ready)
    authorize.mockReset().mockResolvedValue(undefined)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-1', email: 'operator@example.invalid' },
      session: { id: 'session-1' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockClear().mockResolvedValue(null)
  })

  it('requires a native session and rate limit before executing the mutation', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([{ actorUserId: 'other' }, { tenantId: 'other' }, { organizationId: 'other' }])(
    'rejects forged scope input %j',
    async (body) => {
      expect((await request(body)).status).toBe(400)
      expect(execute).not.toHaveBeenCalled()
    }
  )

  it('rejects query assertions and uses only the session and route workspace', async () => {
    expect((await request({}, '?actorUserId=other')).status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
    const response = await request()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(ready)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: { kind: 'session', userId: 'operator-1', sessionId: 'session-1' },
        input: { workspaceId },
      })
    )
  })

  it('refuses an unconfigured result as an invalid mutation success', async () => {
    execute.mockResolvedValueOnce({ workspaceId, flowTenantId: null, status: 'unconfigured' })
    expect((await request()).status).toBe(500)
  })

  it.each([
    [new FlowStudioReconciliationConflictError(), 409],
    [new FlowStudioUnavailableError(), 503],
  ] as const)('maps %s to HTTP %i', async (error, status) => {
    execute.mockRejectedValueOnce(error)
    expect((await request()).status).toBe(status)
  })
})
