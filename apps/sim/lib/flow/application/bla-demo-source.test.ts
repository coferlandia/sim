import { describe, expect, it } from 'vitest'
import { isApprovedBlaDemoWorkflow } from '@/lib/flow/application/bla-demo-source'
import type { WorkflowState } from '@/stores/workflows/workflow/types'

const referenceWorkflow: WorkflowState = {
  blocks: {
    start: {
      id: 'start',
      type: 'start_trigger',
      name: 'Start',
      position: { x: 0, y: 0 },
      subBlocks: {
        inputFormat: {
          id: 'inputFormat',
          type: 'input-format',
          value: [
            { name: 'input', type: 'string', value: '' },
            { name: 'conversationId', type: 'string', value: '' },
          ],
        },
        runMetadata: { id: 'runMetadata', type: 'switch', value: true },
      },
      outputs: {},
      enabled: true,
    },
    sim_chat_turn: {
      id: 'sim_chat_turn',
      type: 'api',
      name: 'BLA Chat Turn',
      position: { x: 320, y: 0 },
      subBlocks: {
        url: {
          id: 'url',
          type: 'short-input',
          value: '{{COFERLANDIA_FLOW_BASE_URL}}/semantic/v1/sim-chat/turn',
        },
        method: { id: 'method', type: 'dropdown', value: 'POST' },
        params: { id: 'params', type: 'table', value: [] },
        headers: {
          id: 'headers',
          type: 'table',
          value: [
            { id: 'content-type', cells: { Key: 'Content-Type', Value: 'application/json' } },
            {
              id: 'service-auth',
              cells: { Key: 'Authorization', Value: '{{COFERLANDIA_FLOW_AUTH_HEADER}}' },
            },
          ],
        },
        body: {
          id: 'body',
          type: 'code',
          value: {
            input: '<start.input>',
            conversation_id: '<start.conversationId>',
            metadata: {
              workspace_id: '<start.metadata.workspaceId>',
              workflow_id: '<start.metadata.workflowId>',
              execution_id: '<start.metadata.executionId>',
            },
          },
        },
        timeout: { id: 'timeout', type: 'short-input', value: 30000 },
        retries: { id: 'retries', type: 'short-input', value: 0 },
        retryNonIdempotent: { id: 'retryNonIdempotent', type: 'switch', value: false },
        redirectPolicyVersion: {
          id: 'redirectPolicyVersion',
          type: 'short-input',
          value: 'standard-v1',
        },
        sendCredentialsOnCrossOriginRedirect: {
          id: 'sendCredentialsOnCrossOriginRedirect',
          type: 'switch',
          value: false,
        },
      },
      outputs: {},
      enabled: true,
    },
    chat_response: {
      id: 'chat_response',
      type: 'response',
      name: 'Return BLA Chat Turn',
      position: { x: 640, y: 0 },
      subBlocks: {
        dataMode: { id: 'dataMode', type: 'dropdown', value: 'json' },
        data: {
          id: 'data',
          type: 'code',
          value: {
            dialogue_id: '<blachatturn.data.dialogue_id>',
            turn_id: '<blachatturn.data.turn_id>',
            boundary: '<blachatturn.data.boundary>',
            public_response: '<blachatturn.data.public_response>',
            state_revision: '<blachatturn.data.state_revision>',
          },
        },
        status: { id: 'status', type: 'short-input', value: 200 },
        headers: { id: 'headers', type: 'table', value: [] },
      },
      outputs: {},
      enabled: true,
    },
  },
  edges: [
    { id: 'e-start-turn', source: 'start', target: 'sim_chat_turn' },
    { id: 'e-turn-response', source: 'sim_chat_turn', target: 'chat_response' },
  ],
  loops: {},
  parallels: {},
  variables: {},
}

describe('approved BLA source workflow', () => {
  it('admits the exact no-effect reference graph', () => {
    expect(isApprovedBlaDemoWorkflow(referenceWorkflow, {})).toBe(true)
  })

  it('rejects an API block that can reach a non-Flow service', () => {
    const changed = structuredClone(referenceWorkflow)
    changed.blocks.sim_chat_turn.subBlocks.url.value = 'https://example.com/write'
    expect(isApprovedBlaDemoWorkflow(changed, {})).toBe(false)
  })

  it('rejects additional effect-capable blocks', () => {
    const changed = structuredClone(referenceWorkflow)
    changed.blocks.extra = {
      ...structuredClone(changed.blocks.sim_chat_turn),
      id: 'extra',
      name: 'Unreviewed request',
    }
    expect(isApprovedBlaDemoWorkflow(changed, {})).toBe(false)
  })
})
