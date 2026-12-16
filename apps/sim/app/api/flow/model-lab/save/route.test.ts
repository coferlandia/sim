import { authMockFns } from '@sim/testing'
import { createRouteContext } from '@sim/testing/helpers/http'
import { rateLimiterMock, rateLimiterMockFns } from '@sim/testing/mocks/rate-limiter.mock'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, authorize } = vi.hoisted(() => ({ execute: vi.fn(), authorize: vi.fn() }))
vi.mock('@/lib/core/rate-limiter', () => rateLimiterMock)
vi.mock('@/lib/flow/config.server', () => ({
  getFlowStudioEnabledConfig: () => ({ organizationId: 'operator-org' }),
}))
vi.mock('@/lib/flow/application/model-lab', async () => {
  const { flowModelLabOperations } = await import('@/lib/flow/application/operations')
  return { saveFlowModelLabUseCase: { operation: flowModelLabOperations.save, execute, authorize } }
})

import { OrganizationMembershipNotFoundError } from '@/lib/core/application/organization-authorization'
import { POST } from '@/app/api/flow/model-lab/save/route'

const body = {
  capabilityDefinitionId: '11111111-1111-4111-8111-111111111111',
  candidateProfileIds: [
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
  ],
  enableSelectedForProduction: false,
}
const projection = {
  route_version_id: '22222222-2222-4222-8222-222222222222',
  version: 2,
  candidate_profile_ids: [
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
  ],
  contract_version: null,
  published_at: '2026-12-14T12:00:00Z',
}

async function request(payload: unknown = body, query = '') {
  const response = await POST(
    new NextRequest(`http://localhost/api/flow/model-lab/save${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
    createRouteContext({})
  )
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response
}

describe('Model Lab save native route', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(projection)
    authorize.mockReset().mockResolvedValue(undefined)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-1', email: 'operator@example.invalid' },
      session: { id: 'session-1' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockClear().mockResolvedValue(null)
  })
  it('requires a session and rate admission', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limited' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(execute).not.toHaveBeenCalled()
  })
  it('projects the native organization membership denial', async () => {
    execute.mockRejectedValueOnce(new OrganizationMembershipNotFoundError())
    const response = await request()
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({
      error: 'Forbidden - Not a member of this organization',
    })
    expect(execute).toHaveBeenCalledTimes(1)
  })
  it('uses only configured organization and exact request body', async () => {
    const response = await request()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(projection)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: { kind: 'session', userId: 'operator-1', sessionId: 'session-1' },
        input: { ...body, organizationId: 'operator-org' },
      })
    )
  })
  it('rejects browser authority and extraneous queries', async () => {
    for (const field of ['organizationId', 'actorUserId', 'workspaceId', 'tenantId']) {
      expect((await request({ ...body, [field]: 'forged' })).status).toBe(400)
    }
    expect((await request(body, '?organizationId=forged')).status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })
})
