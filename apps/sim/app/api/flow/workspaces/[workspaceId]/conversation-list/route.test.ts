import { authMockFns } from '@sim/testing'
import { createRouteContext } from '@sim/testing/helpers/http'
import { rateLimiterMock, rateLimiterMockFns } from '@sim/testing/mocks/rate-limiter.mock'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { execute, authorize } = vi.hoisted(() => ({ execute: vi.fn(), authorize: vi.fn() }))

vi.mock('@/lib/core/rate-limiter', () => rateLimiterMock)
vi.mock('@/lib/flow/application/read-conversations', async () => {
  const { flowWorkspaceOperations } = await import('@/lib/flow/application/operations')
  return {
    readFlowConversationListUseCase: {
      operation: flowWorkspaceOperations.conversationList,
      execute,
      authorize,
    },
  }
})

import { POST } from '@/app/api/flow/workspaces/[workspaceId]/conversation-list/route'

const workspaceId = 'workspace-1'
const page = { workspaceId, status: 'unconfigured', items: [], nextBefore: null }

async function request(body: unknown = {}, query = '', options?: { rawBody?: string }) {
  const response = await POST(
    new NextRequest(
      `http://localhost/api/flow/workspaces/${workspaceId}/conversation-list${query}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: options?.rawBody ?? JSON.stringify(body),
      }
    ),
    createRouteContext({ workspaceId })
  )
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return response
}

describe('POST /api/flow/workspaces/[workspaceId]/conversation-list', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(page)
    authorize.mockReset().mockResolvedValue(undefined)
    authMockFns.mockGetSession.mockReset().mockResolvedValue({
      user: { id: 'operator-1', email: 'operator@example.invalid' },
      session: { id: 'session-1' },
    })
    rateLimiterMockFns.mockEnforceUserRateLimit.mockClear().mockResolvedValue(null)
  })

  it('requires session and rate admission before the application use case', async () => {
    authMockFns.mockGetSession.mockResolvedValueOnce(null)
    expect((await request()).status).toBe(401)
    rateLimiterMockFns.mockEnforceUserRateLimit.mockResolvedValueOnce(
      NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    )
    expect((await request()).status).toBe(429)
    expect(execute).not.toHaveBeenCalled()
  })

  it('defaults the bounded page and derives scope only from native context', async () => {
    const response = await request()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(page)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: { kind: 'session', userId: 'operator-1', sessionId: 'session-1' },
        input: { workspaceId, limit: 50, before: null },
      })
    )
  })

  it.each([
    [{ limit: 0 }, 'zero limit'],
    [{ limit: 101 }, 'over limit'],
    [{ limit: 1.5 }, 'float limit'],
    [{ limit: '50' }, 'string limit'],
    [{ limit: true }, 'boolean limit'],
    [{ limit: null }, 'null limit'],
    [{ actorUserId: 'forged' }, 'extra actor'],
    [{ tenantId: 'forged' }, 'extra tenant'],
  ])('rejects %s (%s) with the fixed validation envelope', async (body, _label) => {
    const response = await request(body)
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid conversation inspector request',
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it('rejects nested cursor extras and query assertions', async () => {
    const cursor = {
      organizationId: 'operator-org',
      workspaceId,
      updatedAt: '2026-12-12T12:34:56.123456Z',
      dialogueId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      tenantId: 'forged',
    }
    expect((await request({ before: cursor })).status).toBe(400)
    expect((await request({}, '?actorUserId=forged')).status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })

  it('bounds the native JSON envelope before contract parsing', async () => {
    const response = await request(undefined, '', { rawBody: 'x'.repeat(8193) })
    expect(response.status).toBe(413)
    expect(execute).not.toHaveBeenCalled()
  })

  it('fails closed on an invalid application projection', async () => {
    execute.mockResolvedValueOnce({ ...page, tenantId: 'secret' })
    expect((await request()).status).toBe(500)
  })
})
