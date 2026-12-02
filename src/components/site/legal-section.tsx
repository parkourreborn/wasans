// One titled section of a legal page: a hairline, a condensed heading and
// the text, in a column narrow enough to read comfortably.
export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-line pt-6 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-10">
      <h2 className="font-display text-[22px] font-bold uppercase leading-tight tracking-[0.01em] text-balance">{title}</h2>
      <div className="max-w-[68ch] text-[15px] leading-7 text-muted-foreground [&_a]:text-foreground [&_a]:underline [&_a]:decoration-primary [&_a]:underline-offset-4 [&_li]:marker:text-subtle-foreground [&_strong]:text-foreground">
        {children}
      </div>
    </section>
  )
}
