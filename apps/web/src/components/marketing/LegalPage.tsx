import Link from 'next/link';
import { LEGAL_UPDATED } from '@/lib/legal';

type Section = { h: string; p?: string[]; li?: string[] };

export function LegalPage({ title, lead, sections, updated, contactCta }: { title: string; lead: string; sections: Section[]; updated: string; contactCta: string }) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:py-24">
      <h1 className="t-display">{title}</h1>
      <p className="mt-4 text-lg leading-relaxed text-ink-2">{lead}</p>
      <p className="mt-2 text-xs text-ink-3">{updated}: {LEGAL_UPDATED}</p>
      {sections.map((s) => (
        <section key={s.h} className="mt-10">
          <h2 className="text-xl font-semibold">{s.h}</h2>
          {s.p?.map((t) => <p key={t} className="mt-3 leading-relaxed text-ink-2">{t}</p>)}
          {s.li ? <ul className="mt-3 list-disc space-y-2 ps-5 leading-relaxed text-ink-2">{s.li.map((t) => <li key={t}>{t}</li>)}</ul> : null}
        </section>
      ))}
      <p className="mt-12"><Link href="/contact" className="text-accent-text hover:underline">{contactCta}</Link></p>
    </article>
  );
}
