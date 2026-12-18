import { defineAuthorizedWorkspaceUseCase } from '@/lib/core/application/authorized-workspace-use-case'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import {
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId,
} from '@/lib/flow/application/workspace-authorization'
import type { FlowWorkspaceSummary } from '@/lib/flow/contracts'
import { requestFlowWorkspaceSummary } from '@/lib/flow/studio-client.server'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

interface ReadFlowWorkspaceSummaryInput {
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
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, context }) {
    return requestFlowWorkspaceSummary({
      organizationId: requireFlowWorkspaceOrganizationId(context),
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
    })
  },
})
