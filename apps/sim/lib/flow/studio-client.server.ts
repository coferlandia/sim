import { createHash } from 'node:crypto'
import { generateId } from '@sim/utils/id'
import { readResponseToBufferWithLimit } from '@/lib/core/utils/stream-limits'
import { getFlowStudioEnabledConfig } from '@/lib/flow/config.server'
import {
  type FlowBlaPackagePreview,
  type FlowBlaPackagePreviewRequest,
  type FlowWorkspaceReady,
  type FlowWorkspaceSummary,
  type FlowWorkspaceSummaryRequest,
  flowBlaPackagePreviewResponseSchema,
  flowWorkspaceAssertionSchema,
  flowWorkspaceSummarySchema,
} from '@/lib/flow/contracts'
import {
  FlowStudioBlaPackageInvalidError,
  FlowStudioBlaPackageTooLargeError,
  FlowStudioBlaPreviewResponseTooLargeError,
  FlowStudioInternalError,
  FlowStudioReconciliationConflictError,
  FlowStudioUnavailableError,
  FlowStudioWorkspaceNotFoundError,
} from '@/lib/flow/errors'

const FLOW_STUDIO_SUMMARY_PATH = '/internal/studio/workspace-summary'
const FLOW_STUDIO_INITIALIZE_PATH = '/internal/studio/workspace-initialize'
const FLOW_STUDIO_BLA_PREVIEW_PATH = '/internal/studio/bla-package-preview'
const FLOW_STUDIO_TIMEOUT_MS = 5_000
const FLOW_STUDIO_MAX_RESPONSE_BYTES = 64 * 1024
const FLOW_BLA_PACKAGE_MAX_PAYLOAD_BYTES = 1024 * 1024
const FLOW_BLA_PREVIEW_WIRE_MAX_BYTES = 6 * 1024 * 1024 + 4096

function statusError(status: number): Error {
  if (status === 404) return new FlowStudioWorkspaceNotFoundError()
  if (status === 409) return new FlowStudioReconciliationConflictError()
  return new FlowStudioUnavailableError()
}

function isSanitizedFlowStudioError(
  error: unknown
): error is
  | FlowStudioWorkspaceNotFoundError
  | FlowStudioReconciliationConflictError
  | FlowStudioUnavailableError
  | FlowStudioInternalError {
  return (
    error instanceof FlowStudioWorkspaceNotFoundError ||
    error instanceof FlowStudioReconciliationConflictError ||
    error instanceof FlowStudioUnavailableError ||
    error instanceof FlowStudioInternalError
  )
}

async function discardResponseBody(response: Response, signal: AbortSignal): Promise<void> {
  try {
    await readResponseToBufferWithLimit(response, {
      maxBytes: FLOW_STUDIO_MAX_RESPONSE_BYTES,
      label: 'Flow Studio response',
      signal,
      allowNoBodyFallback: true,
      requestMethod: 'POST',
    })
  } catch {
    await response.body?.cancel().catch(() => {})
  }
}

/**
 * Calls Flow's operator-owned private Studio boundary.
 *
 * This deliberately uses the platform's direct fetch rather than outboundFetch:
 * the destination is Sim infrastructure configured by the operator, not a
 * customer/vendor endpoint that should inherit tenant-specific egress routing.
 */
async function requestFlowWorkspace(
  request: FlowWorkspaceSummaryRequest,
  path: typeof FLOW_STUDIO_SUMMARY_PATH | typeof FLOW_STUDIO_INITIALIZE_PATH
): Promise<FlowWorkspaceSummary> {
  const config = getFlowStudioEnabledConfig()
  if (request.organizationId !== config.organizationId) {
    throw new FlowStudioUnavailableError()
  }

  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new Error('Flow Studio request timed out')),
    FLOW_STUDIO_TIMEOUT_MS
  )

  try {
    const assertion = flowWorkspaceAssertionSchema.safeParse({
      organizationId: request.organizationId,
      workspaceId: request.workspaceId,
      actorUserId: request.actorUserId,
      requestId: generateId(),
    })
    if (!assertion.success) throw new FlowStudioUnavailableError()

    const url = new URL(path, config.baseUrl).toString()

    let response: Response
    try {
      // egress-direct: Flow Studio is operator-owned Sim infrastructure, not tenant-routed egress.
      response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${config.adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(assertion.data),
      })
    } catch {
      throw new FlowStudioUnavailableError()
    }

    if (!response.ok) {
      await discardResponseBody(response, controller.signal)
      throw statusError(response.status)
    }

    let body: Buffer
    try {
      body = await readResponseToBufferWithLimit(response, {
        maxBytes: FLOW_STUDIO_MAX_RESPONSE_BYTES,
        label: 'Flow Studio response',
        signal: controller.signal,
        requestMethod: 'POST',
      })
    } catch {
      throw new FlowStudioUnavailableError()
    }

    let decoded: unknown
    try {
      decoded = JSON.parse(body.toString('utf-8'))
    } catch {
      throw new FlowStudioUnavailableError()
    }

    const parsed = flowWorkspaceSummarySchema.safeParse(decoded)
    if (!parsed.success || parsed.data.workspaceId !== request.workspaceId) {
      throw new FlowStudioUnavailableError()
    }

    return parsed.data
  } catch (error) {
    if (isSanitizedFlowStudioError(error)) throw error
    throw new FlowStudioInternalError()
  } finally {
    clearTimeout(timeout)
  }
}

export function requestFlowWorkspaceSummary(
  request: FlowWorkspaceSummaryRequest
): Promise<FlowWorkspaceSummary> {
  return requestFlowWorkspace(request, FLOW_STUDIO_SUMMARY_PATH)
}

export async function requestFlowWorkspaceInitialization(
  request: FlowWorkspaceSummaryRequest
): Promise<FlowWorkspaceReady> {
  const result = await requestFlowWorkspace(request, FLOW_STUDIO_INITIALIZE_PATH)
  if (result.status !== 'ready') throw new FlowStudioUnavailableError()
  return result
}


function isSanitizedFlowBlaPreviewError(
  error: unknown
): error is
  | FlowStudioBlaPackageInvalidError
  | FlowStudioBlaPackageTooLargeError
  | FlowStudioBlaPreviewResponseTooLargeError
  | FlowStudioWorkspaceNotFoundError
  | FlowStudioUnavailableError
  | FlowStudioInternalError {
  return (
    error instanceof FlowStudioBlaPackageInvalidError ||
    error instanceof FlowStudioBlaPackageTooLargeError ||
    error instanceof FlowStudioBlaPreviewResponseTooLargeError ||
    error instanceof FlowStudioWorkspaceNotFoundError ||
    error instanceof FlowStudioUnavailableError ||
    error instanceof FlowStudioInternalError
  )
}

function encodeBlaPreviewPayload(payload: string): Buffer {
  const bytes = Buffer.from(payload, 'utf8')
  if (bytes.toString('utf8') !== payload) {
    throw new FlowStudioBlaPackageInvalidError()
  }
  if (bytes.byteLength > FLOW_BLA_PACKAGE_MAX_PAYLOAD_BYTES) {
    throw new FlowStudioBlaPackageTooLargeError()
  }
  return bytes
}

function decodeFlowStudioJson(body: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    throw new FlowStudioUnavailableError()
  }
}

function readExactPreviewErrorDetail(body: Buffer): string | null {
  const decoded = decodeFlowStudioJson(body)
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null
  const keys = Object.keys(decoded)
  if (keys.length !== 1 || keys[0] !== 'detail') return null
  const detail = (decoded as { detail?: unknown }).detail
  return typeof detail === 'string' ? detail : null
}

function previewStatusError(status: number, body: Buffer): Error {
  const detail = readExactPreviewErrorDetail(body)
  if (status === 400 && detail === 'bla_preview_package_invalid') {
    return new FlowStudioBlaPackageInvalidError()
  }
  if (status === 400 && detail === 'bla_preview_response_too_large') {
    return new FlowStudioBlaPreviewResponseTooLargeError()
  }
  if (status === 413 && detail === 'bla_preview_package_too_large') {
    return new FlowStudioBlaPackageTooLargeError()
  }
  if (status === 404 && detail === 'workspace_not_found') {
    return new FlowStudioWorkspaceNotFoundError()
  }
  return new FlowStudioUnavailableError()
}

export async function requestFlowBlaPackagePreview(
  request: FlowBlaPackagePreviewRequest
): Promise<FlowBlaPackagePreview> {
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new Error('Flow Studio request timed out')),
    FLOW_STUDIO_TIMEOUT_MS
  )

  try {
    const config = getFlowStudioEnabledConfig()
    if (request.organizationId !== config.organizationId) {
      throw new FlowStudioUnavailableError()
    }

    const payloadBytes = encodeBlaPreviewPayload(request.payload)
    const assertion = flowWorkspaceAssertionSchema.safeParse({
      organizationId: request.organizationId,
      workspaceId: request.workspaceId,
      actorUserId: request.actorUserId,
      requestId: generateId(),
    })
    if (!assertion.success) throw new FlowStudioUnavailableError()

    const body = JSON.stringify({ assertion: assertion.data, payload: request.payload })
    if (Buffer.byteLength(body, 'utf8') > FLOW_BLA_PREVIEW_WIRE_MAX_BYTES) {
      throw new FlowStudioBlaPackageTooLargeError()
    }

    const url = new URL(FLOW_STUDIO_BLA_PREVIEW_PATH, config.baseUrl).toString()

    let response: Response
    try {
      // egress-direct: Flow Studio is operator-owned Sim infrastructure, not tenant-routed egress.
      response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${config.adminToken}`,
          'content-type': 'application/json',
        },
        body,
      })
    } catch {
      throw new FlowStudioUnavailableError()
    }

    let responseBody: Buffer
    try {
      responseBody = await readResponseToBufferWithLimit(response, {
        maxBytes: FLOW_STUDIO_MAX_RESPONSE_BYTES,
        label: 'Flow Studio BLA preview response',
        signal: controller.signal,
        requestMethod: 'POST',
      })
    } catch {
      throw new FlowStudioUnavailableError()
    }

    if (!response.ok) {
      throw previewStatusError(response.status, responseBody)
    }

    const decoded = decodeFlowStudioJson(responseBody)
    const parsed = flowBlaPackagePreviewResponseSchema.safeParse(decoded)
    const expectedDigest = createHash('sha256').update(payloadBytes).digest('hex')
    if (
      !parsed.success ||
      parsed.data.workspaceId !== request.workspaceId ||
      parsed.data.payloadSha256 !== expectedDigest
    ) {
      throw new FlowStudioUnavailableError()
    }

    return parsed.data
  } catch (error) {
    if (isSanitizedFlowBlaPreviewError(error)) throw error
    throw new FlowStudioInternalError()
  } finally {
    clearTimeout(timeout)
  }
}
