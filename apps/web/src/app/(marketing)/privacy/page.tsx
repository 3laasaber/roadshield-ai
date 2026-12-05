import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/LegalPage';
import { getLocale } from '@/lib/i18n/server';
import { legal } from '@/lib/legal';

export async function generateMetadata(): Promise<Metadata> {
  const l = legal[await getLocale()];
  return { title: l.privacyTitle, description: l.privacyLead };
}

export default async function Privacy() {
  const l = legal[await getLocale()];
  return <LegalPage title={l.privacyTitle} lead={l.privacyLead} sections={l.sections} updated={l.updated} contactCta={l.contactCta} />;
}
