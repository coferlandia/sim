import { isDeepStrictEqual } from 'node:util'
import type { NormalizedWorkflowData } from '@sim/workflow-persistence/types'

const APPROVED_BLOCK_IDS = ['chat_response', 'sim_chat_turn', 'start']

const START_INPUTS = [
  { name: 'input', type: 'string', value: '' },
  { name: 'conversationId', type: 'string', value: '' },
]

const API_HEADERS = [
  { id: 'content-type', cells: { Key: 'Content-Type', Value: 'application/json' } },
  {
    id: 'service-auth',
    cells: { Key: 'Authorization', Value: '{{COFERLANDIA_FLOW_AUTH_HEADER}}' },
  },
]

const CHAT_REQUEST_BODY = {
  input: '<start.input>',
  conversation_id: '<start.conversationId>',
  metadata: {
    workspace_id: '<start.metadata.workspaceId>',
    workflow_id: '<start.metadata.workflowId>',
    execution_id: '<start.metadata.executionId>',
  },
}

const CHAT_RESPONSE_BODY = {
  dialogue_id: '<blachatturn.data.dialogue_id>',
  turn_id: '<blachatturn.data.turn_id>',
  boundary: '<blachatturn.data.boundary>',
  public_response: '<blachatturn.data.public_response>',
  state_revision: '<blachatturn.data.state_revision>',
}

function exactKeys(value: object, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort()
  return isDeepStrictEqual(keys, [...expected].sort())
}

function subBlockValuesMatch(
  block: NormalizedWorkflowData['blocks'][string],
  expected: Record<string, unknown>
): boolean {
  if (!exactKeys(block.subBlocks, Object.keys(expected))) return false
  return Object.entries(expected).every(([key, value]) =>
    isDeepStrictEqual(block.subBlocks[key]?.value, value)
  )
}

/** Admit only the stock Sim to Flow graph whose sole request is the no-effect BLA turn API. */
export function isApprovedBlaDemoWorkflow(
  state: Pick<NormalizedWorkflowData, 'blocks' | 'edges' | 'loops' | 'parallels'>,
  variables: unknown
): boolean {
  if (
    !isDeepStrictEqual(Object.keys(state.blocks).sort(), APPROVED_BLOCK_IDS) ||
    state.edges.length !== 2 ||
    Object.keys(state.loops).length !== 0 ||
    Object.keys(state.parallels).length !== 0 ||
    !isDeepStrictEqual(variables, {})
  ) {
    return false
  }

  const start = state.blocks.start
  const api = state.blocks.sim_chat_turn
  const response = state.blocks.chat_response
  if (
    !start ||
    !api ||
    !response ||
    start.type !== 'start_trigger' ||
    start.name !== 'Start' ||
    !start.enabled ||
    api.type !== 'api' ||
    api.name !== 'BLA Chat Turn' ||
    !api.enabled ||
    response.type !== 'response' ||
    response.name !== 'Return BLA Chat Turn' ||
    !response.enabled
  ) {
    return false
  }

  const edges = state.edges.map(({ source, target }) => [source, target])
  if (
    !isDeepStrictEqual(edges, [
      ['start', 'sim_chat_turn'],
      ['sim_chat_turn', 'chat_response'],
    ])
  ) {
    return false
  }

  return (
    subBlockValuesMatch(start, {
      inputFormat: START_INPUTS,
      runMetadata: true,
    }) &&
    subBlockValuesMatch(api, {
      url: '{{COFERLANDIA_FLOW_BASE_URL}}/semantic/v1/sim-chat/turn',
      method: 'POST',
      params: [],
      headers: API_HEADERS,
      body: CHAT_REQUEST_BODY,
      timeout: 30_000,
      retries: 0,
      retryNonIdempotent: false,
      redirectPolicyVersion: 'standard-v1',
      sendCredentialsOnCrossOriginRedirect: false,
    }) &&
    subBlockValuesMatch(response, {
      dataMode: 'json',
      data: CHAT_RESPONSE_BODY,
      status: 200,
      headers: [],
    })
  )
}
