'use client'

import { useSession } from '@/lib/auth/client'
import { useFlowWorkspaceSummary } from '@/hooks/queries/flow'

interface FlowWorkspaceSummaryProps {
  workspaceId: string
}

export function FlowWorkspaceSummary({ workspaceId }: FlowWorkspaceSummaryProps) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  const summary = useFlowWorkspaceSummary(workspaceId, userId)

  if (!userId) return null

  if (summary.isPending) {
    return (
      <main className='flex min-h-full items-center justify-center p-6'>
        <p className='text-sm text-[var(--text-muted)]'>Loading Flow…</p>
      </main>
    )
  }

  if (summary.isError) {
    return (
      <main className='mx-auto flex min-h-full w-full max-w-3xl items-center p-4 sm:p-8'>
        <section className='w-full rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 sm:p-6'>
          <h1 className='text-lg font-semibold text-[var(--text-primary)]'>Flow</h1>
          <p className='mt-2 text-sm text-[var(--text-muted)]'>
            Flow is unavailable for this workspace.
          </p>
          <button
            type='button'
            className='mt-4 rounded-md border border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-2)]'
            disabled={summary.isFetching}
            onClick={() => void summary.refetch()}
          >
            {summary.isFetching ? 'Retrying…' : 'Retry'}
          </button>
        </section>
      </main>
    )
  }

  const data = summary.data

  return (
    <main className='mx-auto w-full max-w-3xl p-4 sm:p-8'>
      <header>
        <h1 className='text-2xl font-semibold text-[var(--text-primary)]'>Flow</h1>
        <p className='mt-1 text-sm text-[var(--text-muted)]'>
          Native Flow administration for this Sim workspace.
        </p>
      </header>

      <section className='mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 sm:p-6'>
        <div className='flex flex-col gap-1'>
          <span className='text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]'>
            Status
          </span>
          <span className='text-base font-medium text-[var(--text-primary)]'>
            {data.status === 'ready' ? 'Connected' : 'Not configured'}
          </span>
        </div>

        <dl className='mt-5 grid gap-4 sm:grid-cols-2'>
          <div>
            <dt className='text-xs text-[var(--text-muted)]'>Sim workspace</dt>
            <dd className='mt-1 break-all text-sm text-[var(--text-primary)]'>{data.workspaceId}</dd>
          </div>
          {data.status === 'ready' && (
            <div>
              <dt className='text-xs text-[var(--text-muted)]'>Flow tenant</dt>
              <dd className='mt-1 break-all text-sm text-[var(--text-primary)]'>
                {data.flowTenantId}
              </dd>
            </div>
          )}
        </dl>

        {data.status === 'unconfigured' && (
          <p className='mt-5 text-sm text-[var(--text-muted)]'>
            This workspace does not have a Flow tenant binding yet. Initialization is handled
            separately from this read-only page.
          </p>
        )}
      </section>
    </main>
  )
}
