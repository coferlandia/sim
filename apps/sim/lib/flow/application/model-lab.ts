import type { Principal } from '@sim/auth/principal'
import { defineAuthorizedOrganizationUseCase } from '@/lib/core/application/authorized-organization-use-case'
import type { OrganizationMembershipContext } from '@/lib/core/application/organization-authorization'
import { OrchestrationError } from '@/lib/core/orchestration/types'
import { flowModelLabOperations } from '@/lib/flow/application/operations'
import { getFlowStudioEnabledConfig } from '@/lib/flow/config.server'
import type {
  FlowModelLabRollbackInput,
  FlowModelLabSaveInput,
  FlowModelLabSnapshotInput,
} from '@/lib/flow/contracts'
import { FlowStudioOrganizationNotFoundError } from '@/lib/flow/errors'
import { isFlowOperatorCredentialFreshForMembership } from '@/lib/flow/operator-admission.server'
import {
  requestFlowModelLabCapabilities,
  requestFlowModelLabRollback,
  requestFlowModelLabSave,
  requestFlowModelLabSnapshot,
} from '@/lib/flow/studio-client.server'

interface OperatorInput {
  organizationId: string
}

async function authorizeModelLab({
  principal,
  context,
}: {
  principal: Principal
  context: OrganizationMembershipContext
}): Promise<void> {
  if (context.organizationId !== getFlowStudioEnabledConfig().organizationId) {
    throw new FlowStudioOrganizationNotFoundError()
  }
  if (!(await isFlowOperatorCredentialFreshForMembership(principal, context.organizationId))) {
    throw new OrchestrationError('forbidden', 'Flow operator access denied')
  }
}

function actor(context: OrganizationMembershipContext) {
  return { organizationId: context.organizationId, actorUserId: context.userId }
}

export const readFlowModelLabCapabilitiesUseCase = defineAuthorizedOrganizationUseCase({
  operation: flowModelLabOperations.capabilities,
  authorizeResource: authorizeModelLab,
  async execute({ context }: { context: OrganizationMembershipContext; input: OperatorInput }) {
    return requestFlowModelLabCapabilities(actor(context))
  },
})

export const readFlowModelLabSnapshotUseCase = defineAuthorizedOrganizationUseCase({
  operation: flowModelLabOperations.snapshot,
  authorizeResource: authorizeModelLab,
  async execute({
    context,
    input,
  }: {
    context: OrganizationMembershipContext
    input: OperatorInput & FlowModelLabSnapshotInput
  }) {
    return requestFlowModelLabSnapshot({
      ...actor(context),
      capabilityDefinitionId: input.capabilityDefinitionId,
    })
  },
})

export const saveFlowModelLabUseCase = defineAuthorizedOrganizationUseCase({
  operation: flowModelLabOperations.save,
  authorizeResource: authorizeModelLab,
  async execute({
    context,
    input,
  }: {
    context: OrganizationMembershipContext
    input: OperatorInput & FlowModelLabSaveInput
  }) {
    return requestFlowModelLabSave({
      ...actor(context),
      capabilityDefinitionId: input.capabilityDefinitionId,
      candidateProfileIds: input.candidateProfileIds,
      enableSelectedForProduction: input.enableSelectedForProduction,
    })
  },
})

export const rollbackFlowModelLabUseCase = defineAuthorizedOrganizationUseCase({
  operation: flowModelLabOperations.rollback,
  authorizeResource: authorizeModelLab,
  async execute({
    context,
    input,
  }: {
    context: OrganizationMembershipContext
    input: OperatorInput & FlowModelLabRollbackInput
  }) {
    return requestFlowModelLabRollback({
      ...actor(context),
      capabilityDefinitionId: input.capabilityDefinitionId,
      sourceVersionId: input.sourceVersionId,
    })
  },
})
