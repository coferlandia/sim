import { getFlowStudioConfig } from '@/lib/flow/config.server'

interface FlowWorkspaceNavigationContext {
  hostOrganizationId: string | null
  viewer: {
    isHostOrganizationAdmin: boolean
  }
}

/**
 * Presentation-only eligibility for the workspace shell.
 *
 * Authorization still happens in the Flow application use case. Any malformed Flow
 * configuration hides the entry instead of making the rest of Sim unavailable.
 */
export function isFlowWorkspaceNavigationEnabled(
  context: FlowWorkspaceNavigationContext
): boolean {
  try {
    const config = getFlowStudioConfig()
    return (
      config.enabled &&
      context.hostOrganizationId === config.organizationId &&
      context.viewer.isHostOrganizationAdmin
    )
  } catch {
    return false
  }
}
