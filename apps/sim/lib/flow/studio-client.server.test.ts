import { createHash } from 'node:crypto'
import { idMock, idMockFns, resetIdMock } from '@sim/testing/mocks/id.mock'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getFlowStudioEnabledConfigMock = vi.hoisted(() => vi.fn())

vi.mock('@sim/utils/id', () => idMock)
vi.mock('@/lib/flow/config.server', () => ({
  getFlowStudioEnabledConfig: getFlowStudioEnabledConfigMock,
}))

import {
  flowConversationListResponseSchema,
  flowConversationTurnsResponseSchema,
  flowNativeInstallProvenanceSchema,
} from '@/lib/flow/contracts'
import {
  requestFlowBlaDemoPublication,
  requestFlowBlaPackagePreview,
  requestFlowBlaWorkbench,
  requestFlowConversationDetail,
  requestFlowConversationList,
  requestFlowConversationTurns,
  requestFlowModelLabCapabilities,
  requestFlowModelLabRollback,
  requestFlowModelLabSave,
  requestFlowModelLabSnapshot,
  requestFlowUsageSummary,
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

describe('Flow Studio BLA demo publication client', () => {
  beforeEach(() => {
    resetIdMock()
    getFlowStudioEnabledConfigMock.mockReturnValue({
      enabled: true,
      organizationId: 'operator-org',
      adminToken: 'server-admin-token',
      baseUrl: 'https://flow.internal/',
    })
  })

  it('sends only verified native import facts to the fixed private publication endpoint', async () => {
    const response = {
      workspaceId,
      workflowId: 'destination-workflow',
      publicationId: '7be6d84b-636f-447e-b2ab-6c1226c0c775',
      publicationVersion: 1,
      status: 'active',
      routeVersionId: '23fb2276-65fc-45fa-8da7-064e4e49e0f3',
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(response), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const provenance = {
      verified: true,
      sourceWorkspaceId: 'library-workspace',
      sourceWorkflowId: 'library-workflow',
      sourceDeploymentVersionId: 'internal-deployment-id',
      sourceVersion: 1,
      sourceExportSha256: 'a'.repeat(64),
      destinationWorkspaceId: workspaceId,
      destinationWorkflowId: response.workflowId,
      requestId: 'h1-bla-product-demo-v1-client-a',
      requestHash: 'b'.repeat(64),
      operationId: 'operation-id',
      previewFingerprint: 'c'.repeat(64),
      mappingSha256: 'd'.repeat(64),
      destinationDraftSha256: 'e'.repeat(64),
    } as const
    expect(
      flowNativeInstallProvenanceSchema.safeParse({
        sourceWorkspaceId: provenance.sourceWorkspaceId,
        sourceWorkflowId: provenance.sourceWorkflowId,
        sourceVersion: provenance.sourceVersion,
        sourceExportSha256: provenance.sourceExportSha256,
        destinationWorkspaceId: provenance.destinationWorkspaceId,
        destinationWorkflowId: provenance.destinationWorkflowId,
        requestId: provenance.requestId,
        requestHash: provenance.requestHash,
        operationId: provenance.operationId,
        previewFingerprint: provenance.previewFingerprint,
        mappingSha256: provenance.mappingSha256,
        destinationDraftFingerprint: provenance.destinationDraftSha256,
      }).success
    ).toBe(true)

    await expect(
      requestFlowBlaDemoPublication({
        organizationId: 'operator-org',
        workspaceId,
        actorUserId: 'actor-user',
        sourceWorkspaceId: 'library-workspace',
        sourceWorkflowId: 'library-workflow',
        requestId: provenance.requestId,
        destinationWorkflowId: response.workflowId,
        expectedRouteVersionId: response.routeVersionId,
        provenance,
      })
    ).resolves.toEqual(response)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/bla-demo-publication')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-admin-token')
    expect(JSON.parse(String(init.body))).toEqual({
      assertion: {
        organizationId: 'operator-org',
        workspaceId,
        actorUserId: 'actor-user',
        requestId: expect.any(String),
      },
      provenance: {
        sourceWorkspaceId: 'library-workspace',
        sourceWorkflowId: 'library-workflow',
        sourceVersion: 1,
        sourceExportSha256: 'a'.repeat(64),
        destinationWorkspaceId: workspaceId,
        destinationWorkflowId: response.workflowId,
        requestId: 'h1-bla-product-demo-v1-client-a',
        requestHash: 'b'.repeat(64),
        operationId: 'operation-id',
        previewFingerprint: 'c'.repeat(64),
        mappingSha256: 'd'.repeat(64),
        destinationDraftFingerprint: 'e'.repeat(64),
      },
      expectedRouteVersionId: response.routeVersionId,
    })
    expect(String(init.body)).not.toContain('internal-deployment-id')
    expect(String(init.body)).not.toContain('server-admin-token')
  })

  it('refuses an invalid route pin before opening the private transport', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestFlowBlaDemoPublication({
        organizationId: 'operator-org',
        workspaceId,
        actorUserId: 'actor-user',
        sourceWorkspaceId: 'library-workspace',
        sourceWorkflowId: 'library-workflow',
        requestId: 'h1-bla-product-demo-v1-client-a',
        destinationWorkflowId: 'destination-workflow',
        expectedRouteVersionId: 'caller-selected-route',
        provenance: {
          verified: true,
          sourceWorkspaceId: 'library-workspace',
          sourceWorkflowId: 'library-workflow',
          sourceDeploymentVersionId: 'internal-deployment-id',
          sourceVersion: 1,
          sourceExportSha256: 'a'.repeat(64),
          destinationWorkspaceId: workspaceId,
          destinationWorkflowId: 'destination-workflow',
          requestId: 'h1-bla-product-demo-v1-client-a',
          requestHash: 'b'.repeat(64),
          operationId: 'operation-id',
          previewFingerprint: 'c'.repeat(64),
          mappingSha256: 'd'.repeat(64),
          destinationDraftSha256: 'e'.repeat(64),
        },
      })
    ).rejects.toMatchObject({ name: 'FlowStudioUnavailableError' })
    expect(fetchMock).not.toHaveBeenCalled()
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

  it('preserves exact persisted model evidence and rejects incomplete evidence', async () => {
    const modelEvidence = {
      executionId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      status: 'completed',
      nativeExecutionIdAttested: 'native-execution-1',
      attemptCount: 1,
      attempts: [
        {
          attemptIndex: 1,
          provider: 'fixture-provider',
          model: 'fixture-model',
          status: 'completed',
          reportedCost: '0',
          estimatedCost: null,
          estimatedCostBasis: null,
        },
      ],
    }
    const page = { workspaceId, dialogueId, items: [{ ...turn, modelEvidence }], nextAfter: null }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(page))))

    await expect(
      requestFlowConversationTurns({ ...assertion, dialogueId, limit: 1, after: null })
    ).resolves.toEqual(page)

    const invalidPage = {
      ...page,
      items: [{ ...turn, modelEvidence: { ...modelEvidence, attemptCount: 2 } }],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(invalidPage))))
    await expect(
      requestFlowConversationTurns({ ...assertion, dialogueId, limit: 1, after: null })
    ).rejects.toMatchObject({ name: 'FlowStudioUnavailableError' })
  })

  it('keeps Usage scope and known-unconfigured status in the typed response', async () => {
    const input = {
      fromAt: '2026-12-12T00:00:00.000000Z',
      toAt: '2026-12-13T00:00:00.000000Z',
    }
    const result = {
      workspaceId,
      status: 'unconfigured',
      scope: 'tenant',
      workflowId: null,
      summary: null,
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result)))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestFlowUsageSummary({ ...assertion, ...input })).resolves.toEqual(result)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/usage-summary')
    expect(JSON.parse(String(init.body))).toEqual({
      assertion: { ...assertion, requestId: expect.any(String) },
      ...input,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects an overlong Usage window before opening the transport', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      requestFlowUsageSummary({
        ...assertion,
        fromAt: '2026-12-01T00:00:00.000000Z',
        toAt: '2027-01-02T00:00:00.000000Z',
      })
    ).rejects.toMatchObject({ name: 'FlowStudioUnavailableError' })
    expect(fetchMock).not.toHaveBeenCalled()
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

  function uuidFor(index: number): string {
    return `00000000-0000-0000-0000-${index.toString(16).padStart(12, '0')}`
  }

  it('accepts bounded Unicode code points but rejects lone surrogates and out-of-range database values', async () => {
    const astral = { ...dialogue, workflowId: '😀'.repeat(160) }
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ workspaceId, status: 'ready', items: [astral], nextBefore: null })
          )
        )
    )
    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).resolves.toMatchObject({ items: [{ workflowId: '😀'.repeat(160) }] })

    for (const invalidDialogue of [
      { ...dialogue, workflowId: '\ud800' },
      { ...dialogue, publicationVersion: 2_147_483_648 },
      { ...dialogue, schemaVersion: 2_147_483_648 },
      { ...dialogue, stateRevision: '9223372036854775808' },
      { ...dialogue, stateRevision: 'not-a-revision' },
    ]) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              workspaceId,
              status: 'ready',
              items: [invalidDialogue],
              nextBefore: null,
            })
          )
        )
      )
      await expect(
        requestFlowConversationList({ ...assertion, limit: 1, before: null })
      ).rejects.toMatchObject({ code: 'unavailable' })
    }
  })

  it('caps list and turn response schemas at 100 structural rows', () => {
    const dialogues = Array.from({ length: 101 }, (_, index) => ({
      ...dialogue,
      dialogueId: uuidFor(index + 1),
    }))
    const turns = Array.from({ length: 101 }, (_, index) => ({
      ...turn,
      turnId: uuidFor(index + 1),
    }))

    expect(
      flowConversationListResponseSchema.safeParse({
        workspaceId,
        status: 'ready',
        items: dialogues,
        nextBefore: null,
      }).success
    ).toBe(false)
    expect(
      flowConversationTurnsResponseSchema.safeParse({
        workspaceId,
        dialogueId,
        items: turns,
        nextAfter: null,
      }).success
    ).toBe(false)
  })

  it.each([
    [
      'a non-full list page with a next cursor',
      {
        request: { ...assertion, limit: 2, before: null },
        response: { workspaceId, status: 'ready', items: [dialogue], nextBefore: before },
      },
    ],
    [
      'duplicate dialogue ids',
      {
        request: { ...assertion, limit: 2, before: null },
        response: {
          workspaceId,
          status: 'ready',
          items: [dialogue, dialogue],
          nextBefore: null,
        },
      },
    ],
    [
      'non-descending dialogue keys',
      {
        request: { ...assertion, limit: 2, before: null },
        response: {
          workspaceId,
          status: 'ready',
          items: [
            { ...dialogue, dialogueId: uuidFor(1), updatedAt: '2026-12-12T12:34:56.123456Z' },
            { ...dialogue, dialogueId: uuidFor(2), updatedAt: '2026-12-12T12:34:56.123457Z' },
          ],
          nextBefore: null,
        },
      },
    ],
    [
      'a row not strictly before the input cursor',
      {
        request: { ...assertion, limit: 1, before },
        response: { workspaceId, status: 'ready', items: [dialogue], nextBefore: null },
      },
    ],
    [
      'a next cursor that is not the last visible dialogue key',
      {
        request: { ...assertion, limit: 2, before: null },
        response: {
          workspaceId,
          status: 'ready',
          items: [
            { ...dialogue, dialogueId: uuidFor(2), updatedAt: '2026-12-12T12:34:56.123458Z' },
            { ...dialogue, dialogueId: uuidFor(1), updatedAt: '2026-12-12T12:34:56.123456Z' },
          ],
          nextBefore: {
            organizationId,
            workspaceId,
            updatedAt: '2026-12-12T12:34:56.123458Z',
            dialogueId: uuidFor(2),
          },
        },
      },
    ],
  ])('fails closed on %s', async (_label, fixture) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture.response)))
    )
    await expect(requestFlowConversationList(fixture.request)).rejects.toMatchObject({
      code: 'unavailable',
    })
  })

  it.each([
    [
      'a non-full turn page with a next cursor',
      {
        request: { ...assertion, dialogueId, limit: 2, after: null },
        response: { workspaceId, dialogueId, items: [turn], nextAfter: after },
      },
    ],
    [
      'duplicate turn ids',
      {
        request: { ...assertion, dialogueId, limit: 2, after: null },
        response: { workspaceId, dialogueId, items: [turn, turn], nextAfter: null },
      },
    ],
    [
      'non-ascending turn keys',
      {
        request: { ...assertion, dialogueId, limit: 2, after: null },
        response: {
          workspaceId,
          dialogueId,
          items: [
            { ...turn, turnId: uuidFor(2), createdAt: '2026-12-12T12:34:56.123458Z' },
            { ...turn, turnId: uuidFor(1), createdAt: '2026-12-12T12:34:56.123456Z' },
          ],
          nextAfter: null,
        },
      },
    ],
    [
      'a row not strictly after the input cursor',
      {
        request: { ...assertion, dialogueId, limit: 1, after },
        response: { workspaceId, dialogueId, items: [turn], nextAfter: null },
      },
    ],
    [
      'a next cursor that is not the last visible turn key',
      {
        request: { ...assertion, dialogueId, limit: 2, after: null },
        response: {
          workspaceId,
          dialogueId,
          items: [
            { ...turn, turnId: uuidFor(1), createdAt: '2026-12-12T12:34:56.123456Z' },
            { ...turn, turnId: uuidFor(2), createdAt: '2026-12-12T12:34:56.123458Z' },
          ],
          nextAfter: {
            organizationId,
            workspaceId,
            dialogueId,
            createdAt: '2026-12-12T12:34:56.123456Z',
            turnId: uuidFor(1),
          },
        },
      },
    ],
  ])('fails closed on %s', async (_label, fixture) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture.response)))
    )
    await expect(requestFlowConversationTurns(fixture.request)).rejects.toMatchObject({
      code: 'unavailable',
    })
  })

  it('rejects configured organization and cursor scope mismatches before fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestFlowConversationList({
        organizationId: 'foreign-org',
        workspaceId,
        actorUserId,
        limit: 1,
        before: null,
      })
    ).rejects.toMatchObject({ code: 'unavailable' })

    await expect(
      requestFlowConversationList({
        ...assertion,
        limit: 1,
        before: { ...before, workspaceId: 'other-workspace' },
      })
    ).rejects.toMatchObject({ code: 'unavailable' })

    await expect(
      requestFlowConversationTurns({
        ...assertion,
        dialogueId,
        limit: 1,
        after: { ...after, dialogueId: publicationId },
      })
    ).rejects.toMatchObject({ code: 'unavailable' })

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [
      400,
      'conversation_inspector_request_invalid',
      'validation',
      'Invalid conversation inspector request',
    ],
    [
      413,
      'conversation_inspector_request_too_large',
      'payload_too_large',
      'Conversation inspector request is too large',
    ],
    [404, 'workspace_not_found', 'not_found', 'Flow workspace not found'],
    [404, 'conversation_not_found', 'not_found', 'Flow conversation not found'],
    [409, 'reconciliation_required', 'conflict', 'Flow workspace requires reconciliation'],
    [503, 'conversation_inspector_unavailable', 'unavailable', 'Flow Studio is unavailable'],
    [401, 'unauthorized', 'unavailable', 'Flow Studio is unavailable'],
    [500, 'conversation_inspector_unavailable', 'internal', 'Flow Studio request failed'],
  ])(
    'maps only the exact conversation downstream %i/%s pair',
    async (status, detail, code, message) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail }), { status }))
      )

      await expect(
        requestFlowConversationList({ ...assertion, limit: 1, before: null })
      ).rejects.toMatchObject({ code, message })
    }
  )

  it.each([
    [400, 'unknown_detail'],
    [413, 'conversation_inspector_request_invalid'],
    [404, 'conversation_inspector_request_invalid'],
    [409, 'conversation_inspector_unavailable'],
    [500, 'unknown_detail'],
  ])('sanitizes unknown conversation downstream %i/%s pairs', async (status, detail) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail }), { status }))
    )
    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).rejects.toMatchObject({ code: 'unavailable', message: 'Flow Studio is unavailable' })
  })

  it('bounds streamed conversation responses at 512 KiB with lying or absent content length', async () => {
    const oversized = new TextEncoder().encode('x'.repeat(512 * 1024 + 1))
    const response = (headers?: HeadersInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(oversized)
            controller.close()
          },
        }),
        { status: 200, headers }
      )

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({ 'content-length': '1' })))
    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).rejects.toMatchObject({ code: 'unavailable' })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response()))
    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('rejects non-decimal turn revisions without leaking BigInt parsing errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            workspaceId,
            dialogueId,
            items: [{ ...turn, stateRevisionBefore: 'not-a-revision' }],
            nextAfter: null,
          })
        )
      )
    )

    await expect(
      requestFlowConversationTurns({ ...assertion, dialogueId, limit: 1, after: null })
    ).rejects.toMatchObject({ code: 'unavailable', message: 'Flow Studio is unavailable' })
  })

  it('rejects malformed UTF-8 and malformed conversation JSON without parser leakage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response(Uint8Array.from([0xc3, 0x28]), { status: 200 }))
    )
    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).rejects.toMatchObject({ code: 'unavailable', message: 'Flow Studio is unavailable' })

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response('{not-json', { status: 200 }))
    )
    await expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).rejects.toMatchObject({ code: 'unavailable', message: 'Flow Studio is unavailable' })
  })

  it('applies the five second timeout while reading the conversation response body', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"workspaceId":"partial'))
            },
          })
        )
      )
    )

    const pending = expect(
      requestFlowConversationList({ ...assertion, limit: 1, before: null })
    ).rejects.toMatchObject({ code: 'unavailable', message: 'Flow Studio is unavailable' })
    await vi.advanceTimersByTimeAsync(60_000)
    await pending
  })

  it('keeps the server credential out of the body, bounds the outgoing envelope and never retries', async () => {
    const maxOrganizationId = 'o'.repeat(160)
    const maxWorkspaceId = 'w'.repeat(160)
    const maxActorUserId = 'a'.repeat(160)
    getFlowStudioEnabledConfigMock.mockReturnValue({
      enabled: true,
      organizationId: maxOrganizationId,
      adminToken: 'server-admin-token',
      baseUrl: 'https://flow.internal/',
    })
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          workspaceId: maxWorkspaceId,
          status: 'unconfigured',
          items: [],
          nextBefore: null,
        })
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    await requestFlowConversationList({
      organizationId: maxOrganizationId,
      workspaceId: maxWorkspaceId,
      actorUserId: maxActorUserId,
      limit: 100,
      before: null,
    })
    const [, init] = fetchMock.mock.calls[0]
    expect(Buffer.byteLength(String(init.body), 'utf8')).toBeLessThanOrEqual(8192)
    expect(String(init.body)).not.toContain('server-admin-token')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const failingFetch = vi.fn().mockRejectedValue(new Error('server-admin-token sensitive detail'))
    vi.stubGlobal('fetch', failingFetch)
    await expect(
      requestFlowConversationList({
        organizationId: maxOrganizationId,
        workspaceId: maxWorkspaceId,
        actorUserId: maxActorUserId,
        limit: 100,
        before: null,
      })
    ).rejects.toMatchObject({ code: 'unavailable', message: 'Flow Studio is unavailable' })
    expect(failingFetch).toHaveBeenCalledTimes(1)
  })
})

describe('Flow Studio global Model Lab client', () => {
  const actor = { organizationId: 'operator-org', actorUserId: 'actor-user' }
  const capabilityDefinitionId = '11111111-1111-4111-8111-111111111111'
  const routeVersionId = '22222222-2222-4222-8222-222222222222'
  const sourceVersionId = '33333333-3333-4333-8333-333333333333'
  const candidateProfileIds = [
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
  ]
  const capability = {
    capability_definition_id: capabilityDefinitionId,
    key: 'fixture.command',
    name: 'Fixture command',
    version: 1,
    required_model_features: ['structured_output'],
  }
  const version = {
    route_version_id: routeVersionId,
    version: 2,
    candidate_profile_ids: candidateProfileIds,
    contract_version: null,
    published_at: '2026-12-14T12:00:00Z',
  }
  const snapshot = {
    capability,
    scope: { type: 'system', tenant_id: null, workflow_id: null },
    profiles: [],
    explicit_route: null,
    effective_route: null,
    history: [],
  }
  const save = {
    ...actor,
    capabilityDefinitionId,
    candidateProfileIds,
    enableSelectedForProduction: false,
  }

  beforeEach(() => {
    resetIdMock()
    getFlowStudioEnabledConfigMock.mockReturnValue({
      enabled: true,
      organizationId: actor.organizationId,
      adminToken: 'server-admin-token',
      baseUrl: 'https://flow.internal/',
    })
  })

  it('uses the four fixed global endpoints without workspace authority or implicit enabling', async () => {
    const catalog = [{ ...capability, description: null, owner: 'fixture' }]
    const rollback = { ...version, source_version_id: sourceVersionId }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(catalog)))
      .mockResolvedValueOnce(new Response(JSON.stringify(snapshot)))
      .mockResolvedValueOnce(new Response(JSON.stringify(version)))
      .mockResolvedValueOnce(new Response(JSON.stringify(rollback)))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestFlowModelLabCapabilities(actor)).resolves.toEqual(catalog)
    await expect(
      requestFlowModelLabSnapshot({ ...actor, capabilityDefinitionId })
    ).resolves.toEqual(snapshot)
    await expect(requestFlowModelLabSave(save)).resolves.toEqual(version)
    await expect(
      requestFlowModelLabRollback({ ...actor, capabilityDefinitionId, sourceVersionId })
    ).resolves.toEqual(rollback)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    const operations = [
      ['capabilities', {}],
      ['snapshot', { capabilityDefinitionId }],
      ['save', { capabilityDefinitionId, candidateProfileIds, enableSelectedForProduction: false }],
      ['rollback', { capabilityDefinitionId, sourceVersionId }],
    ] as const
    for (const [index, [operation, body]] of operations.entries()) {
      const [url, init] = fetchMock.mock.calls[index]
      expect(url).toBe(`https://flow.internal/internal/studio/model-lab/${operation}`)
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-admin-token')
      expect(JSON.parse(String(init.body))).toEqual({
        assertion: { ...actor, requestId: expect.any(String) },
        ...body,
      })
      expect(String(init.body)).not.toContain('server-admin-token')
    }
  })

  it('rejects foreign organizations and duplicate candidate identities before fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      requestFlowModelLabCapabilities({ ...actor, organizationId: 'foreign' })
    ).rejects.toMatchObject({ code: 'unavailable' })
    await expect(
      requestFlowModelLabSave({
        ...save,
        candidateProfileIds: [
          candidateProfileIds[0],
          candidateProfileIds[0],
          candidateProfileIds[2],
        ],
      })
    ).rejects.toBeDefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts one, two, or three ordered route candidates', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      return new Response(
        JSON.stringify({ ...version, candidate_profile_ids: body.candidateProfileIds })
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    for (const count of [1, 2, 3]) {
      const ids = candidateProfileIds.slice(0, count)
      await expect(
        requestFlowModelLabSave({ ...save, candidateProfileIds: ids })
      ).resolves.toMatchObject({ candidate_profile_ids: ids })
    }
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('accepts only valid optional E06 attempt policy and the requested capability', async () => {
    const policy = {
      max_total_attempts: 2,
      semantic_repair_limit: 1,
      timeout_seconds: 15,
      attempt_lease_seconds: 10,
    }
    const withPolicy = { ...snapshot, capability: { ...capability, attempt_policy: policy } }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(withPolicy)))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...snapshot,
            capability: { ...capability, attempt_policy: { ...policy, attempt_lease_seconds: 16 } },
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...snapshot,
            capability: { ...capability, capability_definition_id: sourceVersionId },
          })
        )
      )
    vi.stubGlobal('fetch', fetchMock)
    const request = { ...actor, capabilityDefinitionId }
    await expect(requestFlowModelLabSnapshot(request)).resolves.toEqual(withPolicy)
    await expect(requestFlowModelLabSnapshot(request)).rejects.toMatchObject({
      code: 'unavailable',
    })
    await expect(requestFlowModelLabSnapshot(request)).rejects.toMatchObject({
      code: 'unavailable',
    })
  })

  it('does not accept mismatched save order or rollback source as success', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ...version,
              candidate_profile_ids: [...candidateProfileIds].reverse(),
            })
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ...version, source_version_id: routeVersionId }))
        )
    )
    await expect(requestFlowModelLabSave(save)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(
      requestFlowModelLabRollback({ ...actor, capabilityDefinitionId, sourceVersionId })
    ).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('projects only exact Model Lab rejection responses and bounds mutation receipts separately', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'model_lab_rejected' }), { status: 422 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'model_lab_request_invalid' }), { status: 422 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'organization_not_found' }), { status: 404 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'model_lab_rejected', extra: true }), {
          status: 422,
        })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(snapshot) + ' '.repeat(64 * 1024)))
      .mockResolvedValueOnce(new Response(JSON.stringify(version) + ' '.repeat(64 * 1024)))
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestFlowModelLabSave(save)).rejects.toMatchObject({
      code: 'validation',
      message: 'Model Lab request rejected',
    })
    await expect(
      requestFlowModelLabRollback({ ...actor, capabilityDefinitionId, sourceVersionId })
    ).rejects.toMatchObject({ code: 'validation', message: 'Model Lab request rejected' })
    await expect(requestFlowModelLabCapabilities(actor)).rejects.toMatchObject({
      code: 'not_found',
      message: 'Organization not found',
    })
    const read = { ...actor, capabilityDefinitionId }
    await expect(requestFlowModelLabSnapshot(read)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(requestFlowModelLabSnapshot(read)).resolves.toEqual(snapshot)
    await expect(requestFlowModelLabSave(save)).rejects.toMatchObject({ code: 'unavailable' })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('sanitizes a lost mutation response and never retries automatically', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('private diagnostic'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestFlowModelLabSave(save)).rejects.toMatchObject({
      code: 'unavailable',
      message: 'Flow Studio is unavailable',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('Flow Studio scripted Workbench transport', () => {
  const corpus = 'e7c60062513c60ba307543e2a920e37a5ac9f060a043890e791c03b249a097f6'
  const input = {
    fixtureId: 'product-demo',
    expectedCorpusSemanticHash: corpus,
    mode: 'scripted',
  } as const

  function fixtureResponse() {
    return {
      workspaceId,
      fixtureId: 'product-demo',
      mode: 'scripted',
      corpusSemanticHash: corpus,
      packageSha256: '79a05edcd223971a56aad39fd9bc622384feb67e3890fbabfa6c2d3602a5be4f',
      suiteSha256: '79853c73a49d69790eab6de692d0f69c16118cbceb5c79f403a97fdee3e73a02',
      noEffect: true,
      snapshots: Array.from({ length: 5 }, (_, index) => ({
        boundary: index === 4 ? 'idle' : 'wait_user',
        activeFlowId: 'product_demo',
        activeStepId: 'fixture-step',
        activeStatus: index === 4 ? 'completed' : 'active',
      })),
      actions: Array.from({ length: 10 }, (_, index) => ({
        semanticActionName: 'fixture-action',
        semanticActionVersion: 1,
        executionMode: index % 2 === 0 ? 'fixture' : 'virtualized',
        resultCode: 'ok',
      })),
    }
  }

  function run(overrides: Partial<Parameters<typeof requestFlowBlaWorkbench>[0]> = {}) {
    return requestFlowBlaWorkbench({
      organizationId: 'operator-org',
      workspaceId,
      actorUserId: 'actor-user',
      ...input,
      ...overrides,
    })
  }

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

  it('admits the exact fixture with a server-derived assertion and no retry', async () => {
    const fixture = fixtureResponse()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture)))
    vi.stubGlobal('fetch', fetchMock)

    await expect(run()).resolves.toEqual(fixture)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://flow.internal/internal/studio/bla-workbench-run')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-admin-token')
    expect(JSON.parse(String(init.body))).toEqual({
      assertion: {
        organizationId: 'operator-org',
        workspaceId,
        actorUserId: 'actor-user',
        requestId: expect.any(String),
      },
      ...input,
    })
    expect(String(init.body)).not.toContain('server-admin-token')
  })

  it('refuses foreign organization before opening the transport', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(run({ organizationId: 'other-org' })).rejects.toMatchObject({
      name: 'FlowStudioUnavailableError',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['workspace mismatch', { workspaceId: 'other-workspace' }],
    ['unapproved corpus', { corpusSemanticHash: 'a'.repeat(64) }],
    ['unapproved package', { packageSha256: 'b'.repeat(64) }],
    ['unapproved suite', { suiteSha256: 'c'.repeat(64) }],
    ['real effects', { noEffect: false }],
    ['unknown response property', { privatePayload: 'not-public' }],
    ['truncated snapshots', { snapshots: fixtureResponse().snapshots.slice(0, 4) }],
    ['truncated actions', { actions: fixtureResponse().actions.slice(0, 9) }],
    [
      'nonterminal final snapshot',
      {
        snapshots: fixtureResponse().snapshots.map((snapshot) => ({
          ...snapshot,
          boundary: 'wait_user',
          activeStatus: 'active',
        })),
      },
    ],
    [
      'real action mode',
      {
        actions: fixtureResponse().actions.map((action) => ({
          ...action,
          executionMode: 'real',
        })),
      },
    ],
  ])('refuses %s rather than exposing the result', async (_label, changes) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ...fixtureResponse(), ...changes })))
    vi.stubGlobal('fetch', fetchMock)
    await expect(run()).rejects.toMatchObject({ name: 'FlowStudioUnavailableError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    [404, 'workspace_not_found', 'FlowStudioWorkspaceNotFoundError'],
    [409, 'reconciliation_required', 'FlowStudioReconciliationConflictError'],
    [409, 'bla_workbench_fixture_mismatch', 'FlowStudioBlaWorkbenchFixtureMismatchError'],
    [400, 'bla_workbench_request_invalid', 'FlowStudioBlaWorkbenchInvalidRequestError'],
    [413, 'bla_workbench_request_too_large', 'FlowStudioBlaWorkbenchRequestTooLargeError'],
    [500, 'bla_workbench_unavailable', 'FlowStudioInternalError'],
    [503, 'bla_workbench_unavailable', 'FlowStudioUnavailableError'],
    [401, 'unauthorized', 'FlowStudioUnavailableError'],
    [409, 'private-unknown-error', 'FlowStudioUnavailableError'],
  ])('maps only admitted status/detail pairs (%s, %s)', async (status, detail, name) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ detail }), { status }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(run()).rejects.toMatchObject({ name })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects an oversized response before interpreting fixture content', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(' '.repeat(65537)))
    vi.stubGlobal('fetch', fetchMock)
    await expect(run()).rejects.toMatchObject({ name: 'FlowStudioUnavailableError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid UTF-8 without exposing replacement characters', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([0xc3, 0x28])))
    vi.stubGlobal('fetch', fetchMock)
    await expect(run()).rejects.toMatchObject({ name: 'FlowStudioUnavailableError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
