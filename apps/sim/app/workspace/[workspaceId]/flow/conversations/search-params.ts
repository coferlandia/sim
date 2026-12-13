import { createParser } from 'nuqs/server'

const FLOW_CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Deliberately nullable: a missing or malformed dialogue is the list destination
 * and must never trigger a detail request.
 */
const parseAsFlowDialogueId = createParser<string>({
  parse(value) {
    return FLOW_CANONICAL_UUID.test(value) ? value : null
  },
  serialize(value) {
    return value
  },
})

export const conversationInspectorParsers = {
  dialogue: parseAsFlowDialogueId,
} as const

/** Selecting a conversation is a destination, so browser Back/Forward must restore it. */
export const conversationInspectorUrlKeys = {
  history: 'push',
  clearOnDefault: true,
} as const
