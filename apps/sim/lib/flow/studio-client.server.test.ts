import { idMock, idMockFns, resetIdMock } from '@sim/testing/mocks/id.mock'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getFlowStudioEnabledConfigMock = vi.hoisted(() => vi.fn())

vi.mock('@sim/utils/id', () => idMock)
vi.mock('@/lib/flow/config.server', () => ({
  getFlowStudioEnabledConfig: getFlowStudioEnabledConfigMock,
}))

import {
  requestFlowWorkspaceInitialization,
  requestFlowWorkspaceSummary,
} from '@/lib/flow/studio-client.server'

const workspaceId = 'workspace-306-b1'
const flowTenantId = 'd3bb9df3-1d35-43a5-89dc-edfa0f568f9a'

function request() {
  return requestFlowWorkspaceSummary({
    organizationId: 'operator-org',
    workspaceId,
    actorUserId: 'actor-user',
  })
}

describe('Flow Studio workspace summary client', () => {
  beforeEach(() => {
    resetIdMock()
    getFlowStudioEnabledConfigMock.mockReturnValue({
      enabled: true,
      organizationId: 'operator-org',
      adminToken: 'server-admin-token',
      baseUrl: 'https://flow.internal/',
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('posts only to the fixed private summary endpoint with server authority', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          workspaceId,
          flowTenantId,
          status: 'ready',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(request()).resolves.toEqual({
      workspaceId,
      flowTenantId,
      status: 'ready',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/workspace-summary')
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
    })

    const headers = new Headers(init.headers)
    expect(headers.get('authorization')).toBe('Bearer server-admin-token')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('accept')).toBe('application/json')

    const body = JSON.parse(String(init.body))
    expect(body).toEqual({
      organizationId: 'operator-org',
      workspaceId,
      actorUserId: 'actor-user',
      requestId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      ),
    })
    expect(String(init.body)).not.toContain('server-admin-token')
  })

  it('refuses a non-configured organization before opening the network boundary', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestFlowWorkspaceSummary({
        organizationId: 'foreign-org',
        workspaceId,
        actorUserId: 'actor-user',
      })
    ).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [
      'an empty workspace ID',
      { organizationId: 'operator-org', workspaceId: '', actorUserId: 'actor-user' },
      'operator-org',
    ],
    [
      'a workspace ID containing spaces',
      { organizationId: 'operator-org', workspaceId: 'workspace id', actorUserId: 'actor-user' },
      'operator-org',
    ],
    [
      'a non-ASCII workspace ID',
      { organizationId: 'operator-org', workspaceId: 'workspace-é', actorUserId: 'actor-user' },
      'operator-org',
    ],
    [
      'an overlong workspace ID',
      { organizationId: 'operator-org', workspaceId: 'w'.repeat(161), actorUserId: 'actor-user' },
      'operator-org',
    ],
    [
      'an actor ID containing spaces',
      { organizationId: 'operator-org', workspaceId, actorUserId: 'actor user' },
      'operator-org',
    ],
    [
      'a configured organization ID containing spaces',
      { organizationId: 'operator org', workspaceId, actorUserId: 'actor-user' },
      'operator org',
    ],
  ])('rejects %s before opening the network boundary', async (_label, assertion, configuredOrg) => {
    getFlowStudioEnabledConfigMock.mockReturnValue({
      enabled: true,
      organizationId: configuredOrg,
      adminToken: 'server-admin-token',
      baseUrl: 'https://flow.internal/',
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestFlowWorkspaceSummary(assertion)).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('initializes through the fixed private endpoint using server authority', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ workspaceId, flowTenantId, status: 'ready' }), {
        status: 200,
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestFlowWorkspaceInitialization({
        organizationId: 'operator-org',
        workspaceId,
        actorUserId: 'actor-user',
      })
    ).resolves.toEqual({ workspaceId, flowTenantId, status: 'ready' })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/workspace-initialize')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-admin-token')
    expect(JSON.parse(String(init.body))).toEqual({
      organizationId: 'operator-org',
      workspaceId,
      actorUserId: 'actor-user',
      requestId: expect.any(String),
    })
  })

  it('rejects an unconfigured initialization response rather than claiming success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ workspaceId, flowTenantId: null, status: 'unconfigured' }), {
          status: 200,
        })
      )
    )

    await expect(
      requestFlowWorkspaceInitialization({
        organizationId: 'operator-org',
        workspaceId,
        actorUserId: 'actor-user',
      })
    ).rejects.toMatchObject({ name: 'FlowStudioUnavailableError', code: 'unavailable' })
  })

  it('accepts the strict unconfigured response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            workspaceId,
            flowTenantId: null,
            status: 'unconfigured',
          }),
          { status: 200 }
        )
      )
    )

    await expect(request()).resolves.toEqual({
      workspaceId,
      flowTenantId: null,
      status: 'unconfigured',
    })
  })

  it.each([
    ['an extra field', { workspaceId, flowTenantId, status: 'ready', internal: 'do-not-expose' }],
    ['a mismatched workspace', { workspaceId: 'other-workspace', flowTenantId, status: 'ready' }],
    ['a non-UUID tenant', { workspaceId, flowTenantId: 'tenant-1', status: 'ready' }],
    ['ready with no tenant', { workspaceId, flowTenantId: null, status: 'ready' }],
    ['unconfigured with a tenant', { workspaceId, flowTenantId, status: 'unconfigured' }],
    ['an unknown status', { workspaceId, flowTenantId: null, status: 'pending' }],
  ])('maps %s to a sanitized unavailable error', async (_label, body) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))
    )

    await expect(request()).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
  })

  it.each([
    [404, 'FlowStudioWorkspaceNotFoundError', 'not_found', 'Flow workspace not found'],
    [
      409,
      'FlowStudioReconciliationConflictError',
      'conflict',
      'Flow workspace requires reconciliation',
    ],
    [401, 'FlowStudioUnavailableError', 'unavailable', 'Flow Studio is unavailable'],
    [422, 'FlowStudioUnavailableError', 'unavailable', 'Flow Studio is unavailable'],
    [500, 'FlowStudioUnavailableError', 'unavailable', 'Flow Studio is unavailable'],
    [503, 'FlowStudioUnavailableError', 'unavailable', 'Flow Studio is unavailable'],
  ])('maps HTTP %i without leaking the downstream body', async (status, name, code, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('raw downstream secret', { status }))
    )

    const pending = request()
    await expect(pending).rejects.toMatchObject({ name, code, message })
    await expect(pending).rejects.not.toThrow('raw downstream secret')
  })

  it('maps an oversized response to unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            workspaceId,
            flowTenantId,
            status: 'ready',
            padding: 'x'.repeat(70 * 1024),
          }),
          { status: 200 }
        )
      )
    )

    await expect(request()).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
  })

  it('maps malformed JSON to unavailable without exposing parser text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{not-json', { status: 200 })))

    await expect(request()).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
  })

  it('bounds the downstream request with a timeout', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url, init: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')),
            { once: true }
          )
        })
      })
    )

    const pending = expect(request()).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
    await vi.advanceTimersByTimeAsync(60_000)
    await pending
  })

  it('maps an unexpected internal failure to sanitized internal without opening the network', async () => {
    idMockFns.mockGenerateId.mockImplementationOnce(() => {
      throw new Error('private request-id failure')
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(request()).rejects.toMatchObject({
      name: 'FlowStudioInternalError',
      code: 'internal',
      message: 'Flow Studio request failed',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps redirect refusal/network failure to unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed on redirect')))

    await expect(request()).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
  })
})
