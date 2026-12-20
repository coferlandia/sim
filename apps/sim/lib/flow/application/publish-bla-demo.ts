import { v2WorkflowExportPayloadSchema } from '@/lib/api/contracts/v2/workflows'
import { defineAuthorizedWorkspaceUseCase } from '@/lib/core/application/authorized-workspace-use-case'
import { OrchestrationError } from '@/lib/core/orchestration/types'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import {
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId,
} from '@/lib/flow/application/workspace-authorization'
import type { FlowBlaDemoPublication, FlowBlaDemoPublicationInput } from '@/lib/flow/contracts'
import { requestFlowBlaDemoPublication } from '@/lib/flow/studio-client.server'
import { WorkflowImportError } from '@/lib/workflows/application/import-error'
import {
  exportWorkflow,
  type ImportWorkflowInput,
  importWorkflow,
} from '@/lib/workflows/application/import-export'
import { previewWorkflowImport } from '@/lib/workflows/application/mapped-import'
import { readWorkflowDefinition } from '@/lib/workflows/application/read-workflow-definition'
import { readWorkflowVersion } from '@/lib/workflows/application/read-workflow-version'
import {
  verifyMappedWorkflowImportEvidence,
  withPortableApiHeaderReferences,
} from '@/lib/workflows/application/verify-mapped-import-evidence'
import { hasWorkflowChanged } from '@/lib/workflows/comparison/compare'
import {
  workflowExportFingerprint,
  workflowExportWithFolderPath,
  workflowExportWithTimestamp,
} from '@/lib/workflows/operations/export-workflow'
import { buildWorkflowDeploymentSnapshot } from '@/lib/workflows/persistence/utils'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

interface PublishFlowBlaDemoInput extends FlowBlaDemoPublicationInput {
  workspaceId: string
}

export const publishFlowBlaDemoUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.blaDemoPublish,
  PublishFlowBlaDemoInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowBlaDemoPublication
>({
  operation: flowWorkspaceOperations.blaDemoPublish,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, input, context }) {
    const freshOperatorAdmission = { requireFreshOperatorAdmission: true }
    await authorizeFlowWorkspace({ principal, context }, freshOperatorAdmission)
    if (input.sourceWorkspaceId === context.workspaceId) {
      throw new OrchestrationError('validation', 'Choose a separate Library workspace')
    }

    const sourceContext = await resolveActiveWorkspaceApplicationContext(input.sourceWorkspaceId)
    await authorizeFlowWorkspace({ principal, context: sourceContext }, freshOperatorAdmission)

    const sourceVersionInput = {
      workflowId: input.sourceWorkflowId,
      assertedWorkspaceId: input.sourceWorkspaceId,
      version: 'active' as const,
    }
    const [activeVersion, sourceDraft] = await Promise.all([
      readWorkflowVersion.execute({
        principal,
        input: { ...sourceVersionInput, includeCredentialValues: true },
      }),
      readWorkflowDefinition.execute({
        principal,
        input: {
          workflowId: input.sourceWorkflowId,
          assertedWorkspaceId: input.sourceWorkspaceId,
          state: 'draft',
        },
      }),
    ])
    if (!sourceDraft.state || !activeVersion.version.state) {
      throw new OrchestrationError('conflict', 'Library demo must have an active deployment')
    }
    if (
      hasWorkflowChanged(
        buildWorkflowDeploymentSnapshot(
          { ...sourceDraft.state, isFromNormalizedTables: true },
          sourceDraft.workflow.variables
        ),
        activeVersion.version.state
      )
    ) {
      throw new OrchestrationError('conflict', 'Library demo has unpublished changes')
    }

    const sourceExport = await exportWorkflow.execute({
      principal,
      input: {
        workflowId: input.sourceWorkflowId,
        includeReferences: true,
        includeWorkspaceBindings: false,
      },
    })
    if (sourceExport.payload.workflow.workspaceId !== input.sourceWorkspaceId) {
      throw new OrchestrationError('not_found', 'Library demo not found')
    }
    const exportPayload = v2WorkflowExportPayloadSchema.parse(
      workflowExportWithFolderPath(sourceExport.payload, sourceExport.folderPath)
    )
    const stableExportPayload = workflowExportWithTimestamp(
      exportPayload,
      activeVersion.version.createdAt
    )
    const importWorkflowPayload = withPortableApiHeaderReferences(
      stableExportPayload,
      sourceDraft.state.blocks
    )
    const sourceExportSha256 = workflowExportFingerprint(importWorkflowPayload)
    if (!sourceExportSha256) {
      throw new OrchestrationError('conflict', 'Library demo export is not portable')
    }

    const sourceExportJson = JSON.stringify(importWorkflowPayload)
    if (!sourceExportJson) {
      throw new OrchestrationError('conflict', 'Library demo export is not portable')
    }
    const importInput: ImportWorkflowInput = {
      workspaceId: context.workspaceId,
      workflow: sourceExportJson,
      requestId: input.requestId,
      mappings: input.mappings,
      bindings: input.bindings,
      dependentValues: input.dependentValues,
    }
    const preview = await previewWorkflowImport.execute({ principal, input: importInput })
    if (!preview.ready) {
      throw new OrchestrationError('conflict', 'Complete the demo import choices before publishing')
    }
    const completedImport = await importWorkflow.execute({
      principal,
      input: { ...importInput, previewFingerprint: preview.previewFingerprint },
    })
    const importedWorkflowId = completedImport.workflow.id
    const provenance = await verifyMappedWorkflowImportEvidence(principal, {
      source: {
        workspaceId: input.sourceWorkspaceId,
        workflowId: input.sourceWorkflowId,
        deploymentVersionId: activeVersion.version.id,
        version: activeVersion.version.version,
        exportSha256: sourceExportSha256,
      },
      destination: {
        workspaceId: context.workspaceId,
        workflowId: importedWorkflowId,
      },
      import: { ...importInput, previewFingerprint: preview.previewFingerprint },
    })

    const [admittedSourceContext, admittedDestinationContext] = await Promise.all([
      resolveActiveWorkspaceApplicationContext(input.sourceWorkspaceId),
      resolveActiveWorkspaceApplicationContext(context.workspaceId),
    ])
    await Promise.all([
      authorizeFlowWorkspace({ principal, context: admittedSourceContext }, freshOperatorAdmission),
      authorizeFlowWorkspace(
        { principal, context: admittedDestinationContext },
        freshOperatorAdmission
      ),
    ])
    const organizationId = requireFlowWorkspaceOrganizationId(admittedDestinationContext)
    if (requireFlowWorkspaceOrganizationId(admittedSourceContext) !== organizationId) {
      throw new OrchestrationError('not_found', 'Workspace not found')
    }

    try {
      return await requestFlowBlaDemoPublication({
        organizationId,
        workspaceId: admittedDestinationContext.workspaceId,
        actorUserId: principal.userId,
        sourceWorkspaceId: input.sourceWorkspaceId,
        sourceWorkflowId: input.sourceWorkflowId,
        requestId: input.requestId,
        destinationWorkflowId: importedWorkflowId,
        expectedRouteVersionId: input.expectedRouteVersionId,
        provenance,
      })
    } catch (error) {
      if (!(error instanceof OrchestrationError)) throw error
      throw new WorkflowImportError(
        error.code,
        `The import is complete but Flow publication is pending. Retry with request ID ${input.requestId}.`,
        { applied: true, requestId: input.requestId, workflowId: importedWorkflowId }
      )
    }
  },
})
