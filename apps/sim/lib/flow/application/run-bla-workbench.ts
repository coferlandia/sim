import { defineAuthorizedWorkspaceUseCase } from '@/lib/core/application/authorized-workspace-use-case'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import {
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId,
} from '@/lib/flow/application/workspace-authorization'
import type { FlowBlaWorkbench, FlowBlaWorkbenchInput } from '@/lib/flow/contracts'
import { requestFlowBlaWorkbench } from '@/lib/flow/studio-client.server'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

interface RunFlowBlaWorkbenchInput extends FlowBlaWorkbenchInput {
  workspaceId: string
}

export const runFlowBlaWorkbenchUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.blaWorkbenchRun,
  RunFlowBlaWorkbenchInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowBlaWorkbench
>({
  operation: flowWorkspaceOperations.blaWorkbenchRun,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, input, context }) {
    return requestFlowBlaWorkbench({
      organizationId: requireFlowWorkspaceOrganizationId(context),
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
      fixtureId: input.fixtureId,
      expectedCorpusSemanticHash: input.expectedCorpusSemanticHash,
      mode: input.mode,
    })
  },
})
