import { defineAuthorizedWorkspaceUseCase } from '@/lib/core/application/authorized-workspace-use-case'
import { OrchestrationError } from '@/lib/core/orchestration/types'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import {
  authorizeFlowWorkspace,
  requireFlowWorkspaceOrganizationId,
} from '@/lib/flow/application/workspace-authorization'
import type {
  FlowConversationDetail,
  FlowConversationList,
  FlowConversationTurns,
  FlowDialogueCursor,
  FlowTurnCursor,
} from '@/lib/flow/contracts'
import {
  requestFlowConversationDetail,
  requestFlowConversationList,
  requestFlowConversationTurns,
} from '@/lib/flow/studio-client.server'
import { resolveActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

interface ReadFlowConversationListInput {
  workspaceId: string
  limit: number
  before: FlowDialogueCursor | null
}

interface ReadFlowConversationDetailInput {
  workspaceId: string
  dialogueId: string
}

interface ReadFlowConversationTurnsInput extends ReadFlowConversationDetailInput {
  limit: number
  after: FlowTurnCursor | null
}

function invalidConversationRequest(): never {
  throw new OrchestrationError('validation', 'Invalid conversation inspector request')
}

function requireListCursorScope(
  cursor: FlowDialogueCursor | null,
  organizationId: string,
  workspaceId: string
): void {
  if (
    cursor &&
    (cursor.organizationId !== organizationId || cursor.workspaceId !== workspaceId)
  ) {
    invalidConversationRequest()
  }
}

function requireTurnCursorScope(
  cursor: FlowTurnCursor | null,
  organizationId: string,
  workspaceId: string,
  dialogueId: string
): void {
  if (
    cursor &&
    (cursor.organizationId !== organizationId ||
      cursor.workspaceId !== workspaceId ||
      cursor.dialogueId !== dialogueId)
  ) {
    invalidConversationRequest()
  }
}

export const readFlowConversationListUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.conversationList,
  ReadFlowConversationListInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowConversationList
>({
  operation: flowWorkspaceOperations.conversationList,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, input, context }) {
    const organizationId = requireFlowWorkspaceOrganizationId(context)
    requireListCursorScope(input.before, organizationId, context.workspaceId)
    return requestFlowConversationList({
      organizationId,
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
      limit: input.limit,
      before: input.before,
    })
  },
})

export const readFlowConversationDetailUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.conversationDetail,
  ReadFlowConversationDetailInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowConversationDetail
>({
  operation: flowWorkspaceOperations.conversationDetail,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, input, context }) {
    return requestFlowConversationDetail({
      organizationId: requireFlowWorkspaceOrganizationId(context),
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
      dialogueId: input.dialogueId,
    })
  },
})

export const readFlowConversationTurnsUseCase = defineAuthorizedWorkspaceUseCase<
  typeof flowWorkspaceOperations.conversationTurns,
  ReadFlowConversationTurnsInput,
  Awaited<ReturnType<typeof resolveActiveWorkspaceApplicationContext>>,
  FlowConversationTurns
>({
  operation: flowWorkspaceOperations.conversationTurns,
  resolveContext: ({ input }) => resolveActiveWorkspaceApplicationContext(input.workspaceId),
  authorizationOptions: {},
  authorizeResource: authorizeFlowWorkspace,
  async execute({ principal, input, context }) {
    const organizationId = requireFlowWorkspaceOrganizationId(context)
    requireTurnCursorScope(input.after, organizationId, context.workspaceId, input.dialogueId)
    return requestFlowConversationTurns({
      organizationId,
      workspaceId: context.workspaceId,
      actorUserId: principal.userId,
      dialogueId: input.dialogueId,
      limit: input.limit,
      after: input.after,
    })
  },
})
