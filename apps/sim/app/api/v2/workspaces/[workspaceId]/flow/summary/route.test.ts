import {
  V2_OPERATION_RATE_LIMIT_ALLOWED,
  V2_PREAUTH_RATE_LIMIT_ALLOWED,
  v2ApiKeyAuthModuleMock,
  v2RateLimiterModuleMock,
  v2RouteMocks,
} from '@sim/testing'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }))

vi.mock('@/lib/api/server/routes/v2-api-key-auth', () => v2ApiKeyAuthModuleMock)
vi.mock('@/lib/core/rate-limiter', () => v2RateLimiterModuleMock)
vi.mock('@/lib/flow/application/read-workspace-summary', async () => {
  const { flowWorkspaceOperations } = await import('@/lib/flow/application/operations')
  return {
    readFlowWorkspaceSummaryUseCase: {
      operation: flowWorkspaceOperations.summaryRead,
      execute,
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
const oauthPrincipal = {
  kind: 'oauth_access_token' as const,
  userId: 'operator-1',
  clientId: 'sim-cli',
  tokenId: 'token-1',
  scopes: ['api:read'],
  expiresAt: new Date(Date.now() + 60_000),
}

function auth(principal: typeof oauthPrincipal | {
  kind: 'personal_api_key'
  userId: string
  keyId: string
  access: 'write'
}) {
  return {
    principal,
    rateLimitSubjectIds: ['user:operator-1'] as const,
    rateLimitSubscription: null,
    keyType: principal.kind === 'oauth_access_token' ? ('oauth_access_token' as const) : ('personal' as const),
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

// RED contract: this public route is intentionally absent until the failing test is recorded.
describe('GET /api/v2/workspaces/[workspaceId]/flow/summary', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(ready)
    v2RouteMocks.authenticate.mockResolvedValue(auth(oauthPrincipal))
    v2RouteMocks.preauthRate.mockResolvedValue(V2_PREAUTH_RATE_LIMIT_ALLOWED)
    v2RouteMocks.operationRate.mockResolvedValue(V2_OPERATION_RATE_LIMIT_ALLOWED)
  })

  it('returns the existing Flow summary through scoped OAuth and forwards only workspaceId', async () => {
    const response = await call()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    await expect(response.json()).resolves.toEqual({ data: ready })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: oauthPrincipal,
        input: { workspaceId },
      })
    )
  })

  it('rejects personal API keys before executing the Flow use case', async () => {
    v2RouteMocks.authenticate.mockResolvedValueOnce(
      auth({
        kind: 'personal_api_key',
        userId: 'operator-1',
        keyId: 'personal-key-1',
        access: 'write',
      })
    )

    expect((await call()).status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each(['?actorUserId=other', '?organizationId=other', '?tenantId=other'])(
    'rejects untrusted scope assertions %s before execution',
    async (query) => {
      expect((await call(query)).status).toBe(400)
      expect(execute).not.toHaveBeenCalled()
    }
  )

  it('honors the public API operation rate limit before execution', async () => {
    v2RouteMocks.operationRate.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 30,
      limit: 60,
      remaining: 0,
    })

    expect((await call()).status).toBe(429)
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
