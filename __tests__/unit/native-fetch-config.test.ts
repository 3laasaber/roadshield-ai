/**
 * Regression guard for the iPhone/Android "AI analysis unavailable" failure.
 *
 * Expo SDK 58 installs `expo/fetch` as the global fetch on native. It rejects React Native
 * `{ uri, name, type }` FormData file parts (src/lib/ai.ts analyzeImage/analyzeVision), so every
 * photo analysis fails unless EXPO_PUBLIC_USE_RN_FETCH=true is set at build time.
 * Every native build path must therefore set it. See docs/play-store/SUBMISSION.md.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('EXPO_PUBLIC_USE_RN_FETCH build config', () => {
  it('is set in the eas.json base profile and not overridden by derived profiles', () => {
    const eas = JSON.parse(read('eas.json'));
    expect(eas.build.base.env.EXPO_PUBLIC_USE_RN_FETCH).toBe('true');
    for (const profile of ['development', 'preview', 'production']) {
      expect(eas.build[profile].extends).toBe('base');
      expect(eas.build[profile].env?.EXPO_PUBLIC_USE_RN_FETCH ?? 'true').toBe('true');
    }
  });

  it('is set in the iOS GitHub workflow (unsigned IPA used for physical iPhone demos)', () => {
    expect(read('.github/workflows/ios-build.yml')).toMatch(/^\s*EXPO_PUBLIC_USE_RN_FETCH:\s*"?true"?\s*$/m);
  });
});
