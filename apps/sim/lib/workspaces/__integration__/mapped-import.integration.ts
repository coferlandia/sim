import { db } from '@sim/db'
import {
  customTools,
  outboxEvent,
  permissions,
  user,
  workflow,
  workflowBlocks,
  workflowDeploymentVersion,
  workflowEdges,
  workspace,
  workspaceEnvironment,
  workspaceOperationReceipt,
  workspaceSandbox,
} from '@sim/db/schema'
import { deleteWorkspaceFixture, insertWorkspaceFixture } from '@sim/db/testing/workspace-fixtures'
import { generateId } from '@sim/utils/id'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v2WorkflowExportPayloadSchema } from '@/lib/api/contracts/v2/workflows'
import { importWorkflow } from '@/lib/workflows/application/import-export'
import {
  mappedImportMappingSha256,
  previewWorkflowImport,
} from '@/lib/workflows/application/mapped-import'
import { verifyMappedWorkflowImportEvidence } from '@/lib/workflows/application/verify-mapped-import-evidence'
import {
  buildWorkflowExportPayload,
  workflowExportFingerprint,
} from '@/lib/workflows/operations/export-workflow'
import { loadWorkflowDeploymentSnapshot } from '@/lib/workflows/persistence/utils'
import { buildWorkflowReferenceManifest } from '@/lib/workflows/references/manifest'
import { sanitizeForExport } from '@/lib/workflows/sanitization/json-sanitizer'
import {
  type WorkspaceOperationReport,
  workflowOperationFingerprint,
} from '@/lib/workspaces/operations/receipts'
import type { WorkflowState } from '@/stores/workflows/workflow/types'

const userId = generateId()
const workspaceId = generateId()
const libraryWorkspaceId = generateId()
const libraryOwnerId = generateId()
const libraryPermissionId = generateId()
const librarySandboxId = generateId()
const sandboxId = generateId()
const permissionId = generateId()
const principal = {
  kind: 'personal_api_key',
  userId,
  keyId: generateId(),
  access: 'write',
} as const

function input(name: string) {
  const state: WorkflowState = {
    blocks: {
      fn: {
        id: 'fn',
        type: 'function',
        name: 'Compute',
        position: { x: 0, y: 0 },
        enabled: true,
        outputs: {},
        subBlocks: {
          language: { id: 'language', type: 'dropdown', value: 'javascript' },
          code: { id: 'code', type: 'code', value: 'return 42' },
          sandboxId: { id: 'sandboxId', type: 'combobox', value: 'source-sandbox-label' },
        },
      },
      agent: {
        id: 'agent',
        type: 'agent',
        name: 'Agent',
        position: { x: 200, y: 0 },
        enabled: true,
        outputs: {},
        subBlocks: {
          tools: {
            id: 'tools',
            type: 'tool-input',
            value: JSON.stringify([
              {
                type: 'custom-tool',
                title: name,
                code: 'return 42',
                schema: {
                  type: 'function',
                  function: { name: 'answer', parameters: { type: 'object', properties: {} } },
                },
              },
            ]),
          },
        },
      },
    },
    edges: [{ id: 'source-edge', source: 'fn', target: 'agent' }],
    loops: {},
    parallels: {},
    variables: { answer: { id: 'answer', name: 'answer', type: 'number', value: 42 } },
  }
  return {
    workspaceId,
    name,
    workflow: {
      ...sanitizeForExport(state, { includeReferences: true }),
      referenceManifest: buildWorkflowReferenceManifest(state.blocks),
    },
    mappings: [{ kind: 'sandbox' as const, sourceId: 'source-sandbox-label', targetId: sandboxId }],
  }
}

async function countImports(name: string) {
  return db
    .select({ id: workflow.id })
    .from(workflow)
    .where(and(eq(workflow.workspaceId, workspaceId), eq(workflow.name, name)))
}

describe('authorized mapped imports against PostgreSQL', () => {
  beforeAll(async () => {
    const now = new Date()
    await db.insert(user).values({
      id: userId,
      name: 'Import fixture',
      email: `${userId}@workflow.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await insertWorkspaceFixture(db, {
      id: workspaceId,
      name: 'Mapped import fixture',
      ownerId: userId,
      billedAccountUserId: userId,
      allowPersonalApiKeys: true,
    })
    await db.insert(permissions).values({
      id: permissionId,
      userId,
      entityType: 'workspace',
      entityId: workspaceId,
      permissionType: 'admin',
    })
    await db.insert(workspaceSandbox).values({
      id: sandboxId,
      workspaceId,
      name: 'Fixture JS',
      language: 'javascript',
      specHash: 'fixture-v1',
      createdBy: userId,
    })
    await db.insert(user).values({
      id: libraryOwnerId,
      name: 'Library fixture owner',
      email: `${libraryOwnerId}@workflow.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await insertWorkspaceFixture(db, {
      id: libraryWorkspaceId,
      name: 'Library fixture',
      ownerId: libraryOwnerId,
      billedAccountUserId: libraryOwnerId,
      allowPersonalApiKeys: true,
    })
    await db.insert(permissions).values({
      id: libraryPermissionId,
      userId,
      entityType: 'workspace',
      entityId: libraryWorkspaceId,
      permissionType: 'admin',
    })
    await db.insert(workspaceSandbox).values({
      id: librarySandboxId,
      workspaceId: libraryWorkspaceId,
      name: 'Library fixture JS',
      language: 'javascript',
      specHash: 'fixture-v1',
      createdBy: libraryOwnerId,
    })
    await db.insert(workspaceEnvironment).values({
      id: generateId(),
      workspaceId,
      variables: { FLOW_API_TOKEN: 'unused-fixture-value' },
    })
  })
  afterAll(async () => {
    await deleteWorkspaceFixture(db, eq(workspace.id, libraryWorkspaceId))
    await db.delete(user).where(eq(user.id, libraryOwnerId))
    await deleteWorkspaceFixture(db, eq(workspace.id, workspaceId))
    await db.delete(user).where(eq(user.id, userId))
    await db.$client.end()
  })

  it('verifies an actual import receipt against one clean Library snapshot and its source export', async () => {
    async function createDeployedLibraryWorkflow(label: string) {
      const workflowInput = input(`library-${label}-${generateId()}`)
      const exportedWorkflow = workflowInput.workflow as {
        state: { blocks: Record<string, unknown> }
      }
      const sourceInput = {
        ...workflowInput,
        workspaceId: libraryWorkspaceId,
        mappings: workflowInput.mappings.map((mapping) => ({
          ...mapping,
          targetId: librarySandboxId,
        })),
        workflow: {
          ...workflowInput.workflow,
          state: {
            ...exportedWorkflow.state,
            blocks: {
              fn: exportedWorkflow.state.blocks.fn,
            },
          },
        },
      }
      const sourcePreview = await previewWorkflowImport.execute({ principal, input: sourceInput })
      expect(sourcePreview.ready).toBe(true)
      const created = await importWorkflow.execute({
        principal,
        input: {
          ...sourceInput,
          requestId: generateId(),
          previewFingerprint: sourcePreview.previewFingerprint,
        },
      })
      const apiId = generateId()
      const safeReference = '{{ FLOW_API_TOKEN }}'
      await db.insert(workflowBlocks).values({
        id: apiId,
        workflowId: created.workflow.id,
        type: 'api',
        name: 'API',
        positionX: '200',
        positionY: '0',
        subBlocks: {
          url: { id: 'url', type: 'short-input', value: 'https://example.test/' },
          method: { id: 'method', type: 'dropdown', value: 'GET' },
          headers: {
            id: 'headers',
            type: 'table',
            value: [
              { id: 'literal', cells: { Key: 'Authorization', Value: 'literal-fixture-secret' } },
              { id: 'invalid', cells: { Key: 'Invalid header', Value: safeReference } },
              { id: 'partial', cells: { Key: 'X-Partial', Value: `Bearer ${safeReference}` } },
              { id: 'symbolic', cells: { Key: 'X-Token', Value: safeReference } },
            ],
          },
        },
      })
      const state = await loadWorkflowDeploymentSnapshot(created.workflow.id)
      if (!state) throw new Error('Library fixture did not load a deployment snapshot')
      const deploymentVersionId = generateId()
      await db.insert(workflowDeploymentVersion).values({
        id: deploymentVersionId,
        workflowId: created.workflow.id,
        version: 1,
        state,
        isActive: true,
      })
      await db
        .update(workflow)
        .set({ isDeployed: true, deployedAt: new Date() })
        .where(eq(workflow.id, created.workflow.id))
      const [record] = await db.select().from(workflow).where(eq(workflow.id, created.workflow.id))
      const payload = await buildWorkflowExportPayload(record, { includeReferences: true })
      if (!payload) throw new Error('Library fixture export is unavailable')
      const { folderId: _folderId, ...metadata } = payload.workflow
      const wire = v2WorkflowExportPayloadSchema.parse({
        ...payload,
        workflow: { ...metadata, folderPath: '/' },
      })
      const api = wire.state.blocks[apiId]
      const headers = api?.subBlocks.headers
      if (!api || !headers) throw new Error('Library API headers are missing from public export')
      expect(headers.value).toBeNull()
      expect(JSON.stringify(payload)).not.toContain('literal-fixture-secret')
      // The existing Flow installer restores only these fields after reading the native draft.
      const portableApi = {
        ...api,
        subBlocks: {
          ...api.subBlocks,
          headers: {
            ...headers,
            value: [
              { id: 'portable-env-header-1', cells: { Key: 'X-Token', Value: safeReference } },
            ],
          },
        },
      }
      return {
        workflowId: created.workflow.id,
        deploymentVersionId,
        payload: {
          ...wire,
          state: { ...wire.state, blocks: { ...wire.state.blocks, [apiId]: portableApi } },
        },
      }
    }

    const source = await createDeployedLibraryWorkflow('verified')
    const previewInput = {
      workspaceId,
      workflow: JSON.stringify(source.payload),
      mappings: [
        { kind: 'sandbox' as const, sourceId: librarySandboxId, targetId: sandboxId },
        { kind: 'env-var' as const, sourceId: 'FLOW_API_TOKEN', targetId: 'FLOW_API_TOKEN' },
      ],
      bindings: [],
      dependentValues: [],
    }
    const preview = await previewWorkflowImport.execute({ principal, input: previewInput })
    expect(
      preview.ready,
      JSON.stringify([preview.unresolvedBindings, preview.unresolvedConfiguration])
    ).toBe(true)
    const originalImport = {
      ...previewInput,
      requestId: generateId(),
      previewFingerprint: preview.previewFingerprint,
    }
    const applied = await importWorkflow.execute({ principal, input: originalImport })
    expect(applied.operation?.kind).toBe('workflow_import')
    const sourceExportSha256 = workflowExportFingerprint(source.payload)
    if (!sourceExportSha256) throw new Error('Library fixture export is not canonical')

    const verificationRequest = {
      source: {
        workspaceId: libraryWorkspaceId,
        workflowId: source.workflowId,
        deploymentVersionId: source.deploymentVersionId,
        version: 1,
        exportSha256: sourceExportSha256,
      },
      destination: { workspaceId, workflowId: applied.workflow.id },
      import: originalImport,
    }
    const snapshot = async () =>
      Promise.all([
        db.select().from(workflow).orderBy(workflow.id),
        db.select().from(workflowBlocks).orderBy(workflowBlocks.id),
        db.select().from(workflowEdges).orderBy(workflowEdges.id),
        db.select().from(workflowDeploymentVersion).orderBy(workflowDeploymentVersion.id),
        db.select().from(workspaceOperationReceipt).orderBy(workspaceOperationReceipt.id),
        db.select().from(outboxEvent).orderBy(outboxEvent.id),
      ])
    const before = await snapshot()
    await expect(
      verifyMappedWorkflowImportEvidence(principal, verificationRequest)
    ).resolves.toMatchObject({
      verified: true,
      sourceWorkflowId: source.workflowId,
      destinationWorkflowId: applied.workflow.id,
      requestId: originalImport.requestId,
      operationId: applied.operation?.operationId,
    })
    expect(await snapshot()).toEqual(before)

    const [libraryPermission] = await db
      .delete(permissions)
      .where(eq(permissions.id, libraryPermissionId))
      .returning()
    if (!libraryPermission) throw new Error('Library fixture permission was not persisted')
    try {
      await expect(
        verifyMappedWorkflowImportEvidence(principal, verificationRequest)
      ).rejects.toMatchObject({ code: 'forbidden' })
      expect(await snapshot()).toEqual(before)
    } finally {
      await db.insert(permissions).values(libraryPermission)
    }

    const unrelatedSource = await createDeployedLibraryWorkflow('unrelated')
    const unrelatedSourceExportSha256 = workflowExportFingerprint(unrelatedSource.payload)
    if (!unrelatedSourceExportSha256) throw new Error('Library fixture export is not canonical')
    await expect(
      verifyMappedWorkflowImportEvidence(principal, {
        ...verificationRequest,
        source: {
          ...verificationRequest.source,
          workflowId: unrelatedSource.workflowId,
          deploymentVersionId: unrelatedSource.deploymentVersionId,
          exportSha256: unrelatedSourceExportSha256,
        },
      })
    ).rejects.toThrow('original import does not contain this Library export')

    await expect(
      verifyMappedWorkflowImportEvidence(principal, {
        ...verificationRequest,
        import: { ...originalImport, requestId: generateId() },
      })
    ).rejects.toThrow('receipt not found')

    await expect(
      verifyMappedWorkflowImportEvidence(principal, {
        ...verificationRequest,
        destination: { ...verificationRequest.destination, workflowId: source.workflowId },
      })
    ).rejects.toMatchObject({ code: 'not_found' })

    const otherWorkspaceId = generateId()
    await expect(
      verifyMappedWorkflowImportEvidence(principal, {
        ...verificationRequest,
        destination: { workspaceId: otherWorkspaceId, workflowId: applied.workflow.id },
        import: { ...originalImport, workspaceId: otherWorkspaceId },
      })
    ).rejects.toMatchObject({ code: 'not_found' })

    const [storedReceipt] = await db
      .select()
      .from(workspaceOperationReceipt)
      .where(eq(workspaceOperationReceipt.requestId, originalImport.requestId))
    if (!storedReceipt) throw new Error('Import receipt was not persisted')
    const storedReport = storedReceipt.report as WorkspaceOperationReport
    const storedEvidence = storedReport.importEvidence
    if (!storedEvidence) throw new Error('Import receipt lacks persisted verification evidence')
    const restoreReceiptReport = () =>
      db
        .update(workspaceOperationReceipt)
        .set({ report: storedReport })
        .where(eq(workspaceOperationReceipt.requestId, originalImport.requestId))

    await db
      .update(workspaceOperationReceipt)
      .set({ requestHash: '0'.repeat(64) })
      .where(eq(workspaceOperationReceipt.requestId, originalImport.requestId))
    await expect(
      verifyMappedWorkflowImportEvidence(principal, verificationRequest)
    ).rejects.toThrow('requestId was already used with different inputs')
    await db
      .update(workspaceOperationReceipt)
      .set({ requestHash: storedReceipt.requestHash })
      .where(eq(workspaceOperationReceipt.requestId, originalImport.requestId))

    const { importedWorkflow: _importedWorkflow, ...incompleteReport } = storedReport
    await db
      .update(workspaceOperationReceipt)
      .set({ report: incompleteReport })
      .where(eq(workspaceOperationReceipt.requestId, originalImport.requestId))
    await expect(
      verifyMappedWorkflowImportEvidence(principal, verificationRequest)
    ).rejects.toThrow('receipt is incomplete or names a different destination')
    await restoreReceiptReport()

    const { importEvidence: _legacyEvidence, ...legacyReport } = storedReport
    await db
      .update(workspaceOperationReceipt)
      .set({ report: legacyReport })
      .where(eq(workspaceOperationReceipt.requestId, originalImport.requestId))
    await expect(
      verifyMappedWorkflowImportEvidence(principal, verificationRequest)
    ).rejects.toThrow('receipt is legacy or incomplete')
    await restoreReceiptReport()

    await db
      .update(workspaceOperationReceipt)
      .set({
        report: {
          ...storedReport,
          importEvidence: {
            ...storedEvidence,
            mappingSha256: '0'.repeat(64),
          },
        },
      })
      .where(eq(workspaceOperationReceipt.requestId, originalImport.requestId))
    await expect(
      verifyMappedWorkflowImportEvidence(principal, verificationRequest)
    ).rejects.toThrow('receipt does not match the normalized request')
    await restoreReceiptReport()

    const [sourceBlock] = await db
      .select()
      .from(workflowBlocks)
      .where(eq(workflowBlocks.workflowId, source.workflowId))
      .limit(1)
    if (!sourceBlock) throw new Error('Library fixture block was not persisted')
    await db
      .update(workflowBlocks)
      .set({ name: `${sourceBlock.name}-changed` })
      .where(eq(workflowBlocks.id, sourceBlock.id))
    await expect(
      verifyMappedWorkflowImportEvidence(principal, verificationRequest)
    ).rejects.toThrow('Library source is not the expected clean active version')
    await db
      .update(workflowBlocks)
      .set({ name: sourceBlock.name })
      .where(eq(workflowBlocks.id, sourceBlock.id))

    await db
      .update(workflow)
      .set({ name: 'Changed after import' })
      .where(eq(workflow.id, applied.workflow.id))
    await expect(
      verifyMappedWorkflowImportEvidence(principal, verificationRequest)
    ).rejects.toThrow('destination draft changed after import')
  })

  it('commits one graph, inline tool, variables, receipt and outbox entry for concurrent retries', async () => {
    const name = `import-${generateId()}`
    const request = input(name)
    const outboxBefore = await db
      .select({ id: outboxEvent.id })
      .from(outboxEvent)
      .where(
        and(
          eq(outboxEvent.eventType, 'workspace.workflows.changed'),
          sql`${outboxEvent.payload}->>'workspaceId' = ${workspaceId}`
        )
      )
    const preview = await previewWorkflowImport.execute({ principal, input: request })
    expect(preview.ready).toBe(true)
    const mutation = {
      ...request,
      requestId: generateId(),
      previewFingerprint: preview.previewFingerprint,
    }
    const results = await Promise.all(
      Array.from({ length: 20 }, () => importWorkflow.execute({ principal, input: mutation }))
    )
    expect(new Set(results.map((result) => result.operation?.operationId)).size).toBe(1)
    const result = results[0]
    expect(await countImports(name)).toHaveLength(1)
    const [stored] = await db.select().from(workflow).where(eq(workflow.id, result.workflow.id))
    expect(stored.isDeployed).toBe(false)
    expect(stored.variables).toMatchObject({
      [result.operation!.idMap!.answer]: { name: 'answer', value: 42 },
    })
    expect(result.operation!.idMap!.answer).not.toBe('answer')
    const blocks = await db
      .select()
      .from(workflowBlocks)
      .where(eq(workflowBlocks.workflowId, result.workflow.id))
    expect(blocks).toHaveLength(2)
    const summary = [
      { id: result.operation!.idMap!.fn, type: 'function', name: 'Compute' },
      { id: result.operation!.idMap!.agent, type: 'agent', name: 'Agent' },
    ]
    for (const imported of results) expect(imported.workflow.blocks).toEqual(summary)
    expect(blocks.map(({ id, type, name }) => ({ id, type, name }))).toEqual(
      expect.arrayContaining(summary)
    )
    const [edge] = await db
      .select()
      .from(workflowEdges)
      .where(eq(workflowEdges.workflowId, result.workflow.id))
    expect(edge.id).toBe(result.operation!.idMap!['source-edge'])
    expect(edge.id).not.toBe('source-edge')
    expect(edge.sourceBlockId).toBe(result.operation!.idMap!.fn)
    expect(edge.targetBlockId).toBe(result.operation!.idMap!.agent)
    expect(blocks.find((block) => block.type === 'function')?.subBlocks).toMatchObject({
      sandboxId: { value: sandboxId },
    })
    const tools = await db
      .select()
      .from(customTools)
      .where(and(eq(customTools.workspaceId, workspaceId), eq(customTools.title, name)))
    expect(tools).toHaveLength(1)
    const receipts = await db
      .select()
      .from(workspaceOperationReceipt)
      .where(eq(workspaceOperationReceipt.requestId, mutation.requestId))
    expect(receipts).toHaveLength(1)
    const report = receipts[0].report as WorkspaceOperationReport
    expect(report.importedWorkflow?.blocks).toEqual(summary)
    expect(result.operation).not.toHaveProperty('importEvidence')
    expect(report.importEvidence).toEqual({
      version: 2,
      previewFingerprint: mutation.previewFingerprint,
      mappingSha256: mappedImportMappingSha256(request),
      destinationDraftSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(receipts[0].requestHash).toBe(
      workflowOperationFingerprint({
        workspaceId,
        folderPath: '/',
        name,
        workflow: request.workflow,
        mappings: request.mappings,
        bindings: [],
        dependentValues: [],
        previewFingerprint: mutation.previewFingerprint,
      })
    )
    /** Replay describes the committed import, even after the current graph changes. */
    await db
      .update(workflowBlocks)
      .set({ name: 'Renamed after import' })
      .where(eq(workflowBlocks.id, summary[0].id))
    const replay = await importWorkflow.execute({ principal, input: mutation })
    expect(replay.replayed).toBe(true)
    expect(replay.workflow.blocks).toEqual(summary)
    expect(replay.operation).not.toHaveProperty('importEvidence')
    /** Legacy receipts remain replayable without inventing an empty/current summary. */
    const { blocks: _blocks, ...legacyWorkflow } = report.importedWorkflow!
    const legacyReport = { ...report, importedWorkflow: legacyWorkflow }
    const { importEvidence, ...legacyReportWithoutEvidence } = legacyReport
    expect(importEvidence).toBeDefined()
    await db
      .update(workspaceOperationReceipt)
      .set({ report: legacyReportWithoutEvidence })
      .where(eq(workspaceOperationReceipt.requestId, mutation.requestId))
    const legacyReplay = await importWorkflow.execute({ principal, input: mutation })
    expect(legacyReplay.replayed).toBe(true)
    expect(legacyReplay.workflow).not.toHaveProperty('blocks')
    expect(legacyReplay.workflow.id).toBe(result.workflow.id)
    expect(legacyReplay.operation).not.toHaveProperty('importEvidence')
    expect(await countImports(name)).toHaveLength(1)
    const outboxAfter = await db
      .select({ id: outboxEvent.id })
      .from(outboxEvent)
      .where(
        and(
          eq(outboxEvent.eventType, 'workspace.workflows.changed'),
          sql`${outboxEvent.payload}->>'workspaceId' = ${workspaceId}`
        )
      )
    expect(outboxAfter).toHaveLength(outboxBefore.length + 1)
    await db
      .update(workspaceSandbox)
      .set({ specHash: 'changed-after-commit' })
      .where(eq(workspaceSandbox.id, sandboxId))
    expect(
      (await importWorkflow.execute({ principal, input: mutation })).operation?.operationId
    ).toBe(result.operation?.operationId)
    await expect(
      importWorkflow.execute({ principal, input: { ...mutation, name: `${name}-changed` } })
    ).rejects.toThrow('different inputs')
    await db.delete(permissions).where(eq(permissions.id, permissionId))
    await expect(importWorkflow.execute({ principal, input: mutation })).rejects.toThrow()
    await db.insert(permissions).values({
      id: permissionId,
      userId,
      entityType: 'workspace',
      entityId: workspaceId,
      permissionType: 'admin',
    })
  })

  it('refuses stale or unresolved bindings without any business writes', async () => {
    const name = `stale-${generateId()}`
    const request = input(name)
    const preview = await previewWorkflowImport.execute({ principal, input: request })
    await db
      .update(workspaceSandbox)
      .set({ specHash: 'changed-before-apply' })
      .where(eq(workspaceSandbox.id, sandboxId))
    await expect(
      importWorkflow.execute({
        principal,
        input: {
          ...request,
          requestId: generateId(),
          previewFingerprint: preview.previewFingerprint,
        },
      })
    ).rejects.toThrow('stale')
    expect(await countImports(name)).toHaveLength(0)
    const unresolved = { ...request, mappings: [] }
    const next = await previewWorkflowImport.execute({ principal, input: unresolved })
    expect(next.ready).toBe(false)
    await expect(
      importWorkflow.execute({
        principal,
        input: {
          ...unresolved,
          requestId: generateId(),
          previewFingerprint: next.previewFingerprint,
        },
      })
    ).rejects.toThrow('configuration')
    expect(await countImports(name)).toHaveLength(0)
  })

  it('refuses a resource injected as a dependent value', async () => {
    const request = input(`invalid-${generateId()}`)
    await expect(
      previewWorkflowImport.execute({
        principal,
        input: {
          ...request,
          dependentValues: [{ blockId: 'fn', subBlockKey: 'sandboxId', value: 'foreign-sandbox' }],
        },
      })
    ).rejects.toThrow('not configurable')
  })
})
