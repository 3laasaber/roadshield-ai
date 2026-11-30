import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/LegalPage';
import { getLocale } from '@/lib/i18n/server';
import { legal } from '@/lib/legal';

export async function generateMetadata(): Promise<Metadata> {
  const l = legal[await getLocale()];
  return { title: l.deletionTitle, description: l.deletionLead };
}

export default async function AccountDeletion() {
  const l = legal[await getLocale()];
  return <LegalPage title={l.deletionTitle} lead={l.deletionLead} sections={l.deletion} updated={l.updated} contactCta={l.contactCta} />;
}
