import { generateId } from '@sim/utils/id'
import { readResponseToBufferWithLimit } from '@/lib/core/utils/stream-limits'
import { getFlowStudioEnabledConfig } from '@/lib/flow/config.server'
import {
  type FlowWorkspaceReady,
  type FlowWorkspaceSummary,
  type FlowWorkspaceSummaryRequest,
  flowWorkspaceAssertionSchema,
  flowWorkspaceSummarySchema,
} from '@/lib/flow/contracts'
import {
  FlowStudioInternalError,
  FlowStudioReconciliationConflictError,
  FlowStudioUnavailableError,
  FlowStudioWorkspaceNotFoundError,
} from '@/lib/flow/errors'

const FLOW_STUDIO_SUMMARY_PATH = '/internal/studio/workspace-summary'
const FLOW_STUDIO_INITIALIZE_PATH = '/internal/studio/workspace-initialize'
const FLOW_STUDIO_TIMEOUT_MS = 5_000
const FLOW_STUDIO_MAX_RESPONSE_BYTES = 64 * 1024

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
