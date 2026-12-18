import { authMockFns } from '@sim/testing'
import { createRouteContext } from '@sim/testing/helpers/http'
import { rateLimiterMock, rateLimiterMockFns } from '@sim/testing/mocks/rate-limiter.mock'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, authorize } = vi.hoisted(() => ({ execute: vi.fn(), authorize: vi.fn() }))

vi.mock('@/lib/core/rate-limiter', () => rateLimiterMock)
vi.mock('@/lib/flow/application/read-usage-summary', async () => {
  const { flowWorkspaceOperations } = await import('@/lib/flow/application/operations')
  return {
    readFlowUsageSummaryUseCase: {
      operation: flowWorkspaceOperations.usageSummary,
      execute,
      authorize,
    },
  }
})

import { POST } from '@/app/api/flow/workspaces/[workspaceId]/usage-summary/route'

const workspaceId = 'workspace-1'
const input = {
  fromAt: '2026-12-12T00:00:00.000000Z',
  toAt: '2026-12-13T00:00:00.000000Z',
}
const unconfigured = {
  workspaceId,
  status: 'unconfigured',
  scope: 'tenant',
  workflowId: null,
  summary: null,
}

async function request(body: unknown = input, query = '', rawBody?: string) {
  const response = await POST(
    new NextRequest(
      `http://localhost/api/flow/workspaces/${workspaceId}/usage-summary${query}`,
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

describe('POST /api/flow/workspaces/[workspaceId]/usage-summary', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(unconfigured)
    authorize.mockReset().mockResolvedValue(undefined)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-1', email: 'operator@example.invalid' },
      session: { id: 'session-1' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockReset().mockResolvedValue(null)
  })

  it('requires session and user rate admission before protected work', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(execute).not.toHaveBeenCalled()
  })

  it('preserves unconfigured as distinct from known zero usage', async () => {
    const response = await request()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(unconfigured)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: { kind: 'session', userId: 'operator-1', sessionId: 'session-1' },
        input: { workspaceId, ...input },
      })
    )
  })

  it.each([
    [{ ...input, toAt: '2027-01-13T00:00:00.000000Z' }, 'overlong range'],
    [{ ...input, provider: 'x'.repeat(81) }, 'oversized provider filter'],
    [{ ...input, tenantId: 'forged' }, 'extra scope assertion'],
  ])('rejects %s (%s)', async (body) => {
    expect((await request(body)).status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })

  it('bounds the request body before contract parsing', async () => {
    expect((await request(undefined, '', 'x'.repeat(8193))).status).toBe(413)
    expect(execute).not.toHaveBeenCalled()
  })

  it('fails closed on an invalid application projection', async () => {
    execute.mockResolvedValueOnce({ ...unconfigured, privatePayload: 'secret' })
    const response = await request()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('secret')
  })
})
