import type { Metadata } from "next"
import { cache, Suspense } from "react"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { notFound } from "next/navigation"
import { trialFromSlug } from "@/lib/trial-slug"
import { listTrialNames } from "@/lib/server/repositories/trial-repository"
import { PageHeader } from "@/components/site/page-header"
import { TrialPage } from "@/components/site/trial-page"

// Trials are added on /admin/trials while the site runs, so a page (or a
// "not found") is never kept from an earlier request.
export const dynamic = "force-dynamic"

// Shared by the metadata and the page within one request.
const findTrial = cache(async (slug: string) => {
  const { env } = await getCloudflareContext({ async: true })
  return trialFromSlug(slug, await listTrialNames(env.wasans))
})

type TrialRouteProps = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: TrialRouteProps): Promise<Metadata> {
  const { slug } = await params
  const trial = await findTrial(slug)
  return trial
    ? { title: trial, description: `The ${trial} world record, its history, and every runner's best time.` }
    : { title: "Trial not found" }
}

export default async function TrialRoute({ params }: TrialRouteProps) {
  const { slug } = await params
  const trial = await findTrial(slug)

  if (!trial) {
    notFound()
  }

  return (
    <Suspense fallback={<PageHeader eyebrow="Trials" title={trial} />}>
      <TrialPage trial={trial} />
    </Suspense>
  )
}
