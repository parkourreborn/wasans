import Link from "next/link"
import { PlayIcon } from "lucide-react"
import { formatCount, formatDate, formatScore, formatTime } from "@/lib/format"
import { getYoutubeEmbedId } from "@/lib/youtube"
import { cn } from "@/lib/utils"
import { PlayerAvatar } from "@/components/custom/player-avatar"
import { ScoreVideoPreview, type VideoStatus } from "@/components/custom/score-video-preview"
import { normalizeRunState, StatusBadge, WrBadge } from "@/components/site/status-badge"
import { Skeleton } from "@/components/ui/skeleton"

export type CardPlayer = {
  player_uuid: string
  player_name: string
  player_score?: number | null
  discord_id?: string | null
  discord_avatar?: string | null
  discord_discriminator?: string | null
  has_roblox_avatar?: number | null
}

type CardBase = CardPlayer & {
  uuid: string
  date: number
  state: string
  moderator_note?: string | null
  moderator_username?: string | null
}

export type TrialRunCardData = CardBase & {
  trial_name: string
  time: number
  video_status?: VideoStatus
}

export type ComboCardData = CardBase & {
  category_slug: string
  combo_count: number
  youtube_url: string
}

// Both kinds of submission share one card: the video on the left, then what
// was submitted, by whom and its status. The whole card is a link to the
// submission; the player's name is its own link on top of that.
function CardShell({
  href,
  label,
  media,
  eyebrow,
  headline,
  detail,
  badges,
  player,
  date,
  note,
  moderator,
}: {
  href: string
  label: string
  media: React.ReactNode
  eyebrow: string
  headline: React.ReactNode
  detail?: React.ReactNode
  badges: React.ReactNode
  player: CardPlayer
  date: number
  note?: string | null
  moderator?: string | null
}) {
  const trimmedNote = note?.trim()

  return (
    <li className="group relative flex flex-col overflow-hidden rounded-lg border border-line bg-surface transition-colors hover:border-line-strong hover:bg-surface-2">
      <div className="flex min-w-0 gap-3 p-3 sm:gap-4">
        <div className="w-[42%] max-w-72 shrink-0 self-start">{media}</div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <span className="label-caps truncate pt-0.5 text-[14px] text-subtle-foreground">{eyebrow}</span>
            <span className="flex shrink-0 items-center gap-1.5">{badges}</span>
          </div>
          <Link
            href={href}
            aria-label={label}
            className="num w-fit text-2xl font-semibold leading-tight after:absolute after:inset-0 focus-visible:outline-none group-has-[a:focus-visible]:outline-none sm:text-[28px]"
          >
            {headline}
          </Link>
          {detail ? <span className="text-sm text-muted-foreground">{detail}</span> : null}
          <span className="mt-auto flex min-w-0 items-center gap-2 pt-1.5">
            <PlayerAvatar
              size="sm"
              className="size-6 shrink-0 rounded-md"
              playerName={player.player_name}
              playerUuid={player.player_uuid}
              hasRobloxAvatar={player.has_roblox_avatar}
              discordId={player.discord_id}
              discordAvatar={player.discord_avatar}
              discordDiscriminator={player.discord_discriminator}
            />
            <Link
              href={`/players/${encodeURIComponent(player.player_uuid)}`}
              className="relative z-10 min-w-0 truncate text-[15px] font-medium hover:underline hover:underline-offset-4"
            >
              {player.player_name}
            </Link>
          </span>
          <span className="text-[13px] text-subtle-foreground">{formatDate(date)}</span>
        </div>
      </div>
      {trimmedNote || moderator ? (
        <div className="mt-auto flex items-baseline gap-3 border-t border-line px-3 py-2 text-[13px] text-subtle-foreground">
          {trimmedNote ? (
            <span className="min-w-0 flex-1 truncate" title={trimmedNote}>
              <span className="text-muted-foreground">Note:</span> {trimmedNote}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate">Reviewed{moderator ? ` by ${moderator}` : ""}</span>
          )}
          {trimmedNote && moderator ? <span className="max-w-[40%] shrink-0 truncate">by {moderator}</span> : null}
        </div>
      ) : null}
    </li>
  )
}

export function TrialRunCard({ run, isWr, score }: { run: TrialRunCardData; isWr: boolean; score: number | null }) {
  const state = normalizeRunState(run.state)
  return (
    <CardShell
      href={`/submissions/${encodeURIComponent(run.uuid)}`}
      label={`${run.trial_name} ${formatTime(run.time)} by ${run.player_name}`}
      media={<ScoreVideoPreview submissionUuid={run.uuid} videoStatus={run.video_status} />}
      eyebrow={run.trial_name}
      headline={formatTime(run.time)}
      detail={
        state !== "denied" && score != null ? (
          <>
            Score <span className="num text-foreground">{formatScore(score)}</span>
          </>
        ) : null
      }
      badges={
        <>
          {isWr ? <WrBadge /> : null}
          <StatusBadge state={state} />
        </>
      }
      player={run}
      date={run.date}
      note={run.moderator_note}
      moderator={run.moderator_username}
    />
  )
}

function YoutubeThumbnail({ url }: { url: string }) {
  const id = getYoutubeEmbedId(url)
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-muted">
      {id ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`https://i.ytimg.com/vi/${encodeURIComponent(id)}/mqdefault.jpg`}
          alt=""
          loading="lazy"
          className="size-full object-cover"
        />
      ) : null}
      <span className="absolute inset-0 flex items-center justify-center" aria-hidden>
        <span className="flex size-9 items-center justify-center rounded-full bg-background/75 text-foreground">
          <PlayIcon className="ml-0.5 size-4 fill-current" />
        </span>
      </span>
    </div>
  )
}

export function ComboCard({ combo, categoryLabel }: { combo: ComboCardData; categoryLabel: string }) {
  return (
    <CardShell
      href={`/submissions/${encodeURIComponent(combo.uuid)}`}
      label={`${categoryLabel} combo of ${formatCount(combo.combo_count)} by ${combo.player_name}`}
      media={<YoutubeThumbnail url={combo.youtube_url} />}
      eyebrow={categoryLabel}
      headline={formatCount(combo.combo_count)}
      detail="combo"
      badges={<StatusBadge state={normalizeRunState(combo.state)} />}
      player={combo}
      date={combo.date}
      note={combo.moderator_note}
      moderator={combo.moderator_username}
    />
  )
}

export function SubmissionCardsSkeleton({ count = 6 }: { count?: number }) {
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2" aria-label="Loading submissions">
      {Array.from({ length: count }).map((_, index) => (
        <li key={index} className="flex gap-4 rounded-lg border border-line bg-surface p-3">
          <Skeleton className="aspect-video w-[42%] max-w-72 shrink-0 rounded-lg bg-surface-3" />
          <div className="flex flex-1 flex-col gap-2.5 pt-0.5">
            <Skeleton className="h-4 w-20 rounded-sm bg-surface-3" />
            <Skeleton className="h-7 w-28 rounded-sm bg-surface-3" />
            <Skeleton className="h-4 w-24 rounded-sm bg-surface-3" />
            <Skeleton className="mt-auto h-5 w-32 rounded-sm bg-surface-3" />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function SubmissionCardGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <ul className={cn("grid grid-cols-1 gap-3 md:grid-cols-2", className)}>{children}</ul>
}
