import { createHash } from 'node:crypto'
import { generateId } from '@sim/utils/id'
import { readResponseToBufferWithLimit } from '@/lib/core/utils/stream-limits'
import { getFlowStudioEnabledConfig } from '@/lib/flow/config.server'
import {
  type FlowBlaDemoPublication,
  type FlowBlaDemoPublicationInput,
  type FlowBlaPackagePreview,
  type FlowBlaPackagePreviewRequest,
  type FlowBlaWorkbench,
  type FlowBlaWorkbenchInput,
  type FlowBlaWorkbenchRequest,
  type FlowConversationDetail,
  type FlowConversationList,
  type FlowConversationTurns,
  type FlowDialogueCursor,
  type FlowModelLabActor,
  type FlowModelLabRollbackInput,
  type FlowModelLabSaveInput,
  type FlowModelLabSnapshotInput,
  type FlowTurnCursor,
  type FlowUsageSummary,
  type FlowUsageSummaryInput,
  type FlowWorkspaceReady,
  type FlowWorkspaceSummary,
  type FlowWorkspaceSummaryRequest,
  flowBlaDemoPublicationResponseSchema,
  flowBlaPackagePreviewResponseSchema,
  flowBlaWorkbenchInputSchema,
  flowBlaWorkbenchResponseSchema,
  flowCanonicalUuidSchema,
  flowConversationDetailResponseSchema,
  flowConversationListResponseSchema,
  flowConversationPageLimitSchema,
  flowConversationTurnsResponseSchema,
  flowDialogueCursorSchema,
  flowModelLabAssertionSchema,
  flowModelLabCapabilitiesSchema,
  flowModelLabRollbackInputSchema,
  flowModelLabRollbackVersionSchema,
  flowModelLabSaveInputSchema,
  flowModelLabSnapshotInputSchema,
  flowModelLabSnapshotSchema,
  flowModelLabVersionSchema,
  flowNativeInstallProvenanceSchema,
  flowTurnCursorSchema,
  flowUsageSummaryInputSchema,
  flowUsageSummaryResponseSchema,
  flowWorkspaceAssertionSchema,
  flowWorkspaceSummarySchema,
} from '@/lib/flow/contracts'
import {
  FlowStudioBlaPackageInvalidError,
  FlowStudioBlaPackageTooLargeError,
  FlowStudioBlaPreviewResponseTooLargeError,
  FlowStudioBlaWorkbenchFixtureMismatchError,
  FlowStudioBlaWorkbenchInvalidRequestError,
  FlowStudioBlaWorkbenchRequestTooLargeError,
  FlowStudioConversationInvalidRequestError,
  FlowStudioConversationNotFoundError,
  FlowStudioConversationRequestTooLargeError,
  FlowStudioInternalError,
  FlowStudioModelLabRejectedError,
  FlowStudioOrganizationNotFoundError,
  FlowStudioReconciliationConflictError,
  FlowStudioUnavailableError,
  FlowStudioWorkspaceNotFoundError,
} from '@/lib/flow/errors'
import type { VerifiedNativeImportEvidence } from '@/lib/workflows/application/verify-mapped-import-evidence'

const FLOW_STUDIO_SUMMARY_PATH = '/internal/studio/workspace-summary'
const FLOW_STUDIO_INITIALIZE_PATH = '/internal/studio/workspace-initialize'
const FLOW_STUDIO_BLA_PREVIEW_PATH = '/internal/studio/bla-package-preview'
const FLOW_STUDIO_BLA_DEMO_PUBLICATION_PATH = '/internal/studio/bla-demo-publication'
const FLOW_STUDIO_BLA_WORKBENCH_PATH = '/internal/studio/bla-workbench-run'
const FLOW_STUDIO_CONVERSATION_LIST_PATH = '/internal/studio/conversation-list'
const FLOW_STUDIO_CONVERSATION_DETAIL_PATH = '/internal/studio/conversation-detail'
const FLOW_STUDIO_CONVERSATION_TURNS_PATH = '/internal/studio/conversation-turns'
const FLOW_STUDIO_USAGE_SUMMARY_PATH = '/internal/studio/usage-summary'
const FLOW_STUDIO_TIMEOUT_MS = 5_000
const FLOW_STUDIO_MAX_RESPONSE_BYTES = 64 * 1024
const FLOW_BLA_PACKAGE_MAX_PAYLOAD_BYTES = 1024 * 1024
const FLOW_BLA_PREVIEW_WIRE_MAX_BYTES = 6 * 1024 * 1024 + 4096
const FLOW_CONVERSATION_REQUEST_MAX_BYTES = 8192
const FLOW_CONVERSATION_RESPONSE_MAX_BYTES = 512 * 1024

interface FlowBlaDemoPublicationRequest
  extends FlowWorkspaceSummaryRequest,
    FlowBlaDemoPublicationInput {
  destinationWorkflowId: string
  provenance: VerifiedNativeImportEvidence
}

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

/** Publishes only provenance produced by Sim's native mapped-import verifier. */
export async function requestFlowBlaDemoPublication(
  request: FlowBlaDemoPublicationRequest
): Promise<FlowBlaDemoPublication> {
  const config = getFlowStudioEnabledConfig()
  if (request.organizationId !== config.organizationId) throw new FlowStudioUnavailableError()

  const assertion = flowWorkspaceAssertionSchema.safeParse({
    organizationId: request.organizationId,
    workspaceId: request.workspaceId,
    actorUserId: request.actorUserId,
    requestId: generateId(),
  })
  const provenance = flowNativeInstallProvenanceSchema.safeParse({
    sourceWorkspaceId: request.provenance.sourceWorkspaceId,
    sourceWorkflowId: request.provenance.sourceWorkflowId,
    sourceVersion: request.provenance.sourceVersion,
    sourceExportSha256: request.provenance.sourceExportSha256,
    destinationWorkspaceId: request.provenance.destinationWorkspaceId,
    destinationWorkflowId: request.provenance.destinationWorkflowId,
    requestId: request.provenance.requestId,
    requestHash: request.provenance.requestHash,
    operationId: request.provenance.operationId,
    previewFingerprint: request.provenance.previewFingerprint,
    mappingSha256: request.provenance.mappingSha256,
    destinationDraftFingerprint: request.provenance.destinationDraftSha256,
  })
  const routeVersionId = flowCanonicalUuidSchema.safeParse(request.expectedRouteVersionId)
  if (
    !assertion.success ||
    !provenance.success ||
    !routeVersionId.success ||
    provenance.data.destinationWorkspaceId !== request.workspaceId ||
    provenance.data.destinationWorkflowId !== request.destinationWorkflowId
  ) {
    throw new FlowStudioUnavailableError()
  }

  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new Error('Flow Studio request timed out')),
    FLOW_STUDIO_TIMEOUT_MS
  )

  try {
    const url = new URL(FLOW_STUDIO_BLA_DEMO_PUBLICATION_PATH, config.baseUrl).toString()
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
        body: JSON.stringify({
          assertion: assertion.data,
          provenance: {
            sourceWorkspaceId: provenance.data.sourceWorkspaceId,
            sourceWorkflowId: provenance.data.sourceWorkflowId,
            sourceVersion: provenance.data.sourceVersion,
            sourceExportSha256: provenance.data.sourceExportSha256,
            destinationWorkspaceId: provenance.data.destinationWorkspaceId,
            destinationWorkflowId: provenance.data.destinationWorkflowId,
            requestId: provenance.data.requestId,
            requestHash: provenance.data.requestHash,
            operationId: provenance.data.operationId,
            previewFingerprint: provenance.data.previewFingerprint,
            mappingSha256: provenance.data.mappingSha256,
            destinationDraftFingerprint: provenance.data.destinationDraftFingerprint,
          },
          expectedRouteVersionId: routeVersionId.data,
        }),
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
        label: 'Flow Studio BLA publication response',
        signal: controller.signal,
        requestMethod: 'POST',
      })
    } catch {
      throw new FlowStudioUnavailableError()
    }

    const parsed = flowBlaDemoPublicationResponseSchema.safeParse(decodeFlowStudioJson(body))
    if (
      !parsed.success ||
      parsed.data.workspaceId !== request.workspaceId ||
      parsed.data.workflowId !== request.destinationWorkflowId ||
      parsed.data.routeVersionId !== request.expectedRouteVersionId
    ) {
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

type FlowConversationListRequest = FlowWorkspaceSummaryRequest & {
  limit: number
  before: FlowDialogueCursor | null
}

type FlowConversationDetailRequest = FlowWorkspaceSummaryRequest & {
  dialogueId: string
}

type FlowConversationTurnsRequest = FlowConversationDetailRequest & {
  limit: number
  after: FlowTurnCursor | null
}

type FlowUsageSummaryRequest = FlowWorkspaceSummaryRequest & FlowUsageSummaryInput

type FlowWorkspaceEvidenceOperation =
  | { kind: 'workbench'; input: FlowBlaWorkbenchInput }
  | { kind: 'list'; limit: number; before: FlowDialogueCursor | null }
  | { kind: 'detail'; dialogueId: string }
  | { kind: 'turns'; dialogueId: string; limit: number; after: FlowTurnCursor | null }
  | { kind: 'usage'; input: FlowUsageSummaryInput }

interface SafeParseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

function workspaceEvidenceOperationWire(operation: FlowWorkspaceEvidenceOperation): {
  path:
    | typeof FLOW_STUDIO_BLA_WORKBENCH_PATH
    | typeof FLOW_STUDIO_CONVERSATION_LIST_PATH
    | typeof FLOW_STUDIO_CONVERSATION_DETAIL_PATH
    | typeof FLOW_STUDIO_CONVERSATION_TURNS_PATH
    | typeof FLOW_STUDIO_USAGE_SUMMARY_PATH
  payload:
    | FlowBlaWorkbenchInput
    | { limit: number; before: FlowDialogueCursor | null }
    | { dialogueId: string }
    | { dialogueId: string; limit: number; after: FlowTurnCursor | null }
    | FlowUsageSummaryInput
} {
  if (operation.kind === 'workbench') {
    return { path: FLOW_STUDIO_BLA_WORKBENCH_PATH, payload: operation.input }
  }
  if (operation.kind === 'list') {
    return {
      path: FLOW_STUDIO_CONVERSATION_LIST_PATH,
      payload: { limit: operation.limit, before: operation.before },
    }
  }
  if (operation.kind === 'detail') {
    return {
      path: FLOW_STUDIO_CONVERSATION_DETAIL_PATH,
      payload: { dialogueId: operation.dialogueId },
    }
  }
  if (operation.kind === 'usage') {
    return { path: FLOW_STUDIO_USAGE_SUMMARY_PATH, payload: operation.input }
  }
  return {
    path: FLOW_STUDIO_CONVERSATION_TURNS_PATH,
    payload: {
      dialogueId: operation.dialogueId,
      limit: operation.limit,
      after: operation.after,
    },
  }
}

function readExactConversationErrorDetail(body: Buffer): string | null {
  try {
    const decoded = decodeFlowStudioJson(body)
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null
    const keys = Object.keys(decoded)
    if (keys.length !== 1 || keys[0] !== 'detail') return null
    const detail = (decoded as { detail?: unknown }).detail
    return typeof detail === 'string' ? detail : null
  } catch {
    return null
  }
}

function conversationStatusError(status: number, body: Buffer): Error {
  const detail = readExactConversationErrorDetail(body)
  if (status === 400 && detail === 'conversation_inspector_request_invalid') {
    return new FlowStudioConversationInvalidRequestError()
  }
  if (status === 413 && detail === 'conversation_inspector_request_too_large') {
    return new FlowStudioConversationRequestTooLargeError()
  }
  if (status === 404 && detail === 'workspace_not_found') {
    return new FlowStudioWorkspaceNotFoundError()
  }
  if (status === 404 && detail === 'conversation_not_found') {
    return new FlowStudioConversationNotFoundError()
  }
  if (status === 409 && detail === 'reconciliation_required') {
    return new FlowStudioReconciliationConflictError()
  }
  if (
    (status === 503 && detail === 'conversation_inspector_unavailable') ||
    (status === 401 && detail === 'unauthorized')
  ) {
    return new FlowStudioUnavailableError()
  }
  if (status === 500 && detail === 'conversation_inspector_unavailable') {
    return new FlowStudioInternalError()
  }
  return new FlowStudioUnavailableError()
}

function isSanitizedFlowConversationError(
  error: unknown
): error is
  | FlowStudioConversationInvalidRequestError
  | FlowStudioConversationRequestTooLargeError
  | FlowStudioConversationNotFoundError
  | FlowStudioWorkspaceNotFoundError
  | FlowStudioReconciliationConflictError
  | FlowStudioUnavailableError
  | FlowStudioInternalError {
  return (
    error instanceof FlowStudioConversationInvalidRequestError ||
    error instanceof FlowStudioConversationRequestTooLargeError ||
    error instanceof FlowStudioConversationNotFoundError ||
    error instanceof FlowStudioWorkspaceNotFoundError ||
    error instanceof FlowStudioReconciliationConflictError ||
    error instanceof FlowStudioUnavailableError ||
    error instanceof FlowStudioInternalError
  )
}

function workbenchStatusError(status: number, body: Buffer): Error {
  const detail = readExactConversationErrorDetail(body)
  if (status === 400 && detail === 'bla_workbench_request_invalid') {
    return new FlowStudioBlaWorkbenchInvalidRequestError()
  }
  if (status === 413 && detail === 'bla_workbench_request_too_large') {
    return new FlowStudioBlaWorkbenchRequestTooLargeError()
  }
  if (status === 404 && detail === 'workspace_not_found') {
    return new FlowStudioWorkspaceNotFoundError()
  }
  if (status === 409 && detail === 'reconciliation_required') {
    return new FlowStudioReconciliationConflictError()
  }
  if (status === 409 && detail === 'bla_workbench_fixture_mismatch') {
    return new FlowStudioBlaWorkbenchFixtureMismatchError()
  }
  if (status === 500 && detail === 'bla_workbench_unavailable') {
    return new FlowStudioInternalError()
  }
  return new FlowStudioUnavailableError()
}

function compareWireStrings(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function compareWireKeys(
  leftTimestamp: string,
  leftId: string,
  rightTimestamp: string,
  rightId: string
): number {
  return compareWireStrings(leftTimestamp, rightTimestamp) || compareWireStrings(leftId, rightId)
}

function correlateConversationListPage(
  page: FlowConversationList,
  request: FlowConversationListRequest
): boolean {
  if (page.workspaceId !== request.workspaceId || page.items.length > request.limit) return false
  if (new Set(page.items.map((item) => item.dialogueId)).size !== page.items.length) return false

  for (let index = 1; index < page.items.length; index += 1) {
    const previous = page.items[index - 1]
    const current = page.items[index]
    if (
      compareWireKeys(
        previous.updatedAt,
        previous.dialogueId,
        current.updatedAt,
        current.dialogueId
      ) <= 0
    ) {
      return false
    }
  }

  const before = request.before
  if (
    before &&
    page.items.some(
      (item) =>
        compareWireKeys(item.updatedAt, item.dialogueId, before.updatedAt, before.dialogueId) >= 0
    )
  ) {
    return false
  }

  if (page.nextBefore === null) return true
  if (
    page.items.length !== request.limit ||
    page.nextBefore.organizationId !== request.organizationId ||
    page.nextBefore.workspaceId !== request.workspaceId
  ) {
    return false
  }

  const last = page.items.at(-1)
  return (
    last !== undefined &&
    page.nextBefore.updatedAt === last.updatedAt &&
    page.nextBefore.dialogueId === last.dialogueId
  )
}

function correlateConversationTurnsPage(
  page: FlowConversationTurns,
  request: FlowConversationTurnsRequest
): boolean {
  if (
    page.workspaceId !== request.workspaceId ||
    page.dialogueId !== request.dialogueId ||
    page.items.length > request.limit ||
    page.items.some((item) => item.dialogueId !== request.dialogueId)
  ) {
    return false
  }
  if (new Set(page.items.map((item) => item.turnId)).size !== page.items.length) return false

  for (let index = 1; index < page.items.length; index += 1) {
    const previous = page.items[index - 1]
    const current = page.items[index]
    if (
      compareWireKeys(previous.createdAt, previous.turnId, current.createdAt, current.turnId) >= 0
    ) {
      return false
    }
  }

  const after = request.after
  if (
    after &&
    page.items.some(
      (item) => compareWireKeys(item.createdAt, item.turnId, after.createdAt, after.turnId) <= 0
    )
  ) {
    return false
  }

  if (page.nextAfter === null) return true
  if (
    page.items.length !== request.limit ||
    page.nextAfter.organizationId !== request.organizationId ||
    page.nextAfter.workspaceId !== request.workspaceId ||
    page.nextAfter.dialogueId !== request.dialogueId
  ) {
    return false
  }

  const last = page.items.at(-1)
  return (
    last !== undefined &&
    page.nextAfter.createdAt === last.createdAt &&
    page.nextAfter.turnId === last.turnId
  )
}

async function requestFlowWorkspaceEvidence<T>({
  request,
  operation,
  schema,
  correlate,
}: {
  request: FlowWorkspaceSummaryRequest
  operation: FlowWorkspaceEvidenceOperation
  schema: SafeParseSchema<T>
  correlate: (result: T) => boolean
}): Promise<T> {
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

    const assertion = flowWorkspaceAssertionSchema.safeParse({
      organizationId: request.organizationId,
      workspaceId: request.workspaceId,
      actorUserId: request.actorUserId,
      requestId: generateId(),
    })
    if (!assertion.success) throw new FlowStudioUnavailableError()

    const workbench = operation.kind === 'workbench'
    const wire = workspaceEvidenceOperationWire(operation)
    const body = JSON.stringify({ assertion: assertion.data, ...wire.payload })
    if (Buffer.byteLength(body, 'utf8') > FLOW_CONVERSATION_REQUEST_MAX_BYTES) {
      throw workbench
        ? new FlowStudioBlaWorkbenchRequestTooLargeError()
        : new FlowStudioConversationRequestTooLargeError()
    }

    const url = new URL(wire.path, config.baseUrl).toString()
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
        maxBytes: workbench ? FLOW_STUDIO_MAX_RESPONSE_BYTES : FLOW_CONVERSATION_RESPONSE_MAX_BYTES,
        label: workbench ? 'Flow Studio Workbench response' : 'Flow Studio conversation response',
        signal: controller.signal,
        requestMethod: 'POST',
      })
    } catch {
      throw new FlowStudioUnavailableError()
    }

    if (!response.ok) {
      throw workbench
        ? workbenchStatusError(response.status, responseBody)
        : conversationStatusError(response.status, responseBody)
    }

    const parsed = schema.safeParse(decodeFlowStudioJson(responseBody))
    if (!parsed.success || !correlate(parsed.data)) {
      throw new FlowStudioUnavailableError()
    }
    return parsed.data
  } catch (error) {
    if (
      isSanitizedFlowConversationError(error) ||
      error instanceof FlowStudioBlaWorkbenchInvalidRequestError ||
      error instanceof FlowStudioBlaWorkbenchRequestTooLargeError ||
      error instanceof FlowStudioBlaWorkbenchFixtureMismatchError
    ) {
      throw error
    }
    throw new FlowStudioInternalError()
  } finally {
    clearTimeout(timeout)
  }
}

export async function requestFlowConversationList(
  request: FlowConversationListRequest
): Promise<FlowConversationList> {
  const limit = flowConversationPageLimitSchema.safeParse(request.limit)
  const before = flowDialogueCursorSchema.nullable().safeParse(request.before)
  if (
    !limit.success ||
    !before.success ||
    (before.data !== null &&
      (before.data.organizationId !== request.organizationId ||
        before.data.workspaceId !== request.workspaceId))
  ) {
    throw new FlowStudioUnavailableError()
  }

  const normalizedRequest: FlowConversationListRequest = {
    ...request,
    limit: limit.data,
    before: before.data,
  }
  return requestFlowWorkspaceEvidence({
    request: normalizedRequest,
    operation: { kind: 'list', limit: limit.data, before: before.data },
    schema: flowConversationListResponseSchema,
    correlate: (page) => correlateConversationListPage(page, normalizedRequest),
  })
}

export async function requestFlowConversationDetail(
  request: FlowConversationDetailRequest
): Promise<FlowConversationDetail> {
  const dialogueId = flowCanonicalUuidSchema.safeParse(request.dialogueId)
  if (!dialogueId.success) throw new FlowStudioUnavailableError()

  return requestFlowWorkspaceEvidence({
    request,
    operation: { kind: 'detail', dialogueId: dialogueId.data },
    schema: flowConversationDetailResponseSchema,
    correlate: (result) =>
      result.workspaceId === request.workspaceId && result.dialogue.dialogueId === dialogueId.data,
  })
}

export async function requestFlowConversationTurns(
  request: FlowConversationTurnsRequest
): Promise<FlowConversationTurns> {
  const dialogueId = flowCanonicalUuidSchema.safeParse(request.dialogueId)
  const limit = flowConversationPageLimitSchema.safeParse(request.limit)
  const after = flowTurnCursorSchema.nullable().safeParse(request.after)
  if (
    !dialogueId.success ||
    !limit.success ||
    !after.success ||
    (after.data !== null &&
      (after.data.organizationId !== request.organizationId ||
        after.data.workspaceId !== request.workspaceId ||
        after.data.dialogueId !== request.dialogueId))
  ) {
    throw new FlowStudioUnavailableError()
  }

  const normalizedRequest: FlowConversationTurnsRequest = {
    ...request,
    dialogueId: dialogueId.data,
    limit: limit.data,
    after: after.data,
  }
  return requestFlowWorkspaceEvidence({
    request: normalizedRequest,
    operation: {
      kind: 'turns',
      dialogueId: dialogueId.data,
      limit: limit.data,
      after: after.data,
    },
    schema: flowConversationTurnsResponseSchema,
    correlate: (page) => correlateConversationTurnsPage(page, normalizedRequest),
  })
}

export async function requestFlowUsageSummary(
  request: FlowUsageSummaryRequest
): Promise<FlowUsageSummary> {
  const input = flowUsageSummaryInputSchema.safeParse({
    fromAt: request.fromAt,
    toAt: request.toAt,
    ...(request.provider === undefined ? {} : { provider: request.provider }),
    ...(request.model === undefined ? {} : { model: request.model }),
    ...(request.workflowId === undefined ? {} : { workflowId: request.workflowId }),
  })
  if (!input.success) throw new FlowStudioUnavailableError()

  return requestFlowWorkspaceEvidence({
    request,
    operation: { kind: 'usage', input: input.data },
    schema: flowUsageSummaryResponseSchema,
    correlate: (result) =>
      result.workspaceId === request.workspaceId &&
      result.scope === (input.data.workflowId ? 'workflow' : 'tenant') &&
      result.workflowId === (input.data.workflowId ?? null),
  })
}

export async function requestFlowBlaWorkbench(
  request: FlowBlaWorkbenchRequest
): Promise<FlowBlaWorkbench> {
  const input = flowBlaWorkbenchInputSchema.safeParse({
    fixtureId: request.fixtureId,
    expectedCorpusSemanticHash: request.expectedCorpusSemanticHash,
    mode: request.mode,
  })
  if (!input.success) throw new FlowStudioBlaWorkbenchInvalidRequestError()

  return requestFlowWorkspaceEvidence({
    request,
    operation: { kind: 'workbench', input: input.data },
    schema: flowBlaWorkbenchResponseSchema,
    correlate: (result) => result.workspaceId === request.workspaceId,
  })
}

const FLOW_MODEL_LAB_PATHS = {
  capabilities: '/internal/studio/model-lab/capabilities',
  snapshot: '/internal/studio/model-lab/snapshot',
  save: '/internal/studio/model-lab/save',
  rollback: '/internal/studio/model-lab/rollback',
} as const

async function requestFlowModelLab<T>(
  actor: FlowModelLabActor,
  operation: keyof typeof FLOW_MODEL_LAB_PATHS,
  payload: object,
  schema: SafeParseSchema<T>,
  correlate: (result: T) => boolean = () => true
): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FLOW_STUDIO_TIMEOUT_MS)
  try {
    const config = getFlowStudioEnabledConfig()
    if (actor.organizationId !== config.organizationId) throw new FlowStudioUnavailableError()
    const assertion = flowModelLabAssertionSchema.safeParse({
      organizationId: actor.organizationId,
      actorUserId: actor.actorUserId,
      requestId: generateId(),
    })
    if (!assertion.success) throw new FlowStudioUnavailableError()
    const body = JSON.stringify({ assertion: assertion.data, ...payload })
    if (Buffer.byteLength(body, 'utf8') > FLOW_CONVERSATION_REQUEST_MAX_BYTES) {
      throw new FlowStudioModelLabRejectedError()
    }

    let response: Response
    try {
      // egress-direct: Flow Studio is operator-owned Sim infrastructure, not tenant-routed egress.
      response = await fetch(new URL(FLOW_MODEL_LAB_PATHS[operation], config.baseUrl).toString(), {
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
        maxBytes:
          operation === 'save' || operation === 'rollback'
            ? FLOW_STUDIO_MAX_RESPONSE_BYTES
            : FLOW_CONVERSATION_RESPONSE_MAX_BYTES,
        label: 'Flow Studio Model Lab response',
        signal: controller.signal,
        requestMethod: 'POST',
      })
    } catch {
      throw new FlowStudioUnavailableError()
    }
    if (!response.ok) {
      const detail = readExactPreviewErrorDetail(responseBody)
      if (
        response.status === 422 &&
        (detail === 'model_lab_rejected' || detail === 'model_lab_request_invalid')
      ) {
        throw new FlowStudioModelLabRejectedError()
      }
      if (response.status === 404 && detail === 'organization_not_found') {
        throw new FlowStudioOrganizationNotFoundError()
      }
      throw new FlowStudioUnavailableError()
    }
    const parsed = schema.safeParse(decodeFlowStudioJson(responseBody))
    if (!parsed.success || !correlate(parsed.data)) throw new FlowStudioUnavailableError()
    return parsed.data
  } catch (error) {
    if (
      error instanceof FlowStudioUnavailableError ||
      error instanceof FlowStudioModelLabRejectedError ||
      error instanceof FlowStudioOrganizationNotFoundError ||
      error instanceof FlowStudioInternalError
    )
      throw error
    throw new FlowStudioInternalError()
  } finally {
    clearTimeout(timeout)
  }
}

export async function requestFlowModelLabCapabilities(actor: FlowModelLabActor) {
  return requestFlowModelLab(actor, 'capabilities', {}, flowModelLabCapabilitiesSchema)
}

export async function requestFlowModelLabSnapshot(
  request: FlowModelLabActor & FlowModelLabSnapshotInput
) {
  const { organizationId, actorUserId, ...payload } = request
  const parsed = flowModelLabSnapshotInputSchema.safeParse(payload)
  if (!parsed.success) throw new FlowStudioModelLabRejectedError()
  return requestFlowModelLab(
    { organizationId, actorUserId },
    'snapshot',
    parsed.data,
    flowModelLabSnapshotSchema,
    (result) => result.capability.capability_definition_id === parsed.data.capabilityDefinitionId
  )
}

export async function requestFlowModelLabSave(request: FlowModelLabActor & FlowModelLabSaveInput) {
  const { organizationId, actorUserId, ...payload } = request
  const parsed = flowModelLabSaveInputSchema.safeParse(payload)
  if (!parsed.success) throw new FlowStudioModelLabRejectedError()
  const ids = parsed.data.candidateProfileIds
  return requestFlowModelLab(
    { organizationId, actorUserId },
    'save',
    parsed.data,
    flowModelLabVersionSchema,
    (result) =>
      result.candidate_profile_ids.length === ids.length &&
      ids.every((id, index) => result.candidate_profile_ids[index] === id)
  )
}

export async function requestFlowModelLabRollback(
  request: FlowModelLabActor & FlowModelLabRollbackInput
) {
  const { organizationId, actorUserId, ...payload } = request
  const parsed = flowModelLabRollbackInputSchema.safeParse(payload)
  if (!parsed.success) throw new FlowStudioModelLabRejectedError()
  return requestFlowModelLab(
    { organizationId, actorUserId },
    'rollback',
    parsed.data,
    flowModelLabRollbackVersionSchema,
    (result) => result.source_version_id === parsed.data.sourceVersionId
  )
}
