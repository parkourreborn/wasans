"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { PlusIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAuthSession } from "@/components/custom/use-auth-session"
import { useLoginDialog } from "@/components/site/login-dialog"
import { PageHeader } from "@/components/site/page-header"
import { Button } from "@/components/ui/button"

// The Submissions page title with its Trial runs | Combos switch. The
// filters both lists share (player, status, sort) carry across the switch.
export function SubmissionsTabs({ active }: { active: "trials" | "combos" }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user } = useAuthSession()
  const { openLogin } = useLoginDialog()

  const carried = new URLSearchParams()
  for (const key of ["player_uuid", "state", "sort"]) {
    const value = searchParams.get(key)
    if (value) carried.set(key, value)
  }
  const query = carried.toString() ? `?${carried.toString()}` : ""
  const tabs = [
    { key: "trials", label: "Trial runs", href: `/submissions/trials${query}` },
    { key: "combos", label: "Combos", href: `/submissions/combos${query}` },
  ] as const

  const submitHref = active === "combos" ? "/submit?type=combo" : "/submit"

  return (
    <PageHeader
      wide
      title="Submissions"
      description="Every run and combo sent in. Open one to watch it and see the moderator's verdict."
      actions={
        <Button
          size="lg"
          className="label-caps text-[15px]"
          onClick={() => {
            if (user) router.push(submitHref)
            else openLogin(active === "combos" ? "Sign in to submit a combo." : "Sign in to submit a run.")
          }}
        >
          <PlusIcon />
          {active === "combos" ? "Submit a combo" : "Submit a run"}
        </Button>
      }
    >
      <nav aria-label="Submission type" className="flex gap-1">
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={tab.key === active ? "page" : undefined}
            className={cn(
              "label-caps flex h-10 items-center rounded-lg border px-4 text-[15px] transition-colors",
              tab.key === active
                ? "border-foreground bg-foreground text-background"
                : "border-line-strong text-muted-foreground hover:border-[#5a5a5a] hover:text-foreground"
            )}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
    </PageHeader>
  )
}
