"use client"

import { Suspense, useEffect, useMemo } from "react"
import { useRouter } from "next/navigation"
import { UploadIcon } from "lucide-react"
import { toast } from "sonner"
import { apiV2 } from "@/lib/api"
import calculateScore from "@/lib/calc-score"
import { isVideoFile } from "@/lib/direct-upload"
import { rememberRunList } from "@/lib/moderation"
import { stashRunFiles } from "@/lib/pending-run-files"
import type { TrialName } from "@/lib/trials"
import { useApi } from "@/hooks/use-api"
import { usePageFileDrop } from "@/hooks/use-page-file-drop"
import { useTrialOrder } from "@/hooks/use-trial-order"
import { Pager } from "@/components/site/pager"
import { SubmissionsTabs } from "@/components/site/submissions-tabs"
import { SubmissionsFilterBar } from "@/components/site/submissions/submissions-filter-bar"
import { SubmissionsEmpty, SubmissionsError, useKeptApi } from "@/components/site/submissions/submissions-states"
import {
  SubmissionCardGrid,
  SubmissionCardsSkeleton,
  TrialRunCard,
  type TrialRunCardData,
} from "@/components/site/submissions/submission-cards"
import { rememberListHref, useSubmissionFilters } from "@/components/site/submissions/use-submission-filters"

const PAGE_SIZE = 50

type SubmissionsResponse = { data?: TrialRunCardData[]; meta?: { count?: number } }
type WorldRecordsResponse = { data?: Array<{ submission_uuid: string; trial_name: string; time: number }> }

function TrialSubmissionsPage() {
  const router = useRouter()
  const { filters, update, hrefWith, activeCount, clearHref } = useSubmissionFilters("trial")
  const { orderedTrialNames } = useTrialOrder()

  const params = new URLSearchParams({ page: String(filters.page), limit: String(PAGE_SIZE) })
  if (filters.player) params.set("player_uuid", filters.player)
  if (filters.state !== "all") params.set("state", filters.state)
  if (filters.failed) params.set("video_status", "failed")
  if (filters.scope) params.set("trial", filters.scope)
  if (filters.q.trim()) params.set("search", filters.q.trim())
  if (filters.sort === "oldest") params.set("order", "asc")

  const list = useKeptApi(useApi<SubmissionsResponse>(`${apiV2("/submissions")}?${params.toString()}`))
  const records = useApi<WorldRecordsResponse>(apiV2("/records/world"))

  const runs = useMemo(() => list.data?.data ?? [], [list.data])
  const total = list.data?.meta?.count ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const { wrIds, wrTimes } = useMemo(() => {
    const rows = records.data?.data ?? []
    return {
      wrIds: new Set(rows.map((row) => row.submission_uuid)),
      wrTimes: new Map(rows.map((row) => [row.trial_name, Number(row.time)])),
    }
  }, [records.data])

  // The run page's previous/next arrows step through this list.
  useEffect(() => {
    rememberListHref(`${window.location.pathname}${window.location.search}`)
    if (runs.length > 0) rememberRunList(runs.map((run) => run.uuid))
  }, [runs])

  // Videos dropped anywhere here go to the Submit page, one run each, with
  // the trial and time filled in from the file names where they can be.
  const dragging = usePageFileDrop((files) => {
    const videos = files.filter(isVideoFile)
    if (videos.length === 0) {
      toast.error("Only videos can be dropped here.")
      return
    }
    stashRunFiles(videos)
    router.push("/submit")
  })

  const scoreFor = (run: TrialRunCardData) => {
    const wr = wrTimes.get(run.trial_name)
    const time = Number(run.time)
    if (!wr || !Number.isFinite(time) || time <= 0) return null
    return calculateScore(wr, time, run.trial_name as TrialName)
  }

  return (
    <>
      <SubmissionsTabs active="trials" />
      {dragging ? (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-50 border-2 border-dashed border-primary bg-primary/5">
          <div className="absolute inset-x-0 bottom-24 flex justify-center px-4 md:bottom-10">
            <div className="flex items-center gap-2.5 rounded-md border border-line-strong bg-surface-2 px-4 py-3 shadow-lg">
              <UploadIcon className="size-4 shrink-0 text-primary" />
              <span className="text-sm">
                <span className="label-caps text-[14px]">Drop to submit</span>
                <span className="text-muted-foreground"> · opens the Submit page with these videos</span>
              </span>
            </div>
          </div>
        </div>
      ) : null}

      <section className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 pb-10 pt-6" aria-label="Trial run submissions">
        <SubmissionsFilterBar
          kind="trials"
          filters={filters}
          update={update}
          activeCount={activeCount}
          clearHref={clearHref}
          scopeOptions={orderedTrialNames.map((name) => ({ value: name, label: name }))}
          total={total}
          loading={list.loading}
        />

        {list.loading ? (
          <SubmissionCardsSkeleton />
        ) : list.error && runs.length === 0 ? (
          <SubmissionsError message={list.error} onRetry={list.refetch} />
        ) : runs.length === 0 ? (
          <SubmissionsEmpty filtered={activeCount > 0} clearHref={clearHref} what="runs" />
        ) : (
          <SubmissionCardGrid className={list.stale ? "opacity-60 transition-opacity" : undefined}>
            {runs.map((run) => (
              <TrialRunCard key={run.uuid} run={run} isWr={wrIds.has(run.uuid)} score={scoreFor(run)} />
            ))}
          </SubmissionCardGrid>
        )}

        <Pager page={filters.page} totalPages={totalPages} hrefFor={(page) => hrefWith({ page })} className="pt-3" />
      </section>
    </>
  )
}

export default function TrialSubmissionsPageWrapper() {
  return (
    <Suspense fallback={null}>
      <TrialSubmissionsPage />
    </Suspense>
  )
}
