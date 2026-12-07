import {
  defineAuthorizedWorkspaceUseCase,
} from '@/lib/core/application/authorized-workspace-use-case'
import { requireOrganizationMembership } from '@/lib/core/application/organization-authorization'
import { OrchestrationError } from '@/lib/core/orchestration/types'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { getFlowStudioConfig } from '@/lib/flow/config.server'
import type { FlowWorkspaceSummary } from '@/lib/flow/contracts'
import { FlowStudioUnavailableError } from '@/lib/flow/errors'
import { requestFlowWorkspaceSummary } from '@/lib/flow/studio-client.server'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

export interface ReadFlowWorkspaceSummaryInput {
  workspaceId: string
}

export const readFlowWorkspaceSummaryUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.summaryRead,
  ReadFlowWorkspaceSummaryInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowWorkspaceSummary
>({
  operation: flowWorkspaceOperations.summaryRead,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  async authorizeResource({ principal, context }) {
    const config = getFlowStudioConfig()
    if (!config.enabled) throw new FlowStudioUnavailableError()

    if (
      context.workspaceOrganizationId === null ||
      context.workspaceOrganizationId !== config.organizationId
    ) {
      throw new OrchestrationError('not_found', 'Workspace not found')
    }

    await requireOrganizationMembership(principal, config.organizationId, 'admin', 'none')
  },
  async execute({ principal, context }) {
    if (!context.workspaceOrganizationId) {
      throw new OrchestrationError('not_found', 'Workspace not found')
    }

    return requestFlowWorkspaceSummary({
      organizationId: context.workspaceOrganizationId,
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
    })
  },
})
