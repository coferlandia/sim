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
vi.mock('@/lib/flow/application/preview-bla-package', async () => {
  const { flowWorkspaceOperations } = await import('@/lib/flow/application/operations')
  return {
    previewFlowBlaPackageUseCase: {
      operation: flowWorkspaceOperations.blaPreview,
      execute,
      authorize,
    },
  }
})

import { POST } from '@/app/api/flow/workspaces/[workspaceId]/bla-package-preview/route'
import { OrchestrationError } from '@/lib/core/orchestration/types'

const workspaceId = 'workspace-1'
const payload = '{\n  "applicationId": "demo"\n}\n'
const projection = {
  workspaceId,
  payloadSha256: 'a'.repeat(64),
  applicationId: 'demo',
  packageVersion: '1.0.0',
  applicationContractHash: 'b'.repeat(64),
  corpusSemanticHash: 'c'.repeat(64),
  flows: [
    {
      flowId: 'main',
      flowVersion: 1,
      semanticHash: 'd'.repeat(64),
      startable: true,
    },
  ],
  declaredActions: [
    {
      name: 'lookup',
      version: 1,
      resultCodes: ['ok'],
    },
  ],
  slotCount: 2,
}

async function request(
  body: unknown = { payload },
  query = '',
  options?: { rawBody?: string }
) {
  const response = await POST(
    new NextRequest(`http://localhost/api/flow/workspaces/${workspaceId}/bla-package-preview${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: options?.rawBody ?? JSON.stringify(body),
    }),
    createRouteContext({ workspaceId })
  )
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response
}

describe('POST /api/flow/workspaces/[workspaceId]/bla-package-preview', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(projection)
    authorize.mockReset().mockResolvedValue(undefined)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-1', email: 'operator@example.invalid' },
      session: { id: 'session-1' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockClear().mockResolvedValue(null)
  })

  it('requires a native session and rate admission before reading or executing the preview', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)

    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(execute).not.toHaveBeenCalled()
  })

  it('maps only the route workspace and original payload into the application operation', async () => {
    const response = await request()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(projection)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: { kind: 'session', userId: 'operator-1', sessionId: 'session-1' },
        input: { workspaceId, payload },
      })
    )
  })

  it.each([
    [{ payload, actorUserId: 'other' }, 'forged actor'],
    [{ payload, organizationId: 'other' }, 'forged organization'],
    [{ payload, tenantId: 'other' }, 'forged tenant'],
    [{ payload, assertion: { workspaceId: 'other' } }, 'forged assertion'],
    [{}, 'missing payload'],
  ])('rejects %s (%s) with a fixed validation envelope', async (body) => {
    const response = await request(body)
    expect(response.status).toBe(400)
    const json = await response.json()
    expect(json).toMatchObject({ error: 'Invalid BLA preview request' })
    expect(json).not.toHaveProperty('details')
    expect(execute).not.toHaveBeenCalled()
  })

  it('rejects query assertions with the same fixed validation envelope', async () => {
    const response = await request({ payload }, '?actorUserId=other')
    expect(response.status).toBe(400)
    const json = await response.json()
    expect(json).toMatchObject({ error: 'Invalid BLA preview request' })
    expect(json).not.toHaveProperty('details')
    expect(execute).not.toHaveBeenCalled()
  })

  it('bounds the native JSON envelope before contract parsing', async () => {
    const response = await request(undefined, '', { rawBody: 'x'.repeat(6 * 1024 * 1024 + 4097) })
    expect(response.status).toBe(413)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([
    [new OrchestrationError('validation', 'BLA package is invalid'), 400, 'BLA package is invalid'],
    [new OrchestrationError('payload_too_large', 'BLA package is too large'), 413, 'BLA package is too large'],
    [new OrchestrationError('not_found', 'Flow workspace not found'), 404, 'Workspace not found'],
    [new OrchestrationError('unavailable', 'Flow Studio is unavailable'), 503, 'Flow Studio is unavailable'],
  ] as const)('maps application error %s to HTTP %i without losing no-store', async (error, status, message) => {
    execute.mockRejectedValueOnce(error)
    const response = await request()
    expect(response.status).toBe(status)
    await expect(response.json()).resolves.toMatchObject({ error: message })
  })

  it('fails closed when the application result is outside the strict preview projection', async () => {
    execute.mockResolvedValueOnce({ ...projection, internal: 'do-not-expose' })
    const response = await request()
    expect(response.status).toBe(500)
  })
})
