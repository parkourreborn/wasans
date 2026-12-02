"use client"

import { Suspense, useEffect, useMemo } from "react"
import { apiV2 } from "@/lib/api"
import { rememberRunList } from "@/lib/moderation"
import { useApi } from "@/hooks/use-api"
import { Pager } from "@/components/site/pager"
import { SubmissionsTabs } from "@/components/site/submissions-tabs"
import { SubmissionsFilterBar } from "@/components/site/submissions/submissions-filter-bar"
import { SubmissionsEmpty, SubmissionsError, useKeptApi } from "@/components/site/submissions/submissions-states"
import {
  ComboCard,
  SubmissionCardGrid,
  SubmissionCardsSkeleton,
  type ComboCardData,
} from "@/components/site/submissions/submission-cards"
import { rememberListHref, useSubmissionFilters } from "@/components/site/submissions/use-submission-filters"

const PAGE_SIZE = 50

type ComboSubmissionsResponse = { data?: ComboCardData[]; meta?: { count?: number } }
type ComboCategory = { slug: string; label: string; status: "active" | "disabled"; sort_order: number }
type ComboCategoriesResponse = { data?: ComboCategory[] }

function ComboSubmissionsPage() {
  const { filters, update, hrefWith, activeCount, clearHref } = useSubmissionFilters("category")

  const params = new URLSearchParams({ page: String(filters.page), limit: String(PAGE_SIZE) })
  if (filters.player) params.set("player_uuid", filters.player)
  if (filters.state !== "all") params.set("state", filters.state)
  if (filters.scope) params.set("category", filters.scope)
  if (filters.q.trim()) params.set("search", filters.q.trim())
  if (filters.sort === "oldest") params.set("order", "asc")

  const list = useKeptApi(useApi<ComboSubmissionsResponse>(`${apiV2("/combo-submissions")}?${params.toString()}`))
  const categories = useApi<ComboCategoriesResponse>(apiV2("/combo-categories"))

  const combos = useMemo(() => list.data?.data ?? [], [list.data])
  const total = list.data?.meta?.count ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const sortedCategories = useMemo(
    () => [...(categories.data?.data ?? [])].sort((a, b) => a.sort_order - b.sort_order),
    [categories.data]
  )
  const labelBySlug = useMemo(() => new Map(sortedCategories.map((category) => [category.slug, category.label])), [sortedCategories])

  useEffect(() => {
    rememberListHref(`${window.location.pathname}${window.location.search}`)
    if (combos.length > 0) rememberRunList(combos.map((combo) => combo.uuid))
  }, [combos])

  return (
    <>
      <SubmissionsTabs active="combos" />
      <section className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 pb-10 pt-6" aria-label="Combo submissions">
        <SubmissionsFilterBar
          kind="combos"
          filters={filters}
          update={update}
          activeCount={activeCount}
          clearHref={clearHref}
          scopeOptions={sortedCategories.map((category) => ({ value: category.slug, label: category.label }))}
          total={total}
          loading={list.loading}
        />

        {list.loading ? (
          <SubmissionCardsSkeleton />
        ) : list.error && combos.length === 0 ? (
          <SubmissionsError message={list.error} onRetry={list.refetch} />
        ) : combos.length === 0 ? (
          <SubmissionsEmpty filtered={activeCount > 0} clearHref={clearHref} what="combos" />
        ) : (
          <SubmissionCardGrid className={list.stale ? "opacity-60 transition-opacity" : undefined}>
            {combos.map((combo) => (
              <ComboCard
                key={combo.uuid}
                combo={combo}
                categoryLabel={labelBySlug.get(combo.category_slug) ?? combo.category_slug}
              />
            ))}
          </SubmissionCardGrid>
        )}

        <Pager page={filters.page} totalPages={totalPages} hrefFor={(page) => hrefWith({ page })} className="pt-3" />
      </section>
    </>
  )
}

export default function ComboSubmissionsPageWrapper() {
  return (
    <Suspense fallback={null}>
      <ComboSubmissionsPage />
    </Suspense>
  )
}
