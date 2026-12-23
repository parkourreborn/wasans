"use client"

import { useMemo } from "react"
import { apiV2 } from "@/lib/api"
import { thresholdMap, type TrialName } from "@/lib/trials"
import { useApi } from "@/hooks/use-api"

type TrialOrderRow = {
  name: string
  sort_order: number
  status?: "active" | "removed"
  platinum_time?: number | null
  bronze_time?: number | null
}
type TrialOrderResponse = { data?: TrialOrderRow[] }

// Every trial, in the order set on /admin/trials, with the platinum and
// bronze times scores are built on. Empty until the request comes back.
export function useTrialOrder() {
  const { data, loading, error, refetch } = useApi<TrialOrderResponse>(apiV2("/trials"))

  const orderedTrialNames = useMemo<TrialName[]>(() => {
    return [...(data?.data ?? [])]
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map((row) => row.name)
  }, [data])

  const thresholds = useMemo(() => thresholdMap(data?.data ?? []), [data])

  // Trials an admin has removed stay visible (their records still count for
  // a grace period) but are labelled as retired.
  const removedTrials = useMemo(() => {
    return new Set((data?.data ?? []).filter((row) => row.status === "removed").map((row) => row.name))
  }, [data])

  const orderIndex = useMemo(() => {
    const map = new Map<string, number>()
    orderedTrialNames.forEach((name, index) => map.set(name.toUpperCase(), index))
    return map
  }, [orderedTrialNames])

  const compareByTrialOrder = useMemo(() => {
    return (aTrialName: string, bTrialName: string) => {
      const aOrder = orderIndex.get(String(aTrialName).toUpperCase())
      const bOrder = orderIndex.get(String(bTrialName).toUpperCase())
      if (aOrder == null && bOrder == null) return aTrialName.localeCompare(bTrialName)
      if (aOrder == null) return 1
      if (bOrder == null) return -1
      return aOrder - bOrder
    }
  }, [orderIndex])

  return { orderedTrialNames, thresholds, removedTrials, compareByTrialOrder, loading, error, refetch }
}
