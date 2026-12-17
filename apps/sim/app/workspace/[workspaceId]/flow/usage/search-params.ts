import { parseAsString, parseAsStringLiteral } from 'nuqs/server'

export const flowUsageParsers = {
  range: parseAsStringLiteral(['7d', '30d', 'custom']).withDefault('7d'),
  fromAt: parseAsString.withDefault(''),
  toAt: parseAsString.withDefault(''),
  provider: parseAsString.withDefault(''),
  model: parseAsString.withDefault(''),
  workflowId: parseAsString.withDefault(''),
} as const

export const flowUsageUrlKeys = {
  history: 'replace',
  clearOnDefault: true,
} as const
