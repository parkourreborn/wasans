"use client"

import { useState } from "react"
import Link from "next/link"
import type { ApiState } from "@/hooks/use-api"
import { Button } from "@/components/ui/button"

// Keeps the last list on screen (dimmed) while the next filter's results
// load, rather than flashing back to skeletons on every change.
export function useKeptApi<T>(state: ApiState<T>) {
  const [kept, setKept] = useState<T | undefined>(state.data)
  if (state.data !== undefined && state.data !== kept) {
    setKept(state.data)
  }
  const data = state.data ?? kept
  return {
    data,
    loading: data === undefined && !state.error,
    stale: state.data === undefined && kept !== undefined && !state.error,
    error: state.data === undefined ? state.error : null,
    refetch: state.refetch,
  }
}

export function SubmissionsEmpty({ filtered, clearHref, what }: { filtered: boolean; clearHref: string; what: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong px-4 py-14 text-center">
      <p className="text-[15px] text-muted-foreground">
        {filtered ? `No ${what} match these filters.` : `No ${what} have been submitted yet.`}
      </p>
      {filtered ? (
        <Button variant="outline" asChild>
          <Link href={clearHref} scroll={false}>
            Clear filters
          </Link>
        </Button>
      ) : null}
    </div>
  )
}

export function SubmissionsError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-line px-4 py-14 text-center">
      <p className="text-[15px] text-muted-foreground">Couldn&apos;t load submissions. {message}</p>
      <Button variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}
