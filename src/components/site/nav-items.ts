// Where everything lives. The top bar shows `primaryNav` plus a More menu
// holding `moreNav`; on phones the tab bar shows the primary items with
// Submit in the middle, and More opens a sheet with the rest.

export type NavItem = {
  href: string
  label: string
  description?: string
  // Other paths that count as being "in" this section.
  matches?: string[]
}

export const SUBMIT_HREF = "/submit"

export const primaryNav: NavItem[] = [
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/trials", label: "Trials" },
  { href: "/combos", label: "Combos" },
  { href: "/submissions/trials", label: "Submissions", matches: ["/submissions"] },
]

export const moreNav: NavItem[] = [
  { href: "/calculator", label: "Calculator", description: "What-if times, and players side by side", matches: ["/compare"] },
  { href: "/analytics", label: "Analytics", description: "Every trial's spread, activity and player stats" },
  { href: "/prizes", label: "Prizes", description: "Active prizes and giveaways" },
  { href: "/archive", label: "WR archive", description: "Every world record's original file" },
  { href: "/rules", label: "Rules", description: "What makes a run valid" },
  { href: "/information", label: "Scoring & FAQ", description: "How scores and tiers work" },
]

export const DISCORD_INVITE_URL = "https://discord.gg/9pnRYDU6wg"

export function isNavItemActive(item: NavItem, pathname: string) {
  if (pathname === SUBMIT_HREF || pathname.startsWith(`${SUBMIT_HREF}/`)) {
    return false
  }
  if (pathname === item.href || pathname.startsWith(`${item.href}/`)) {
    return true
  }
  return (item.matches ?? []).some((match) =>
    match === "/" ? pathname === "/" : pathname === match || pathname.startsWith(`${match}/`)
  )
}

// Where a nav item points from the current page. Submissions stays on the
// tab you're on (trial runs or combos), so clicking it there clears the
// filters without switching lists.
export function navItemHref(item: NavItem, pathname: string) {
  if (item.href === "/submissions/trials" && (pathname === "/submissions/combos" || pathname.startsWith("/submissions/combos/"))) {
    return "/submissions/combos"
  }
  return item.href
}
