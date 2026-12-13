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
    readFlowConversationTurnsUseCase: {
      operation: flowWorkspaceOperations.conversationTurns,
      execute,
      authorize,
    },
  }
})

import { POST } from '@/app/api/flow/workspaces/[workspaceId]/conversation-turns/route'

const workspaceId = 'workspace-1'
const dialogueId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const projection = { workspaceId, dialogueId, items: [], nextAfter: null }

async function request(body: unknown = { dialogueId }, query = '', options?: { rawBody?: string }) {
  const response = await POST(
    new NextRequest(
      `http://localhost/api/flow/workspaces/${workspaceId}/conversation-turns${query}`,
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

describe('POST /api/flow/workspaces/[workspaceId]/conversation-turns', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(projection)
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

  it('defaults the page limit and maps no untrusted scope', async () => {
    expect((await request()).status).toBe(200)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        input: { workspaceId, dialogueId, limit: 50, after: null },
      })
    )
  })

  it.each([
    [{ dialogueId, limit: 0 }, 'zero limit'],
    [{ dialogueId, limit: 101 }, 'over limit'],
    [{ dialogueId, limit: 1.5 }, 'float limit'],
    [{ dialogueId, limit: '50' }, 'string limit'],
    [{ dialogueId, limit: true }, 'boolean limit'],
    [{ dialogueId, limit: null }, 'null limit'],
    [{ dialogueId, actorUserId: 'forged' }, 'extra actor'],
  ])('rejects %s (%s)', async (body, _label) => {
    const response = await request(body)
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid conversation inspector request',
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it('rejects nested cursor extras, parent mismatch and query assertions', async () => {
    const after = {
      organizationId: 'operator-org',
      workspaceId,
      dialogueId,
      createdAt: '2026-12-12T12:34:56.123456Z',
      turnId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      delegation: 'forged',
    }
    expect((await request({ dialogueId, after })).status).toBe(400)
    expect(
      (
        await request({
          dialogueId,
          after: {
            organizationId: 'operator-org',
            workspaceId,
            dialogueId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            createdAt: '2026-12-12T12:34:56.123456Z',
            turnId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
          },
        })
      ).status
    ).toBe(400)
    expect((await request({ dialogueId }, '?tenantId=forged')).status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })

  it('bounds the native JSON envelope before contract parsing', async () => {
    expect((await request(undefined, '', { rawBody: 'x'.repeat(8193) })).status).toBe(413)
    expect(execute).not.toHaveBeenCalled()
  })

  it('fails closed on an invalid application projection', async () => {
    execute.mockResolvedValueOnce({ ...projection, rawPayload: 'secret' })
    expect((await request()).status).toBe(500)
  })
})
