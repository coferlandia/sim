'use client'

import Link from 'next/link'
import { isApiClientError } from '@/lib/api/client/errors'
import { useSession } from '@/lib/auth/client'
import { useFlowWorkspaceSummary, useInitializeFlowWorkspace } from '@/hooks/queries/flow'

interface FlowWorkspaceSummaryProps {
  workspaceId: string
}

export function FlowWorkspaceSummary({ workspaceId }: FlowWorkspaceSummaryProps) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  const summary = useFlowWorkspaceSummary(workspaceId, userId)
  const initialization = useInitializeFlowWorkspace(workspaceId, userId)

  if (!userId) return null

  if (summary.isPending) {
    return (
      <main className='flex min-h-full items-center justify-center p-6'>
        <p className='text-[var(--text-muted)] text-sm'>Loading Flow…</p>
      </main>
    )
  }

  if (summary.isError) {
    const conflict = isApiClientError(summary.error) && summary.error.status === 409
    return (
      <main className='mx-auto flex min-h-full w-full max-w-3xl items-center p-4 sm:p-8'>
        <section className='w-full rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 sm:p-6'>
          <h1 className='font-semibold text-[var(--text-primary)] text-lg'>Flow</h1>
          <p className='mt-2 text-[var(--text-muted)] text-sm'>
            {conflict
              ? 'This workspace requires manual Flow reconciliation.'
              : 'Flow is unavailable for this workspace.'}
          </p>
          <button
            type='button'
            className='mt-4 rounded-md border border-[var(--border)] px-3 py-2 font-medium text-[var(--text-primary)] text-sm hover:bg-[var(--surface-2)]'
            disabled={summary.isFetching}
            onClick={() => {
              initialization.reset()
              void summary.refetch()
            }}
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
        <h1 className='font-semibold text-2xl text-[var(--text-primary)]'>Flow</h1>
        <p className='mt-1 text-[var(--text-muted)] text-sm'>
          Native Flow administration for this Sim workspace.
        </p>
      </header>

      <section className='mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 sm:p-6'>
        <div className='flex flex-col gap-1'>
          <span className='font-medium text-[var(--text-muted)] text-xs uppercase tracking-wide'>
            Status
          </span>
          <span className='font-medium text-[var(--text-primary)] text-base'>
            {data.status === 'ready' ? 'Connected' : 'Not configured'}
          </span>
        </div>

        <dl className='mt-5 grid gap-4 sm:grid-cols-2'>
          <div>
            <dt className='text-[var(--text-muted)] text-xs'>Sim workspace</dt>
            <dd className='mt-1 break-all text-[var(--text-primary)] text-sm'>
              {data.workspaceId}
            </dd>
          </div>
          {data.status === 'ready' && (
            <div>
              <dt className='text-[var(--text-muted)] text-xs'>Flow tenant</dt>
              <dd className='mt-1 break-all text-[var(--text-primary)] text-sm'>
                {data.flowTenantId}
              </dd>
            </div>
          )}
        </dl>

        <div className='mt-5'>
          <Link
            href={`/workspace/${workspaceId}/flow/model-lab`}
            className='inline-flex rounded-md border border-[var(--border)] px-3 py-2 text-[var(--text-primary)] text-sm hover:bg-[var(--surface-2)]'
          >
            Model Lab (global)
          </Link>
        </div>

        {data.status === 'ready' && (
          <div className='mt-5 flex flex-wrap gap-2'>
            <Link
              href={`/workspace/${workspaceId}/flow/conversations`}
              className='inline-flex rounded-md border border-[var(--border)] px-3 py-2 text-[var(--text-primary)] text-sm transition-colors hover:bg-[var(--surface-2)]'
            >
              Conversations
            </Link>
            <Link
              href={`/workspace/${workspaceId}/flow/workbench`}
              className='inline-flex rounded-md border border-[var(--border)] px-3 py-2 text-[var(--text-primary)] text-sm transition-colors hover:bg-[var(--surface-2)]'
            >
              Workbench
            </Link>
            <Link
              href={`/workspace/${workspaceId}/flow/usage`}
              className='inline-flex rounded-md border border-[var(--border)] px-3 py-2 text-[var(--text-primary)] text-sm transition-colors hover:bg-[var(--surface-2)]'
            >
              Usage
            </Link>
          </div>
        )}

        {data.status === 'unconfigured' && (
          <div className='mt-5'>
            <p className='text-[var(--text-muted)] text-sm'>
              Initialize Flow to create a persistent tenant binding for this workspace.
            </p>
            {initialization.error ? (
              <>
                <p role='alert' className='mt-3 text-[var(--text-muted)] text-sm'>
                  {isApiClientError(initialization.error) && initialization.error.status === 409
                    ? 'This workspace requires manual Flow reconciliation.'
                    : 'Flow initialization could not be confirmed. Check the current status before retrying.'}
                </p>
                <button
                  type='button'
                  className='mt-4 rounded-md border border-[var(--border)] px-3 py-2 font-medium text-[var(--text-primary)] text-sm hover:bg-[var(--surface-2)]'
                  disabled={initialization.isPending || summary.isFetching}
                  onClick={() => {
                    initialization.reset()
                    void summary.refetch()
                  }}
                >
                  Check status
                </button>
              </>
            ) : (
              <button
                type='button'
                className='mt-4 rounded-md border border-[var(--border)] px-3 py-2 font-medium text-[var(--text-primary)] text-sm hover:bg-[var(--surface-2)]'
                disabled={initialization.isPending || summary.isFetching}
                onClick={initialization.initialize}
              >
                {initialization.isPending ? 'Initializing…' : 'Initialize Flow'}
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  )
}
