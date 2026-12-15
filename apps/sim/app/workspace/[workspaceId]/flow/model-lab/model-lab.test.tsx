/**
 * @vitest-environment jsdom
 */
import { act } from 'react'
import { flushMacrotask } from '@sim/testing'
import {
  apiClientRequestMock,
  apiClientRequestMockFns,
} from '@sim/testing/mocks/api-client-request.mock'
import { authClientMock, authClientMockFns } from '@sim/testing/mocks/auth-client.mock'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api/client/request', () => apiClientRequestMock)
vi.mock('@/lib/auth/client', () => authClientMock)

import { ModelLab } from '@/app/workspace/[workspaceId]/flow/model-lab/model-lab'

const capabilityDefinitionId = '11111111-1111-4111-8111-111111111111'
const ids = [
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '66666666-6666-4666-8666-666666666666',
]
const capability = {
  capability_definition_id: capabilityDefinitionId,
  key: 'fixture',
  name: 'Fixture',
  version: 1,
  required_model_features: [],
}
const snapshot = {
  capability,
  scope: { type: 'system', tenant_id: null, workflow_id: null },
  profiles: ids.map((id, index) => ({
    profile_id: id,
    profile_key: `fixture-${index}`,
    profile_name: `Fixture ${index}`,
    profile_version: 1,
    provider: 'fixture',
    model: `fixture-${index}`,
    display_name: `Profile ${index}`,
    production_eligible: index !== 2,
    compatible: true,
    evidence_badge: 'untested',
    provider_state: 'unknown',
    billing_mode: 'paid',
  })),
  explicit_route: null,
  effective_route: {
    route_id: '22222222-2222-4222-8222-222222222222',
    route_version_id: '33333333-3333-4333-8333-333333333333',
    version: 1,
    candidate_profile_ids: [ids[0]],
    contract_version: null,
    source: 'system_default',
  },
  history: [],
}
const request = apiClientRequestMockFns.mockRequestJson
afterEach(() => {
  request.mockReset()
  authClientMockFns.mockUseSession.mockReset()
  vi.restoreAllMocks()
})

describe('Native Model Lab global editor', () => {
  it('preserves inherited route evidence and requires explicit global enabling and confirmation for an ordered save', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    authClientMockFns.mockUseSession.mockReturnValue({
      data: { user: { id: 'operator' }, session: { id: 'session' } },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    request.mockImplementation(async (contract) => {
      if (contract.path.endsWith('/capabilities'))
        return [{ ...capability, description: null, owner: 'fixture' }]
      if (contract.path.endsWith('/snapshot')) return snapshot
      if (contract.path.endsWith('/save')) throw new Error('response lost')
      throw new Error('unexpected request')
    })
    const container = document.createElement('div')
    const root = createRoot(container)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const flush = async () => {
      await act(async () => {
        await flushMacrotask()
        await flushMacrotask()
      })
    }
    const button = (label: string) =>
      [...container.querySelectorAll('button')].find((element) => element.textContent === label)
    function choose(select: HTMLSelectElement, value: string) {
      act(() => {
        select.value = value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }
    try {
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <ModelLab workspaceId='workspace-presentation-only' />
          </QueryClientProvider>
        )
      )
      await flush()
      await flush()
      expect(container.textContent).toContain('Inherited system route')
      expect(container.textContent).toContain(
        'Configured candidates do not guarantee fallback attempts.'
      )
      expect(button('Restore selected version')).toBeUndefined()
      const [, primary, fallback1, fallback2] = [...container.querySelectorAll('select')]
      expect(fallback2.querySelector(`option[value="${ids[2]}"]`)).toHaveProperty('disabled', true)
      choose(primary, ids[1])
      choose(fallback1, ids[0])
      expect(button('Save global route')?.disabled).toBe(true)
      const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]')
      expect(checkbox).not.toBeNull()
      act(() => checkbox?.click())
      choose(fallback2, ids[2])
      expect(button('Save global route')?.disabled).toBe(false)
      act(() => button('Save global route')?.click())
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(
        request.mock.calls.filter(([contract]) => contract.path.endsWith('/save'))
      ).toHaveLength(0)
      confirm.mockReturnValue(true)
      act(() => button('Save global route')?.click())
      await flush()
      await flush()
      const writes = request.mock.calls.filter(([contract]) => contract.path.endsWith('/save'))
      expect(writes).toHaveLength(1)
      expect(writes[0][1].body).toEqual({
        capabilityDefinitionId,
        candidateProfileIds: [ids[1], ids[0], ids[2]],
        enableSelectedForProduction: true,
      })
      expect(button('Check status')).toBeDefined()
      expect(button('Save global route')?.disabled).toBe(true)
    } finally {
      act(() => root.unmount())
      client.clear()
    }
  })
})
