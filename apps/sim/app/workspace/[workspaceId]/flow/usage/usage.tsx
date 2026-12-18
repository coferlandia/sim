'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQueryStates } from 'nuqs'
import { useSession } from '@/lib/auth/client'
import {
  flowUsageParsers,
  flowUsageUrlKeys,
} from '@/app/workspace/[workspaceId]/flow/usage/search-params'
import { useFlowUsageSummary } from '@/hooks/queries/flow'

const panel = 'rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-4 sm:p-6'
const inputClass =
  'min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-sm text-[var(--text-primary)]'
const buttonClass =
  'rounded-md border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-2)]'

function utcText(date: Date) {
  return date.toISOString().replace(/\.(\d{3})Z$/, '.$1000Z')
}

function toLocalInput(value: string) {
  if (!value) return ''
  const date = new Date(value)
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fromLocalInput(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : utcText(date)
}

function dateWindow(now: string, range: '7d' | '30d') {
  const end = new Date(now)
  const start = new Date(end.getTime() - (range === '7d' ? 7 : 30) * 86_400_000)
  return { fromAt: utcText(start), toAt: utcText(end) }
}

function UsageFilters({
  filters,
  onApply,
}: {
  filters: ReturnType<typeof useQueryStates<typeof flowUsageParsers>>[0]
  onApply: (next: typeof filters) => void
}) {
  const [draft, setDraft] = useState({
    ...filters,
    fromAt: toLocalInput(filters.fromAt),
    toAt: toLocalInput(filters.toAt),
  })

  return (
    <form
      className={`${panel} grid gap-4 sm:grid-cols-2 lg:grid-cols-3`}
      onSubmit={(event) => {
        event.preventDefault()
        onApply({
          ...draft,
          fromAt: fromLocalInput(draft.fromAt),
          toAt: fromLocalInput(draft.toAt),
          provider: draft.provider.trim(),
          model: draft.model.trim(),
          workflowId: draft.workflowId.trim(),
        })
      }}
    >
      <label className='flex flex-col gap-1 text-[var(--text-muted)] text-xs'>
        Time range
        <select
          className={inputClass}
          value={draft.range}
          onChange={(event) =>
            setDraft({ ...draft, range: event.target.value as typeof draft.range })
          }
        >
          <option value='7d'>Last 7 days</option>
          <option value='30d'>Last 30 days</option>
          <option value='custom'>Custom</option>
        </select>
      </label>
      {draft.range === 'custom' && (
        <>
          <label className='flex flex-col gap-1 text-[var(--text-muted)] text-xs'>
            From (local time)
            <input
              className={inputClass}
              type='datetime-local'
              value={draft.fromAt}
              onChange={(event) => setDraft({ ...draft, fromAt: event.target.value })}
            />
          </label>
          <label className='flex flex-col gap-1 text-[var(--text-muted)] text-xs'>
            To (local time)
            <input
              className={inputClass}
              type='datetime-local'
              value={draft.toAt}
              onChange={(event) => setDraft({ ...draft, toAt: event.target.value })}
            />
          </label>
        </>
      )}
      <label className='flex flex-col gap-1 text-[var(--text-muted)] text-xs'>
        Provider
        <input
          className={inputClass}
          maxLength={80}
          value={draft.provider}
          onChange={(event) => setDraft({ ...draft, provider: event.target.value })}
        />
      </label>
      <label className='flex flex-col gap-1 text-[var(--text-muted)] text-xs'>
        Model
        <input
          className={inputClass}
          maxLength={240}
          value={draft.model}
          onChange={(event) => setDraft({ ...draft, model: event.target.value })}
        />
      </label>
      <label className='flex flex-col gap-1 text-[var(--text-muted)] text-xs'>
        Workflow scope (optional)
        <input
          className={inputClass}
          maxLength={160}
          value={draft.workflowId}
          onChange={(event) => setDraft({ ...draft, workflowId: event.target.value })}
        />
      </label>
      <div className='sm:col-span-2 lg:col-span-3'>
        <button className={buttonClass} type='submit'>
          Apply filters
        </button>
        <p className='mt-2 text-[var(--text-muted)] text-caption'>
          Times are sent in UTC. A workflow filter includes only persisted, verified workflow
          attribution while retaining the tenant coverage denominator.
        </p>
      </div>
    </form>
  )
}

function Metric({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className='min-w-0 rounded-lg border border-[var(--border)] p-3'>
      <dt className='text-[var(--text-muted)] text-caption'>{label}</dt>
      <dd className='mt-1 break-all font-mono text-[var(--text-primary)] text-sm'>
        {value ?? 'Unknown'}
      </dd>
    </div>
  )
}

export function FlowUsage({
  workspaceId,
  initialNow,
}: {
  workspaceId: string
  initialNow: string
}) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  const [filters, setFilters] = useQueryStates(flowUsageParsers, flowUsageUrlKeys)
  const window =
    filters.range === 'custom'
      ? { fromAt: filters.fromAt, toAt: filters.toAt }
      : dateWindow(initialNow, filters.range)
  const duration = Date.parse(window.toAt) - Date.parse(window.fromAt)
  const canRead =
    Boolean(window.fromAt && window.toAt) && duration > 0 && duration <= 31 * 24 * 60 * 60 * 1000
  const query = useFlowUsageSummary(
    workspaceId,
    userId,
    {
      ...window,
      ...(filters.provider ? { provider: filters.provider } : {}),
      ...(filters.model ? { model: filters.model } : {}),
      ...(filters.workflowId ? { workflowId: filters.workflowId } : {}),
    },
    canRead
  )
  const data = canRead ? query.data : undefined
  if (!userId) return null

  return (
    <main className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 sm:p-8'>
      <header>
        <Link className='text-[var(--text-muted)] text-sm' href={`/workspace/${workspaceId}/flow`}>
          Back to Flow
        </Link>
        <h1 className='mt-2 font-semibold text-2xl text-[var(--text-primary)]'>Flow Usage</h1>
        <p className='mt-1 text-[var(--text-muted)] text-sm'>
          Persisted execution and attempt cost evidence for this workspace’s Flow tenant.
        </p>
      </header>

      <UsageFilters
        key={JSON.stringify(filters)}
        filters={filters}
        onApply={(next) => void setFilters(next)}
      />

      {!canRead ? (
        <section className={panel} role='status'>
          Choose a valid custom range of no more than 31 days.
        </section>
      ) : query.isPending || query.isFetching ? (
        <section className={panel} role='status'>
          Loading usage evidence…
        </section>
      ) : query.isError ? (
        <section className={panel} role='alert'>
          <p>Usage evidence is unavailable for this workspace.</p>
          <button className={`${buttonClass} mt-3`} onClick={() => void query.refetch()}>
            Retry
          </button>
        </section>
      ) : !data ? (
        <section className={panel} role='status'>
          Usage evidence is unavailable.
        </section>
      ) : data.status === 'unconfigured' || !data.summary ? (
        <section className={panel} role='status'>
          Flow is not configured for this workspace. No usage totals are available.
        </section>
      ) : (
        <>
          <section className={panel} aria-label='Usage totals'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h2 className='font-medium text-[var(--text-primary)] text-lg'>
                {data.scope === 'workflow' ? 'Verified workflow scope' : 'Tenant baseline'}
              </h2>
              <span className='text-[var(--text-muted)] text-caption'>
                Amounts are persisted cost evidence; unknown values remain unknown.
              </span>
            </div>
            <dl className='mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4'>
              <Metric label='Attempts' value={data.summary.total.attemptCount} />
              <Metric label='Executions' value={data.summary.total.executionCount} />
              <Metric label='Completed attempts' value={data.summary.total.completedCount} />
              <Metric label='Ongoing attempts' value={data.summary.total.ongoingCount} />
              <Metric label='Reported cost sum (USD)' value={data.summary.total.reportedCostSum} />
              <Metric
                label='Estimated cost sum (USD)'
                value={data.summary.total.estimatedCostSum}
              />
              <Metric
                label='Known effective cost sum (USD)'
                value={data.summary.total.knownEffectiveCostSum}
              />
              <Metric
                label='Attempts with known effective cost'
                value={data.summary.total.knownCostCount}
              />
              <Metric
                label='Attempts with unknown effective cost'
                value={data.summary.total.unknownCostCount}
              />
              <Metric
                label='Unknown estimates'
                value={data.summary.total.unknownEstimatedCostCount}
              />
              <Metric
                label='Catalog estimate (USD)'
                value={data.summary.total.estimatedCatalogSum}
              />
              <Metric
                label='Paid equivalent estimate (USD)'
                value={data.summary.total.estimatedPaidEquivalentSum}
              />
              <Metric
                label='Unclassified estimate (USD)'
                value={data.summary.total.estimatedUnclassifiedSum}
              />
              <Metric
                label='Matching / other / unassigned attempts'
                value={`${data.summary.total.matchingAttemptCount} / ${data.summary.total.otherKnownAttemptCount} / ${data.summary.total.unassignedAttemptCount}`}
              />
              <Metric
                label='Matching / other / unassigned executions'
                value={`${data.summary.total.matchingExecutionCount} / ${data.summary.total.otherKnownExecutionCount} / ${data.summary.total.unassignedExecutionCount}`}
              />
            </dl>
          </section>
          <section className={panel} aria-label='Usage groups'>
            <h2 className='font-medium text-[var(--text-primary)] text-lg'>Provider and model</h2>
            {data.summary.groups.length === 0 ? (
              <p className='mt-3 text-[var(--text-muted)] text-sm'>
                No usage rows match these filters.
              </p>
            ) : (
              <ul className='mt-3 grid gap-3 lg:grid-cols-2'>
                {data.summary.groups.map((group) => (
                  <li
                    key={`${group.provider}\u0000${group.model}`}
                    className='rounded-lg border border-[var(--border)] p-4'
                  >
                    <h3 className='break-all font-medium text-[var(--text-primary)] text-sm'>
                      {group.provider} · {group.model}
                    </h3>
                    <dl className='mt-3 grid gap-2 sm:grid-cols-2'>
                      <Metric label='Attempts' value={group.attemptCount} />
                      <Metric label='Executions' value={group.executionCount} />
                      <Metric label='Reported cost sum (USD)' value={group.reportedCostSum} />
                      <Metric label='Estimated cost sum (USD)' value={group.estimatedCostSum} />
                      <Metric
                        label='Known effective cost sum (USD)'
                        value={group.knownEffectiveCostSum}
                      />
                      <Metric
                        label='Attempts with known effective cost'
                        value={group.knownCostCount}
                      />
                      <Metric
                        label='Attempts with unknown effective cost'
                        value={group.unknownCostCount}
                      />
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  )
}
