import type { Principal } from '@sim/auth/principal'
import { db } from '@sim/db'
import { workflow } from '@sim/db/schema'
import { isRecordLike } from '@sim/utils/object'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { v2WorkflowExportPayloadSchema } from '@/lib/api/contracts/v2/workflows'
import { OrchestrationError } from '@/lib/core/orchestration/types'
import { MAX_FOLDERS_PER_WORKSPACE } from '@/lib/folders/constants'
import { loadActiveFolderPathIndex } from '@/lib/folders/queries'
import { workflowFolderPathForId } from '@/lib/workflows/application/folders'
import type { ImportWorkflowInput } from '@/lib/workflows/application/import-export'
import {
  mappedImportDraftFingerprintInput,
  mappedImportMappingSha256,
  mappedWorkflowImportRequestHash,
} from '@/lib/workflows/application/mapped-import'
import { readWorkflowDefinition } from '@/lib/workflows/application/read-workflow-definition'
import { readWorkflowVersion } from '@/lib/workflows/application/read-workflow-version'
import { hasWorkflowChanged } from '@/lib/workflows/comparison'
import {
  buildWorkflowExportPayload,
  type WorkflowExportPayload,
  workflowExportFingerprint,
  workflowExportWithFolderPath,
} from '@/lib/workflows/operations/export-workflow'
import {
  buildWorkflowDeploymentSnapshot,
  getWorkflowDeploymentVersion,
  loadWorkflowFromNormalizedTables,
  materializeDeploymentState,
} from '@/lib/workflows/persistence/utils'
import { parseWorkflowVariables } from '@/lib/workflows/variables/parse'
import {
  findWorkspaceOperationReceipt,
  type ImportedWorkflowEvidence,
  workflowOperationFingerprint,
} from '@/lib/workspaces/operations/receipts'

export interface NativeImportEvidenceRequest {
  source: {
    workspaceId: string
    workflowId: string
    deploymentVersionId: string
    version: number
    exportSha256: string
  }
  destination: { workspaceId: string; workflowId: string }
  import: ImportWorkflowInput
}

/** Proof shape returned only after the native source, receipt and destination checks pass. */
export interface VerifiedNativeImportEvidence {
  readonly verified: true
  readonly sourceWorkspaceId: string
  readonly sourceWorkflowId: string
  readonly sourceDeploymentVersionId: string
  readonly sourceVersion: number
  readonly sourceExportSha256: string
  readonly destinationWorkspaceId: string
  readonly destinationWorkflowId: string
  readonly requestId: string
  readonly requestHash: string
  readonly operationId: string
  readonly previewFingerprint: string
  readonly mappingSha256: string
  readonly destinationDraftSha256: string
}

function conflict(reason: string): never {
  throw new OrchestrationError('conflict', `Native import evidence verification failed: ${reason}`)
}

const HTTP_HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+(?![\s\S])/
// Python str whitespace, as used by the Flow installer's whole-reference expression.
const WHOLE_ENV_REFERENCE =
  /^\{\{[\t-\r\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*[A-Za-z_][A-Za-z0-9_]*[\t-\r\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*\}\}(?![\s\S])/

/** Reproduce Flow's portable header projection for the verifier's digest. */
export function withPortableApiHeaderReferences(
  payload: z.output<typeof v2WorkflowExportPayloadSchema>,
  sourceBlocks: WorkflowExportPayload['state']['blocks']
): unknown {
  const blocks: Record<string, unknown> = { ...payload.state.blocks }
  for (const [id, block] of Object.entries(payload.state.blocks)) {
    const source = sourceBlocks[id]
    if (block.type !== 'api' || source?.type !== 'api') continue
    const sourceRows: unknown = source.subBlocks.headers?.value
    if (!Array.isArray(sourceRows)) continue
    const rows: { id: string; cells: { Key: string; Value: string } }[] = []
    for (const row of sourceRows) {
      if (!isRecordLike(row) || !isRecordLike(row.cells)) continue
      const { Key, Value } = row.cells
      if (
        typeof Key !== 'string' ||
        !HTTP_HEADER_NAME.test(Key) ||
        typeof Value !== 'string' ||
        !WHOLE_ENV_REFERENCE.test(Value)
      )
        continue
      rows.push({ id: `portable-env-header-${rows.length + 1}`, cells: { Key, Value } })
    }
    if (!rows.length) continue
    const header = block.subBlocks.headers
    if (header?.type !== 'table' || header.value !== null) {
      conflict('Library source API headers were not redacted as expected')
    }
    blocks[id] = {
      ...block,
      subBlocks: { ...block.subBlocks, headers: { ...header, value: rows } },
    }
  }
  return { ...payload, state: { ...payload.state, blocks } }
}

function receiptEvidence(report: unknown): ImportedWorkflowEvidence | undefined {
  if (!report || typeof report !== 'object') return undefined
  const evidence = (report as { importEvidence?: unknown }).importEvidence
  if (!evidence || typeof evidence !== 'object') return undefined
  const value = evidence as Partial<ImportedWorkflowEvidence>
  if (
    value.version !== 2 ||
    typeof value.previewFingerprint !== 'string' ||
    typeof value.mappingSha256 !== 'string' ||
    typeof value.destinationDraftSha256 !== 'string'
  ) {
    return undefined
  }
  return value as ImportedWorkflowEvidence
}

interface NativeImportEvidenceSnapshot {
  activeVersion: { id: string; version: number; isActive: boolean }
  sourceIsClean: boolean
  sourceExportSha256: string
  destinationDraftSha256: string
  receipt: Awaited<ReturnType<typeof findWorkspaceOperationReceipt>>
}

/** Checks the independently read snapshot against the trusted original import request. */
function verifyMappedWorkflowImportSnapshot(
  request: NativeImportEvidenceRequest,
  requestHash: string,
  requestSourceSha256: string,
  snapshot: NativeImportEvidenceSnapshot
): VerifiedNativeImportEvidence {
  const { source, destination, import: originalImport } = request
  const requestId = originalImport.requestId
  if (!requestId) conflict('original request id is missing')
  if (
    snapshot.activeVersion.id !== source.deploymentVersionId ||
    snapshot.activeVersion.version !== source.version ||
    snapshot.activeVersion.isActive !== true ||
    !snapshot.sourceIsClean
  ) {
    conflict('Library source is not the expected clean active version')
  }
  if (snapshot.sourceExportSha256 !== source.exportSha256) {
    conflict('Library source export changed')
  }
  if (requestSourceSha256 !== snapshot.sourceExportSha256) {
    conflict('original import does not contain this Library export')
  }

  const receipt = snapshot.receipt
  if (!receipt) {
    conflict('receipt not found')
  }
  if (
    receipt.kind !== 'workflow_import' ||
    receipt.status !== 'completed' ||
    receipt.applied !== true ||
    receipt.workspaceId !== destination.workspaceId ||
    receipt.requestId !== originalImport.requestId ||
    receipt.resourceIds[0] !== destination.workflowId ||
    !receipt.importedWorkflow ||
    receipt.importedWorkflow.id !== destination.workflowId ||
    receipt.importedWorkflow.workspaceId !== destination.workspaceId
  ) {
    conflict('receipt is incomplete or names a different destination')
  }

  const evidence = receiptEvidence(receipt)
  if (!evidence) {
    conflict('receipt is legacy or incomplete')
  }
  const mappingSha256 = mappedImportMappingSha256(originalImport)
  if (
    !mappingSha256 ||
    evidence.previewFingerprint !== originalImport.previewFingerprint ||
    evidence.mappingSha256 !== mappingSha256
  ) {
    conflict('receipt does not match the normalized request')
  }
  if (evidence.destinationDraftSha256 !== snapshot.destinationDraftSha256) {
    conflict('destination draft changed after import')
  }

  return {
    verified: true,
    sourceWorkspaceId: source.workspaceId,
    sourceWorkflowId: source.workflowId,
    sourceDeploymentVersionId: source.deploymentVersionId,
    sourceVersion: source.version,
    sourceExportSha256: snapshot.sourceExportSha256,
    destinationWorkspaceId: destination.workspaceId,
    destinationWorkflowId: destination.workflowId,
    requestId,
    requestHash,
    operationId: receipt.operationId,
    previewFingerprint: evidence.previewFingerprint,
    mappingSha256: evidence.mappingSha256,
    destinationDraftSha256: evidence.destinationDraftSha256,
  }
}

/**
 * Verifies the exact native import receipt without replaying the import. Each workflow read goes
 * through its existing authorization gates. All content and receipt reads then share one
 * REPEATABLE READ snapshot; graph migrations are projected without persisting them.
 */
export async function verifyMappedWorkflowImportEvidence(
  principal: Principal,
  request: NativeImportEvidenceRequest
): Promise<VerifiedNativeImportEvidence> {
  const { source, destination, import: originalImport } = request
  const requestId = originalImport.requestId
  if (
    !requestId ||
    !originalImport.previewFingerprint ||
    originalImport.workspaceId !== destination.workspaceId ||
    !/^[a-f0-9]{64}$/.test(source.exportSha256)
  ) {
    conflict('invalid original request or source digest')
  }

  const requestHash = mappedWorkflowImportRequestHash(originalImport)
  const requestSourceSha256 = workflowExportFingerprint(originalImport.workflow)
  if (!requestSourceSha256) {
    conflict('original import is not a canonical workflow export')
  }
  const sourceVersionInput = {
    workflowId: source.workflowId,
    assertedWorkspaceId: source.workspaceId,
    version: 'active' as const,
  }
  const sourceDraftInput = {
    workflowId: source.workflowId,
    assertedWorkspaceId: source.workspaceId,
    state: 'draft' as const,
  }
  const destinationDraftInput = {
    workflowId: destination.workflowId,
    assertedWorkspaceId: destination.workspaceId,
    state: 'draft' as const,
  }
  await Promise.all([
    readWorkflowVersion.authorize({ principal, input: sourceVersionInput }),
    readWorkflowDefinition.authorize({ principal, input: sourceDraftInput }),
    readWorkflowDefinition.authorize({ principal, input: destinationDraftInput }),
  ])

  const snapshot = await db.transaction(async (tx) => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`)
    const [sourceRow] = await tx
      .select()
      .from(workflow)
      .where(
        and(
          eq(workflow.id, source.workflowId),
          eq(workflow.workspaceId, source.workspaceId),
          isNull(workflow.archivedAt)
        )
      )
      .limit(1)
    const [destinationRow] = await tx
      .select()
      .from(workflow)
      .where(
        and(
          eq(workflow.id, destination.workflowId),
          eq(workflow.workspaceId, destination.workspaceId),
          isNull(workflow.archivedAt)
        )
      )
      .limit(1)
    if (!sourceRow || !destinationRow) return null

    const [activeVersion, sourceState, destinationState] = await Promise.all([
      getWorkflowDeploymentVersion(source.workflowId, 'active', tx),
      loadWorkflowFromNormalizedTables(source.workflowId, tx, { persistMigrations: false }),
      loadWorkflowFromNormalizedTables(destination.workflowId, tx, { persistMigrations: false }),
    ])
    if (!activeVersion?.state || !sourceState || !destinationState) return null
    const deployedState = await materializeDeploymentState(
      source.workflowId,
      activeVersion,
      source.workspaceId,
      tx,
      { cache: false }
    )
    const sourceExportPayload = await buildWorkflowExportPayload(sourceRow, {
      includeReferences: true,
      executor: tx,
      persistMigrations: false,
    })
    if (!sourceExportPayload) return null
    const folderIndex = await loadActiveFolderPathIndex(source.workspaceId, 'workflow', tx, {
      maxRows: MAX_FOLDERS_PER_WORKSPACE,
    })
    const folderPath = workflowFolderPathForId(folderIndex, sourceRow.folderId)
    const wireExport = v2WorkflowExportPayloadSchema.safeParse(
      workflowExportWithFolderPath(sourceExportPayload, folderPath)
    )
    if (!wireExport.success) return null
    const sourceExportSha256 = workflowExportFingerprint(
      withPortableApiHeaderReferences(wireExport.data, sourceState.blocks)
    )
    if (!sourceExportSha256) return null

    const draftSha256 = workflowOperationFingerprint(
      mappedImportDraftFingerprintInput(
        {
          ...destinationState,
          variables: parseWorkflowVariables(destinationRow.variables),
        },
        {
          id: destinationRow.id,
          workspaceId: destination.workspaceId,
          name: destinationRow.name,
          description: destinationRow.description,
        }
      )
    )
    const receipt = await findWorkspaceOperationReceipt(
      tx,
      destination.workspaceId,
      requestId,
      requestHash
    )
    return {
      activeVersion,
      sourceExportSha256,
      sourceIsClean: !hasWorkflowChanged(
        buildWorkflowDeploymentSnapshot(sourceState, sourceRow.variables),
        buildWorkflowDeploymentSnapshot(deployedState, deployedState.variables)
      ),
      destinationDraftSha256: draftSha256,
      receipt,
    }
  })

  if (!snapshot || !snapshot.sourceExportSha256) {
    conflict('source, destination or active deployment is unavailable')
  }
  return verifyMappedWorkflowImportSnapshot(request, requestHash, requestSourceSha256, snapshot)
}
