import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Pill } from '@/components/ui/Badges';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ToggleRow } from '@/components/ui/Controls';
import { EmptyState, Notice, toast } from '@/components/ui/Feedback';
import { Screen, Section } from '@/components/ui/Screen';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { persistDraftImage, prepareImage } from '@/lib/images';
import { getCurrentPosition, requestLocationPermission } from '@/lib/location';
import { enqueue } from '@/lib/offline/fieldOutbox';
import { supabase } from '@/lib/supabase';
import { isVisionPilotEnabled } from '@/lib/visionPilot';
import { useFieldOrg } from '@/stores/field';
import { useTheme } from '@/theme/ThemeProvider';

type Row = { id: string; status: 'ok' | 'manual_fallback'; reason: string | null; created_at: string;
  output: { damage_type: string; severity: string; description: string } | null };

/** Field screen for the Anthropic vision pilot: capture, consent, queue (works offline). */
export default function VisionPilot() {
  const { t } = useTranslation();
  const { p } = useTheme();
  const org = useFieldOrg((s) => s.org);
  const [photo, setPhoto] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const recent = useQuery({
    queryKey: ['vision-recent', org?.org_id],
    enabled: !!org && isVisionPilotEnabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('vision_analyses').select('id, status, reason, created_at, output')
        .eq('org_id', org!.org_id).order('created_at', { ascending: false }).limit(10);
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  const pick = async (camera: boolean) => {
    if (camera) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return;
    }
    const res = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9, exif: false })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, exif: false });
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    // Re-encode (strips EXIF/GPS) and keep a durable copy so the queued item survives restarts.
    const prepared = await prepareImage(a.uri, a.width, a.height);
    const kept = await persistDraftImage(`vision-${Date.now()}`, prepared, 'photo.jpg');
    setPhoto(kept.uri);
  };

  const queue = async () => {
    if (!org || !photo) return;
    setBusy(true);
    try {
      let latitude: number | null = null, longitude: number | null = null;
      if (consent && (await requestLocationPermission())) {
        const pos = await getCurrentPosition({ precise: true, maxAgeMs: 15_000 }).catch(() => null);
        latitude = pos?.latitude ?? null; longitude = pos?.longitude ?? null;
      }
      await enqueue('vision', t('field.visionTitle'), { org_id: org.org_id, photo, location_consent: consent && latitude !== null, latitude, longitude });
      haptic.success();
      toast.success(t('field.visionQueued'));
      router.back();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!isVisionPilotEnabled) return <Screen back title={t('field.visionTitle')}><EmptyState title={t('field.visionNone')} /></Screen>;

  return (
    <Screen back title={t('field.visionTitle')}
      footer={<Button label={t('field.visionQueue')} icon="cloud-upload" onPress={queue} loading={busy} disabled={!photo || !org} testID="vision-queue" />}>
      <Notice tone="warning" text={t('field.visionNotice')} />
      <Section title={t('field.visionTitle')}>
        {photo ? <Image source={{ uri: photo }} style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: 16 }} contentFit="cover" /> : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Button variant="secondary" icon="camera" label={t('field.visionTake')} onPress={() => void pick(true)} /></View>
          <View style={{ flex: 1 }}><Button variant="secondary" icon="images" label={t('field.visionLibrary')} onPress={() => void pick(false)} /></View>
        </View>
        <ToggleRow icon="location-outline" title={t('field.visionConsent')} subtitle={t('field.visionConsentHint')} value={consent} onChange={setConsent} />
        <Text variant="caption" tone="muted">{t('field.visionPrivacy')}</Text>
      </Section>
      <Section title={t('field.visionRecent')}>
        {(recent.data ?? []).length === 0 ? <Text variant="caption" tone="muted">{t('field.visionNone')}</Text> : (recent.data ?? []).map((r) => (
          <Card key={r.id}>
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Pill label={r.status === 'ok' ? t('field.visionSuggestion') : t('field.visionManual')} color={r.status === 'ok' ? p.cyan : p.warning} />
                <Text variant="caption" tone="muted">{formatDate(r.created_at)}</Text>
              </View>
              {r.output ? <Text weight="semibold">{r.output.damage_type} · {r.output.severity}</Text> : <Text variant="caption" tone="muted">{r.reason}</Text>}
              {r.output ? <Text variant="caption" tone="muted">{r.output.description}</Text> : null}
            </View>
          </Card>
        ))}
      </Section>
    </Screen>
  );
}
