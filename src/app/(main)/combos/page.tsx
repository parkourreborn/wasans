import type { Metadata } from "next"
import { Suspense } from "react"
import { CombosPage } from "@/components/site/combos-page"

export const metadata: Metadata = {
  title: "Combos",
  description: "The best approved combo of every Parkour Reborn player, by category.",
}

export default function CombosLeaderboardPage() {
  return (
    <Suspense fallback={null}>
      <CombosPage />
    </Suspense>
  )
}
