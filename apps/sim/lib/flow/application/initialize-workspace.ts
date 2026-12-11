import { defineAuthorizedWorkspaceUseCase } from '@/lib/core/application/authorized-workspace-use-case'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import {
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId,
} from '@/lib/flow/application/workspace-authorization'
import type { FlowWorkspaceReady } from '@/lib/flow/contracts'
import { requestFlowWorkspaceInitialization } from '@/lib/flow/studio-client.server'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

interface InitializeFlowWorkspaceInput {
  workspaceId: string
}

export const initializeFlowWorkspaceUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.initialize,
  InitializeFlowWorkspaceInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowWorkspaceReady
>({
  operation: flowWorkspaceOperations.initialize,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, context }) {
    return requestFlowWorkspaceInitialization({
      organizationId: requireFlowWorkspaceOrganizationId(context),
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
    })
  },
})
