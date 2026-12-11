import {
  V2_OPERATION_RATE_LIMIT_ALLOWED,
  V2_PREAUTH_RATE_LIMIT_ALLOWED,
  v2ApiKeyAuthModuleMock,
  v2RateLimiterModuleMock,
  v2RouteMocks,
} from '@sim/testing'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, authorize } = vi.hoisted(() => ({ execute: vi.fn(), authorize: vi.fn() }))

vi.mock('@/lib/api/server/routes/v2-api-key-auth', () => v2ApiKeyAuthModuleMock)
vi.mock('@/lib/core/rate-limiter', () => v2RateLimiterModuleMock)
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

import {
  InsufficientWorkspacePermissionsError,
  NoWorkspaceAccessError,
} from '@/lib/core/application/workspace-authorization'
import {
  FlowStudioReconciliationConflictError,
  FlowStudioUnavailableError,
} from '@/lib/flow/errors'
import { GET } from '@/app/api/v2/workspaces/[workspaceId]/flow/summary/route'

const workspaceId = 'workspace-1'
const ready = {
  workspaceId,
  flowTenantId: '12345678-1234-4234-8234-123456789abc',
  status: 'ready' as const,
}

function oauth(scopes = ['api:read']) {
  return {
    kind: 'oauth_access_token' as const,
    userId: 'operator-1',
    clientId: 'sim-cli',
    tokenId: 'token-1',
    scopes,
    expiresAt: new Date(Date.now() + 60_000),
  }
}

function authenticated(scopes = ['api:read']) {
  return {
    principal: oauth(scopes),
    rateLimitSubjectIds: ['user:operator-1'] as const,
    rateLimitSubscription: null,
    keyType: 'oauth_access_token' as const,
    keyExpiresAt: null,
  }
}

const call = (query = '', id = workspaceId) =>
  GET(
    new NextRequest(
      `http://localhost/api/v2/workspaces/${encodeURIComponent(id)}/flow/summary${query}`
    ),
    { params: Promise.resolve({ workspaceId: id }) }
  )

describe('GET /api/v2/workspaces/[workspaceId]/flow/summary', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(ready)
    authorize.mockReset().mockResolvedValue(undefined)
    v2RouteMocks.authenticate.mockResolvedValue(authenticated())
    v2RouteMocks.preauthRate.mockResolvedValue(V2_PREAUTH_RATE_LIMIT_ALLOWED)
    v2RouteMocks.operationRate.mockResolvedValue(V2_OPERATION_RATE_LIMIT_ALLOWED)
  })

  it('returns the existing Flow summary through scoped OAuth and forwards only workspaceId', async () => {
    const principal = oauth()
    v2RouteMocks.authenticate.mockResolvedValueOnce({
      ...authenticated(),
      principal,
    })

    const response = await call()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    await expect(response.json()).resolves.toEqual({ data: ready })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal,
        input: { workspaceId },
      })
    )
  })

  it('requires the declared api:read OAuth scope before executing', async () => {
    v2RouteMocks.authenticate.mockResolvedValueOnce(authenticated([]))

    const response = await call()

    expect(response.status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each(['?actorUserId=other', '?organizationId=other', '?tenantId=other'])(
    'rejects untrusted scope assertions %s before execution',
    async (query) => {
      expect((await call(query)).status).toBe(400)
      expect(execute).not.toHaveBeenCalled()
    }
  )

  it('authorizes HEAD without executing the Flow read', async () => {
    const response = await GET(
      new NextRequest(`http://localhost/api/v2/workspaces/${workspaceId}/flow/summary`, {
        method: 'HEAD',
      }),
      { params: Promise.resolve({ workspaceId }) }
    )

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        input: { workspaceId },
      })
    )
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([
    [new NoWorkspaceAccessError(), 404, 'Workspace not found'],
    [new InsufficientWorkspacePermissionsError(), 403, 'Insufficient workspace permissions'],
    [new FlowStudioReconciliationConflictError(), 409, 'Flow workspace requires reconciliation'],
    [new FlowStudioUnavailableError(), 503, 'Flow Studio is unavailable'],
  ] as const)('projects %s to the native v2 error envelope', async (error, status, message) => {
    execute.mockRejectedValueOnce(error)
    const response = await call()

    expect(response.status).toBe(status)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    await expect(response.json()).resolves.toMatchObject({
      error: expect.objectContaining({ message }),
    })
  })
})
