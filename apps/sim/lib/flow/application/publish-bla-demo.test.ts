import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authorizeFlowWorkspace: vi.fn(),
  buildWorkflowDeploymentSnapshot: vi.fn(() => ({})),
  exportWorkflow: vi.fn(),
  hasWorkflowChanged: vi.fn(() => false),
  importWorkflow: vi.fn(),
  previewWorkflowImport: vi.fn(),
  readWorkflowDefinition: vi.fn(),
  readWorkflowVersion: vi.fn(),
  requestFlowBlaDemoPublication: vi.fn(),
  resolveContext: vi.fn(),
  requireFlowWorkspaceOrganizationId: vi.fn(() => 'organization-1'),
  verifyMappedWorkflowImportEvidence: vi.fn(),
  withPortableApiHeaderReferences: vi.fn((payload: unknown) => payload),
  workflowExportFingerprint: vi.fn(() => 'a'.repeat(64)),
  workflowExportWithFolderPath: vi.fn((payload: unknown) => payload),
  workflowExportWithTimestamp: vi.fn((payload: Record<string, any>, timestamp: Date) => ({
    ...payload,
    exportedAt: timestamp.toISOString(),
    state: {
      ...payload.state,
      metadata: { ...payload.state.metadata, exportedAt: timestamp.toISOString() },
    },
  })),
}))

vi.mock('@/lib/core/application/authorized-workspace-use-case', () => ({
  defineAuthorizedWorkspaceUseCase: (definition: {
    resolveContext: (args: { principal: unknown; input: { workspaceId: string } }) => unknown
    execute: (args: { principal: unknown; input: unknown; context: unknown }) => Promise<unknown>
  }) => ({
    execute: async ({ principal, input }: { principal: unknown; input: { workspaceId: string } }) =>
      definition.execute({
        principal,
        input,
        context: await definition.resolveContext({ principal, input }),
      }),
  }),
}))
vi.mock('@/lib/flow/application/operations', () => ({
  flowWorkspaceOperations: { blaDemoPublish: { id: 'flow.workspace.bla.demo.publish' } },
}))
vi.mock('@/lib/flow/application/workspace-authorization', () => ({
  authorizeFlowWorkspace: mocks.authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId: mocks.requireFlowWorkspaceOrganizationId,
}))
vi.mock('@/lib/flow/studio-client.server', () => ({
  requestFlowBlaDemoPublication: mocks.requestFlowBlaDemoPublication,
}))
vi.mock('@/lib/workflows/application/import-export', () => ({
  exportWorkflow: { execute: mocks.exportWorkflow },
  importWorkflow: { execute: mocks.importWorkflow },
}))
vi.mock('@/lib/workflows/application/mapped-import', () => ({
  previewWorkflowImport: { execute: mocks.previewWorkflowImport },
}))
vi.mock('@/lib/workflows/application/read-workflow-definition', () => ({
  readWorkflowDefinition: { execute: mocks.readWorkflowDefinition },
}))
vi.mock('@/lib/workflows/application/read-workflow-version', () => ({
  readWorkflowVersion: { execute: mocks.readWorkflowVersion },
}))
vi.mock('@/lib/workflows/application/verify-mapped-import-evidence', () => ({
  verifyMappedWorkflowImportEvidence: mocks.verifyMappedWorkflowImportEvidence,
  withPortableApiHeaderReferences: mocks.withPortableApiHeaderReferences,
}))
vi.mock('@/lib/workflows/comparison/compare', () => ({
  hasWorkflowChanged: mocks.hasWorkflowChanged,
}))
vi.mock('@/lib/workflows/operations/export-workflow', () => ({
  workflowExportFingerprint: mocks.workflowExportFingerprint,
  workflowExportWithFolderPath: mocks.workflowExportWithFolderPath,
  workflowExportWithTimestamp: mocks.workflowExportWithTimestamp,
}))
vi.mock('@/lib/workflows/persistence/utils', () => ({
  buildWorkflowDeploymentSnapshot: mocks.buildWorkflowDeploymentSnapshot,
}))
vi.mock('@/lib/workspaces/application/context', () => ({
  resolveActiveWorkspaceApplicationContext: mocks.resolveContext,
}))
vi.mock('@/lib/api/contracts/v2/workflows', () => ({
  v2WorkflowExportPayloadSchema: { parse: (value: unknown) => value },
}))

import { publishFlowBlaDemoUseCase } from '@/lib/flow/application/publish-bla-demo'

const principal = { kind: 'session' as const, userId: 'operator-1', sessionId: 'session-1' }
const createdAt = new Date('2026-12-19T20:00:00.000Z')
const payload = {
  version: '1.0',
  exportedAt: 'transient-export-time',
  workflow: { id: 'source-1', workspaceId: 'library-1' },
  state: { blocks: {}, metadata: { exportedAt: 'transient-export-time' }, variables: {} },
}
const input = {
  workspaceId: 'client-1',
  sourceWorkspaceId: 'library-1',
  sourceWorkflowId: 'source-1',
  requestId: 'h1-bla-product-demo-v1-client-a' as const,
  expectedRouteVersionId: '23fb2276-65fc-45fa-8da7-064e4e49e0f3',
  mappings: [],
}

describe('publishFlowBlaDemoUseCase', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.buildWorkflowDeploymentSnapshot.mockReturnValue({})
    mocks.hasWorkflowChanged.mockReturnValue(false)
    mocks.requireFlowWorkspaceOrganizationId.mockReturnValue('organization-1')
    mocks.workflowExportFingerprint.mockReturnValue('a'.repeat(64))
    mocks.workflowExportWithFolderPath.mockReturnValue(payload)
    mocks.workflowExportWithTimestamp.mockImplementation((value, timestamp) => ({
      ...value,
      exportedAt: timestamp.toISOString(),
      state: {
        ...value.state,
        metadata: { ...value.state.metadata, exportedAt: timestamp.toISOString() },
      },
    }))
    mocks.withPortableApiHeaderReferences.mockImplementation((value) => value)
    mocks.resolveContext.mockImplementation(async (workspaceId: string) => ({
      workspaceId,
      workspaceOrganizationId: 'organization-1',
    }))
    mocks.readWorkflowVersion.mockResolvedValue({
      version: { id: 'source-version-1', version: 1, createdAt, state: {} },
    })
    mocks.readWorkflowDefinition.mockResolvedValue({
      state: { blocks: {} },
      workflow: { variables: {} },
    })
    mocks.exportWorkflow.mockResolvedValue({
      payload: { ...payload, workflow: { ...payload.workflow, workspaceId: 'library-1' } },
      folderPath: '/',
    })
    mocks.previewWorkflowImport.mockResolvedValue({ ready: true, previewFingerprint: 'preview-1' })
    mocks.importWorkflow.mockResolvedValue({ workflow: { id: 'destination-workflow-1' } })
    mocks.verifyMappedWorkflowImportEvidence.mockResolvedValue({ verified: true })
    mocks.requestFlowBlaDemoPublication.mockResolvedValue({ publicationId: 'publication-1' })
  })

  it('reconstructs import timestamps from the active source version and rechecks admission before Flow', async () => {
    await publishFlowBlaDemoUseCase.execute({ principal, input })

    expect(mocks.workflowExportWithTimestamp).toHaveBeenCalledWith(expect.anything(), createdAt)
    expect(mocks.importWorkflow).toHaveBeenCalledWith({
      principal,
      input: expect.objectContaining({
        workflow: expect.stringContaining(createdAt.toISOString()),
        requestId: input.requestId,
      }),
    })
    expect(mocks.authorizeFlowWorkspace).toHaveBeenCalledTimes(4)
    expect(mocks.authorizeFlowWorkspace).toHaveBeenLastCalledWith(
      expect.objectContaining({ context: expect.objectContaining({ workspaceId: 'client-1' }) }),
      { requireFreshOperatorAdmission: true }
    )
    expect(mocks.requestFlowBlaDemoPublication).toHaveBeenCalledTimes(1)
  })

  it('never calls Flow when native verification refuses the import', async () => {
    mocks.verifyMappedWorkflowImportEvidence.mockRejectedValueOnce(
      new Error('verification refused')
    )

    await expect(publishFlowBlaDemoUseCase.execute({ principal, input })).rejects.toThrow(
      'verification refused'
    )
    expect(mocks.requestFlowBlaDemoPublication).not.toHaveBeenCalled()
  })
})
