import { NextResponse } from 'next/server'
import { readFlowConversationListContract } from '@/lib/api/contracts/flow'
import {
  defineInternalJsonRoute,
  internalRateLimits,
  internalSessionAuth,
} from '@/lib/api/server/routes'
import { flowWorkspaceOperations } from '@/lib/flow/application/operations'
import { readFlowConversationListUseCase } from '@/lib/flow/application/read-conversations'
import { internalWorkspaceErrorPolicies } from '@/lib/workspaces/api/route-policies'

export const dynamic = 'force-dynamic'

const FLOW_CONVERSATION_REQUEST_MAX_BYTES = 8192

export const POST = defineInternalJsonRoute({
  contract: readFlowConversationListContract,
  auth: internalSessionAuth,
  operation: flowWorkspaceOperations.conversationList,
  rateLimit: internalRateLimits.user({ bucketName: 'flow.workspace.conversation.list' }),
  errorPolicy: internalWorkspaceErrorPolicies.concealWorkspaceAuthorization,
  parseOptions: {
    maxBodyBytes: FLOW_CONVERSATION_REQUEST_MAX_BYTES,
    validationErrorResponse: () =>
      NextResponse.json({ error: 'Invalid conversation inspector request' }, { status: 400 }),
  },
  mapInput: ({ params, body }) => ({
    workspaceId: params.workspaceId,
    limit: body.limit,
    before: body.before,
  }),
  useCase: readFlowConversationListUseCase,
  staticResponseHeaders: { 'Cache-Control': 'private, no-store' },
})
