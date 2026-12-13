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
    readFlowConversationDetailUseCase: {
      operation: flowWorkspaceOperations.conversationDetail,
      execute,
      authorize,
    },
  }
})

import { POST } from '@/app/api/flow/workspaces/[workspaceId]/conversation-detail/route'

const workspaceId = 'workspace-1'
const dialogueId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const dialogue = {
  dialogueId,
  publicationId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  workflowId: 'workflow-1',
  publicationVersion: 1,
  publicationStatus: 'retired',
  applicationId: 'secretaria',
  packageVersion: 'v1',
  applicationContractHash: 'a'.repeat(64),
  corpusSemanticHash: 'b'.repeat(64),
  modelRouteVersionId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
  modelCapabilityVersion: 1,
  runtimeVersion: 'bla-v1',
  schemaVersion: 1,
  boundary: 'wait_user',
  stateRevision: '9007199254740993',
  createdAt: '2026-12-12T12:34:56.123456Z',
  updatedAt: '2026-12-12T12:34:56.123457Z',
}
const projection = { workspaceId, dialogue }

async function request(body: unknown = { dialogueId }, query = '', options?: { rawBody?: string }) {
  const response = await POST(
    new NextRequest(
      `http://localhost/api/flow/workspaces/${workspaceId}/conversation-detail${query}`,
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

describe('POST /api/flow/workspaces/[workspaceId]/conversation-detail', () => {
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

  it('maps only the canonical dialogue id into the authorized use case', async () => {
    expect((await request()).status).toBe(200)
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        input: { workspaceId, dialogueId },
      })
    )
  })

  it.each([
    [{ dialogueId: 'not-a-uuid' }, 'bad uuid'],
    [{ dialogueId: dialogueId.toUpperCase() }, 'non-canonical uuid'],
    [{ dialogueId, limit: 50 }, 'list-only field'],
    [{ dialogueId, tenantId: 'forged' }, 'extra tenant'],
  ])('rejects %s (%s)', async (body, _label) => {
    const response = await request(body)
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid conversation inspector request',
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it('rejects query assertions and oversized bodies', async () => {
    expect((await request({ dialogueId }, '?actorUserId=forged')).status).toBe(400)
    expect((await request(undefined, '', { rawBody: 'x'.repeat(8193) })).status).toBe(413)
    expect(execute).not.toHaveBeenCalled()
  })

  it('fails closed on an invalid application projection', async () => {
    execute.mockResolvedValueOnce({ ...projection, rawState: 'secret' })
    expect((await request()).status).toBe(500)
  })
})
