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

export class FlowStudioConversationInvalidRequestError extends OrchestrationError {
  constructor() {
    super('validation', 'Invalid conversation inspector request')
    this.name = 'FlowStudioConversationInvalidRequestError'
  }
}

export class FlowStudioConversationRequestTooLargeError extends OrchestrationError {
  constructor() {
    super('payload_too_large', 'Conversation inspector request is too large')
    this.name = 'FlowStudioConversationRequestTooLargeError'
  }
}

export class FlowStudioConversationNotFoundError extends OrchestrationError {
  constructor() {
    super('not_found', 'Flow conversation not found')
    this.name = 'FlowStudioConversationNotFoundError'
  }
}

export class FlowStudioInternalError extends OrchestrationError {
  constructor() {
    super('internal', 'Flow Studio request failed')
    this.name = 'FlowStudioInternalError'
  }
}

export class FlowStudioBlaPackageInvalidError extends OrchestrationError {
  constructor() {
    super('validation', 'BLA package is invalid')
    this.name = 'FlowStudioBlaPackageInvalidError'
  }
}

export class FlowStudioBlaPreviewResponseTooLargeError extends OrchestrationError {
  constructor() {
    super('validation', 'BLA preview response is too large')
    this.name = 'FlowStudioBlaPreviewResponseTooLargeError'
  }
}

export class FlowStudioBlaPackageTooLargeError extends OrchestrationError {
  constructor() {
    super('payload_too_large', 'BLA package is too large')
    this.name = 'FlowStudioBlaPackageTooLargeError'
  }
}

export class FlowStudioBlaWorkbenchInvalidRequestError extends OrchestrationError {
  constructor() {
    super('validation', 'Invalid BLA Workbench request')
    this.name = 'FlowStudioBlaWorkbenchInvalidRequestError'
  }
}

export class FlowStudioBlaWorkbenchRequestTooLargeError extends OrchestrationError {
  constructor() {
    super('payload_too_large', 'BLA Workbench request is too large')
    this.name = 'FlowStudioBlaWorkbenchRequestTooLargeError'
  }
}

export class FlowStudioBlaWorkbenchFixtureMismatchError extends OrchestrationError {
  constructor() {
    super('conflict', 'BLA Workbench fixture does not match')
    this.name = 'FlowStudioBlaWorkbenchFixtureMismatchError'
  }
}

export class FlowStudioModelLabRejectedError extends OrchestrationError {
  constructor() {
    super('validation', 'Model Lab request rejected')
    this.name = 'FlowStudioModelLabRejectedError'
  }
}

export class FlowStudioOrganizationNotFoundError extends OrchestrationError {
  constructor() {
    super('not_found', 'Organization not found')
    this.name = 'FlowStudioOrganizationNotFoundError'
  }
}
