import { importWorkflowContract } from '@/lib/api/contracts/workflows'
import {
  defineInternalJsonRoute,
  internalOrchestrationErrorPolicy,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { captureServerEvent } from '@/lib/posthog/server'
import { importWorkflow } from '@/lib/workflows/application/import-export'
import { workflowOperations } from '@/lib/workflows/application/operations'

export const POST = defineInternalJsonRoute({
  contract: importWorkflowContract,
  useCase: importWorkflow,
  operation: workflowOperations.import,
  auth: internalSessionAuth,
  rateLimit: internalRateLimits.none({
    reason: 'The authenticated workflow import retains the UI creation admission policy.',
  }),
  errorPolicy: internalOrchestrationErrorPolicy,
  mapInput: ({ body }) => body,
  present: ({ workflow }) => ({ id: workflow.id, name: workflow.name }),
  onSuccess: ({ principal, result: { workflow } }) => {
    void import('@/lib/core/telemetry')
      .then(({ PlatformEvents }) => {
        PlatformEvents.workflowCreated({
          workflowId: workflow.id,
          name: workflow.name,
          workspaceId: workflow.workspaceId,
          folderId: workflow.folderId ?? undefined,
        })
      })
      .catch(() => undefined)
    captureServerEvent(
      principal.userId,
      'workflow_created',
      { workflow_id: workflow.id, workspace_id: workflow.workspaceId, name: workflow.name },
      {
        groups: { workspace: workflow.workspaceId },
        setOnce: { first_workflow_created_at: new Date().toISOString() },
      }
    )
  },
})
