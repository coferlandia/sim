import { createHash } from 'node:crypto'
import { idMock, idMockFns, resetIdMock } from '@sim/testing/mocks/id.mock'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getFlowStudioEnabledConfigMock = vi.hoisted(() => vi.fn())

vi.mock('@sim/utils/id', () => idMock)
vi.mock('@/lib/flow/config.server', () => ({
  getFlowStudioEnabledConfig: getFlowStudioEnabledConfigMock,
}))

import {
  requestFlowBlaPackagePreview,
  requestFlowConversationDetail,
  requestFlowConversationList,
  requestFlowConversationTurns,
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

const previewPayload = '{\n  "applicationId": "demo",\n  "note": "  keep whitespace é  "\n}\n'

function digestPayload(payload: string): string {
  return createHash('sha256').update(Buffer.from(payload, 'utf8')).digest('hex')
}

function previewProjection(payload: string, overrides: Record<string, unknown> = {}) {
  return {
    workspaceId,
    payloadSha256: digestPayload(payload),
    applicationId: 'demo',
    packageVersion: '1.0.0',
    applicationContractHash: 'a'.repeat(64),
    corpusSemanticHash: 'b'.repeat(64),
    flows: [
      {
        flowId: 'main',
        flowVersion: 1,
        semanticHash: 'c'.repeat(64),
        startable: true,
      },
    ],
    declaredActions: [
      {
        name: 'lookup',
        version: 2,
        resultCodes: ['ok', 'not_found'],
      },
    ],
    slotCount: 3,
    ...overrides,
  }
}

function preview(payload = previewPayload) {
  return requestFlowBlaPackagePreview({
    organizationId: 'operator-org',
    workspaceId,
    actorUserId: 'actor-user',
    payload,
  })
}

describe('Flow Studio BLA package preview client', () => {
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

  it('preserves the original payload text and sends only the fixed private preview envelope', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      return new Response(JSON.stringify(previewProjection(body.payload)), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(preview()).resolves.toEqual(previewProjection(previewPayload))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/bla-package-preview')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-admin-token')

    const body = JSON.parse(String(init.body))
    expect(body).toEqual({
      assertion: {
        organizationId: 'operator-org',
        workspaceId,
        actorUserId: 'actor-user',
        requestId: expect.any(String),
      },
      payload: previewPayload,
    })
    expect(body.payload).toBe(previewPayload)
    expect(String(init.body)).not.toContain('server-admin-token')
  })

  it('accepts exactly 1 MiB of UTF-8 payload and hashes the decoded payload string', async () => {
    const payload = 'é'.repeat(512 * 1024)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url, init: RequestInit) => {
        const body = JSON.parse(String(init.body))
        return new Response(JSON.stringify(previewProjection(body.payload)), { status: 200 })
      })
    )

    await expect(preview(payload)).resolves.toMatchObject({
      workspaceId,
      payloadSha256: digestPayload(payload),
    })
  })

  it.each([
    ['more than 1 MiB of UTF-8', 'a'.repeat(1024 * 1024 + 1), 'payload_too_large'],
    ['a lone UTF-16 surrogate', '\ud800', 'validation'],
  ])('rejects %s before opening the network boundary', async (_label, payload, code) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(preview(payload)).rejects.toMatchObject({ code })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sanitizes an unexpected local configuration failure as internal before opening the network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    getFlowStudioEnabledConfigMock.mockImplementationOnce(() => {
      throw new Error('sensitive configuration detail')
    })

    await expect(preview()).rejects.toMatchObject({
      code: 'internal',
      message: 'Flow Studio request failed',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a foreign configured organization before validating or sending the package', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestFlowBlaPackagePreview({
        organizationId: 'foreign-org',
        workspaceId,
        actorUserId: 'actor-user',
        payload: previewPayload,
      })
    ).rejects.toMatchObject({ code: 'unavailable', message: 'Flow Studio is unavailable' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [
      'workspace mismatch',
      (payload: string) => previewProjection(payload, { workspaceId: 'other' }),
    ],
    [
      'payload digest mismatch',
      (payload: string) => previewProjection(payload, { payloadSha256: 'd'.repeat(64) }),
    ],
    [
      'uppercase digest',
      (payload: string) => previewProjection(payload, { payloadSha256: 'A'.repeat(64) }),
    ],
    [
      'unsafe integer',
      (payload: string) => previewProjection(payload, { slotCount: Number.MAX_SAFE_INTEGER + 1 }),
    ],
    [
      'extra nested field',
      (payload: string) =>
        previewProjection(payload, {
          flows: [
            {
              flowId: 'main',
              flowVersion: 1,
              semanticHash: 'c'.repeat(64),
              startable: true,
              internal: true,
            },
          ],
        }),
    ],
  ])('fails closed on %s', async (_label, makeBody) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify(makeBody(previewPayload)), { status: 200 }))
    )

    await expect(preview()).rejects.toMatchObject({
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
  })

  it('rejects malformed UTF-8 and malformed JSON without leaking parser details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response(Uint8Array.from([0xc3, 0x28]), { status: 200 }))
    )
    await expect(preview()).rejects.toMatchObject({ code: 'unavailable' })

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response('{not-json', { status: 200 }))
    )
    await expect(preview()).rejects.toMatchObject({ code: 'unavailable' })
  })

  it.each([
    [400, 'bla_preview_package_invalid', 'validation', 'BLA package is invalid'],
    [400, 'bla_preview_response_too_large', 'validation', 'BLA preview response is too large'],
    [413, 'bla_preview_package_too_large', 'payload_too_large', 'BLA package is too large'],
    [404, 'workspace_not_found', 'not_found', 'Flow workspace not found'],
  ])('maps only the exact downstream %i/%s pair', async (status, detail, code, message) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail }), { status }))
    )

    await expect(preview()).rejects.toMatchObject({ code, message })
  })

  it.each([
    [400, 'unknown_detail'],
    [413, 'bla_preview_package_invalid'],
    [404, 'bla_preview_package_invalid'],
    [401, 'workspace_not_found'],
    [409, 'reconciliation_required'],
    [500, 'bla_preview_unavailable'],
    [503, 'bla_preview_unavailable'],
  ])('sanitizes unrecognized downstream %i/%s as unavailable', async (status, detail) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail }), { status }))
    )

    await expect(preview()).rejects.toMatchObject({
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
  })

  it('bounds both streamed success and error bodies at 64 KiB even with understated length', async () => {
    const oversized = 'x'.repeat(64 * 1024 + 1)
    const makeResponse = (status: number) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(oversized))
            controller.close()
          },
        }),
        { status, headers: { 'content-length': '1' } }
      )

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(makeResponse(200)))
    await expect(preview()).rejects.toMatchObject({ code: 'unavailable' })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(makeResponse(400)))
    await expect(preview()).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('bounds the downstream preview request with the existing timeout', async () => {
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

    const pending = expect(preview()).rejects.toMatchObject({
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
    await vi.advanceTimersByTimeAsync(60_000)
    await pending
  })
})

describe('Flow Studio conversation evidence client', () => {
  const organizationId = 'operator-org'
  const actorUserId = 'actor-user'
  const dialogueId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const publicationId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
  const turnId = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
  const createdAt = '2026-12-12T12:34:56.123456Z'
  const updatedAt = '2026-12-12T12:34:56.123457Z'
  const assertion = { organizationId, workspaceId, actorUserId }
  const dialogue = {
    dialogueId,
    publicationId,
    workflowId: 'workflow-client-a',
    publicationVersion: 1,
    publicationStatus: 'retired',
    applicationId: 'secretaria',
    packageVersion: 'calma-portability-v1',
    applicationContractHash: 'a'.repeat(64),
    corpusSemanticHash: 'b'.repeat(64),
    modelRouteVersionId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
    modelCapabilityVersion: 1,
    runtimeVersion: 'bla-v1',
    schemaVersion: 4,
    boundary: 'wait_user',
    stateRevision: '9007199254740993',
    createdAt,
    updatedAt,
  }
  const turn = {
    turnId,
    dialogueId,
    publicationId,
    traceId: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
    boundary: 'wait_user',
    stateRevisionBefore: '9007199254740992',
    stateRevisionAfter: '9007199254740993',
    createdAt: updatedAt,
  }
  const before = { organizationId, workspaceId, updatedAt, dialogueId }
  const after = { organizationId, workspaceId, dialogueId, createdAt: updatedAt, turnId }

  beforeEach(() => {
    resetIdMock()
    getFlowStudioEnabledConfigMock.mockReturnValue({
      enabled: true,
      organizationId,
      adminToken: 'server-admin-token',
      baseUrl: 'https://flow.internal/',
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('preserves historical publication identity, microseconds and bigint revision in list pages', async () => {
    const page = { workspaceId, status: 'ready', items: [dialogue], nextBefore: before }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(page)))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).resolves.toEqual(page)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/conversation-list')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-admin-token')
    expect(JSON.parse(String(init.body))).toEqual({
      assertion: { ...assertion, requestId: expect.any(String) },
      limit: 1,
      before: null,
    })
  })

  it('correlates detail with the requested dialogue', async () => {
    const result = { workspaceId, dialogue }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result)))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestFlowConversationDetail({ ...assertion, dialogueId })).resolves.toEqual(
      result
    )
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/conversation-detail')
    expect(JSON.parse(String(init.body))).toEqual({
      assertion: { ...assertion, requestId: expect.any(String) },
      dialogueId,
    })
  })

  it('preserves exact turn cursor and revisions in the requested dialogue', async () => {
    const page = { workspaceId, dialogueId, items: [turn], nextAfter: after }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(page)))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestFlowConversationTurns({ ...assertion, dialogueId, limit: 1, after: null })
    ).resolves.toEqual(page)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/conversation-turns')
    expect(JSON.parse(String(init.body))).toEqual({
      assertion: { ...assertion, requestId: expect.any(String) },
      dialogueId,
      limit: 1,
      after: null,
    })
  })

  it.each([
    { workspaceId: 'other-workspace', status: 'ready', items: [dialogue], nextBefore: null },
    {
      workspaceId,
      status: 'ready',
      items: [{ ...dialogue, stateRevision: 9007199254740992 }],
      nextBefore: null,
    },
    {
      workspaceId,
      status: 'ready',
      items: [{ ...dialogue, rawState: 'must-not-expose' }],
      nextBefore: null,
    },
    { workspaceId, status: 'unconfigured', items: [dialogue], nextBefore: null },
    {
      workspaceId,
      status: 'ready',
      items: [dialogue],
      nextBefore: { ...before, workspaceId: 'other-workspace' },
    },
  ])('fails closed on inconsistent or unsupported list evidence', async (page) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(page))))

    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).rejects.toMatchObject({ name: 'FlowStudioUnavailableError', code: 'unavailable' })
  })

  it('rejects a turn row for a different dialogue despite a matching outer scope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            workspaceId,
            dialogueId,
            items: [{ ...turn, dialogueId: publicationId }],
            nextAfter: null,
          })
        )
      )
    )

    await expect(
      requestFlowConversationTurns({ ...assertion, dialogueId, limit: 1, after: null })
    ).rejects.toMatchObject({ name: 'FlowStudioUnavailableError', code: 'unavailable' })
  })
})
