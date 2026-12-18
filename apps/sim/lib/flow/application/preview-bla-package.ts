import { defineAuthorizedWorkspaceUseCase } from '@/lib/core/application/authorized-workspace-use-case'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import {
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId,
} from '@/lib/flow/application/workspace-authorization'
import type { FlowBlaPackagePreview, FlowBlaPackagePreviewInput } from '@/lib/flow/contracts'
import { requestFlowBlaPackagePreview } from '@/lib/flow/studio-client.server'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

interface PreviewFlowBlaPackageInput extends FlowBlaPackagePreviewInput {
  workspaceId: string
}

export const previewFlowBlaPackageUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.blaPreview,
  PreviewFlowBlaPackageInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowBlaPackagePreview
>({
  operation: flowWorkspaceOperations.blaPreview,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, input, context }) {
    return requestFlowBlaPackagePreview({
      organizationId: requireFlowWorkspaceOrganizationId(context),
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
      payload: input.payload,
    })
  },
})
