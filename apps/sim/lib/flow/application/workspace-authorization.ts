import type { Principal } from '@sim/auth/principal'
import { requireOrganizationMembership } from '@/lib/core/application/organization-authorization'
import { OrchestrationError } from '@/lib/core/orchestration/types'
import { getFlowStudioConfig } from '@/lib/flow/config.server'
import { FlowStudioUnavailableError } from '@/lib/flow/errors'
import {
  isFlowOperatorCredentialFreshForMembership,
  requireFlowOperatorOrganizationAdmission,
} from '@/lib/flow/operator-admission.server'
import type { ActiveWorkspaceApplicationContext } from '@/lib/workspaces/application/context'

export function requireFlowWorkspaceOrganizationId(context: ActiveWorkspaceApplicationContext) {
  if (!context.workspaceOrganizationId) {
    throw new OrchestrationError('not_found', 'Workspace not found')
  }
  return context.workspaceOrganizationId
}

export async function authorizeFlowWorkspace(
  {
    principal,
    context,
  }: {
    principal: Principal
    context: ActiveWorkspaceApplicationContext
  },
  options: { requireFreshOperatorAdmission?: boolean } = {}
): Promise<void> {
  const config = getFlowStudioConfig()
  if (!config.enabled) throw new FlowStudioUnavailableError()

  const organizationId = requireFlowWorkspaceOrganizationId(context)
  if (organizationId !== config.organizationId) {
    throw new OrchestrationError('not_found', 'Workspace not found')
  }

  await requireOrganizationMembership(principal, organizationId, 'admin', 'none')
  if (options.requireFreshOperatorAdmission) {
    requireFlowOperatorOrganizationAdmission(organizationId)
  }
  if (!(await isFlowOperatorCredentialFreshForMembership(principal, organizationId))) {
    throw new OrchestrationError('forbidden', 'Flow operator access denied')
  }
}
