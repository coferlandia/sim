import { OrchestrationError } from '@/lib/core/orchestration/types'

const FLOW_STUDIO_UNAVAILABLE_MESSAGE = 'Flow Studio is unavailable'

export class FlowStudioUnavailableError extends OrchestrationError {
  constructor() {
    super('unavailable', FLOW_STUDIO_UNAVAILABLE_MESSAGE)
    this.name = 'FlowStudioUnavailableError'
  }
}

export class FlowStudioWorkspaceNotFoundError extends OrchestrationError {
  constructor() {
    super('not_found', 'Flow workspace not found')
    this.name = 'FlowStudioWorkspaceNotFoundError'
  }
}

export class FlowStudioReconciliationConflictError extends OrchestrationError {
  constructor() {
    super('conflict', 'Flow workspace requires reconciliation')
    this.name = 'FlowStudioReconciliationConflictError'
  }
}

export class FlowStudioInternalError extends OrchestrationError {
  constructor() {
    super('internal', 'Flow Studio request failed')
    this.name = 'FlowStudioInternalError'
  }
}
