import { defineAuthorizedWorkspaceUseCase } from '@/lib/core/application/authorized-workspace-use-case'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import {
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId,
} from '@/lib/flow/application/workspace-authorization'
import type { FlowUsageSummaryInput } from '@/lib/flow/contracts'
import { requestFlowUsageSummary } from '@/lib/flow/studio-client.server'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

interface ReadFlowUsageSummaryInput extends FlowUsageSummaryInput {
  workspaceId: string
}

export const readFlowUsageSummaryUseCase = defineAuthorizedWorkspaceUseCase({
  operation: flowWorkspaceOperations.usageSummary,
  resolveContext: ({ input }: { input: ReadFlowUsageSummaryInput }) =>
    resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, input, context }) {
    return requestFlowUsageSummary({
      organizationId: requireFlowWorkspaceOrganizationId(context),
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
      fromAt: input.fromAt,
      toAt: input.toAt,
      ...(input.provider === undefined ? {} : { provider: input.provider }),
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
    })
  },
})
