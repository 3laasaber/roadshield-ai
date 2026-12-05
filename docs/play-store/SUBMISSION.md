# RoadShield AI — Google Play submission

## Current: 1.0.0 (versionCode 2), Production resubmission after the 5 Dec 2026 rejection
| Item | Value |
|---|---|
| File | `~/Desktop/RoadShield-GooglePlay/RoadShield-AI-1.0.0-vc2.aab` (84,634,785 bytes) |
| SHA-256 | `a5312dfbb51160c74a53aa441c9a01bf24ef78049f31cb694146c27664ccd0bc` |
| Built from | `release/camera-from-source` @ `389bb82` (merged to `main` as `8eeea57`, PR #25) |
| Signer | same upload key as vc1 (SHA-256 `25:EB:0E:…:36:A0`) |
| Permissions | COARSE/FINE location, CAMERA, INTERNET, NETWORK/WIFI state, POST_NOTIFICATIONS, VIBRATE, WAKE_LOCK, RECEIVE_BOOT_COMPLETED, FOREGROUND_SERVICE (no type), legacy storage (maxSdk 32), launcher-badge permissions. **No** background location, location FGS, AD_ID, biometric, RECORD_AUDIO. No ML Kit barcode/tflite. |

Rejection fixes (vc1, 5 Dec 2026): (a) Misleading Claims / missing source for government information: the listing,
app (onboarding, sign-up, Privacy) and website now state the app is independent and list data sources;
(b) Data safety: precise + approximate location declared (collected and shared, see DATA_SAFETY.md).

Verified on an Android emulator (API 36) with this exact AAB, 5 Dec 2026: reviewer sign-in; foreground-only
location prompt (no "all the time" option); photo → live AI analysis (pothole 61%, model
`roadshield-rdd-yolov8s`); draft saved offline; Privacy screen independence text and policy link opening the live
site; no entries in the crash buffer. Not submitted: no report was sent to production from the test.

Bug found during this test and fixed: local Gradle release builds do not read `eas.json`, so the first vc2 build
had no Supabase URL and every sign-in showed "No connection". `src/lib/env.ts` now defaults to the public
production values (389bb82).

Play Console: production release "2 (1.0.0)" is saved as a draft with EN-GB/AR release notes and vc1 not included.
**Owner action:** upload the vc2 AAB to that draft (browser automation cannot upload an 84 MB file), then
Next → resolve any warnings → Send changes for review.

---

# Previous: Internal Testing submission (versionCode 1)

Prepared 1 Dec 2026. Everything below was checked on this machine unless marked otherwise.

## The bundle
| Item | Value |
|---|---|
| File | `~/Desktop/RoadShield-GooglePlay/RoadShield-AI-1.0.0-vc1.aab` (94.7 MB) |
| SHA-256 | see `RoadShield-AI-1.0.0-vc1.aab.sha256` next to it |
| Package | `com.roadshieldai.app` (permanent after the first upload) |
| Version | versionName `1.0.0`, versionCode `1` |
| SDK | minSdk 24, targetSdk 36, compileSdk 37 |
| ABIs | arm64-v8a, armeabi-v7a, x86, x86_64 |
| Signed with | upload key `roadshield-upload`, SHA-256 `25:EB:0E:65:CF:0E:6D:80:82:9B:CF:65:9E:1B:8B:F5:39:F8:82:B0:13:72:A6:22:EA:31:D4:EA:9B:9D:36:A0` (see SIGNING.md) |
| Built from | branch `claude/roadshield-ai-production-u7mtac` + the commit that adds this file; JDK 17, Node 22, Gradle via `./gradlew bundleRelease` |

### Verification performed
- `bundletool validate`: OK. `jarsigner -verify`: "jar verified" (`-strict` additionally reports
  "signed in JarFile but not in JarInputStream" for every entry, a known artefact of AGP bundle signing; Play accepts it).
- Signer certificate fingerprint matches the upload certificate.
- Manifest: no `ACCESS_BACKGROUND_LOCATION`, no `FOREGROUND_SERVICE_LOCATION`, no foreground-service types, no `AD_ID`,
  not debuggable, `RECORD_AUDIO` / `SYSTEM_ALERT_WINDOW` removed; storage permissions limited to `maxSdkVersion=32`.
- JS bundle contains the production Supabase URL and the support email.
- Installed from this exact AAB (bundletool device APKs) on an Android 15 emulator (Pixel 7 profile): launch, onboarding,
  sign-up, email verification, sign-in, home, scan, report steps 1–3 with a **live AI detection (Pothole 61%)**,
  My reports, Profile. No crashes in logcat. No report was submitted to production.
- Tests: Jest 135/135, AI service pytest 57/57, app + website TypeScript typecheck clean.

### Bug found and fixed during device testing
Expo SDK 58 installs `expo/fetch` as the global `fetch` on native. It rejects React Native `{uri,name,type}`
FormData file parts, so every photo analysis in a release build failed silently as "AI analysis unavailable".
Fixed by `EXPO_PUBLIC_USE_RN_FETCH=true` (eas.json base env, `.env.example`). Verified on the emulator before/after.
Photo **uploads** were never affected (they use the native expo-file-system upload task).

## Upload to Internal testing (manual first upload)
The Google Play Developer API cannot create the first release of an app, and no service account is configured,
so the first upload is done in Play Console:

1. Play Console → **RoadShield AI** → Test and release → Testing → **Internal testing**.
2. **Testers** tab: create an email list (e.g. "RoadShield core") and add tester Google accounts. Save.
3. **Create new release**.
4. App integrity / Play App Signing: accept **"Use Google-generated key"** (recommended) when asked.
5. Upload `RoadShield-AI-1.0.0-vc1.aab`. Play checks it; expect possible warnings about deobfuscation files
   (no R8 mapping: minify is off) and native debug symbols (included in the bundle). Neither blocks internal testing.
6. Release name: `1.0.0 (1)`. Release notes: paste from `RELEASE_NOTES.md` (en-US and ar blocks).
7. **Next → Save**. Do **not** press "Start rollout to Internal testing" until the owner approves.
8. After rollout, testers join through the opt-in link on the Testers tab.

Before the release can roll out, Play Console's dashboard requires the App content items in `DATA_SAFETY.md`
(privacy policy URL, app access with the reviewer account, ads, content rating, target audience, data safety)
and the store listing in `LISTING.md`.

## Reviewer / tester account
A citizen account was created in the live app for Play review: email `alaa00saber+roadshield-review@gmail.com`
(delivers to the owner's inbox), verified, sign-in confirmed. The password is only in
`~/.roadshield-signing/play-reviewer.env` (mode 600). Paste it into App content → App access.

## Blockers and open items
| # | Item | Blocks | Owner action |
|---|---|---|---|
| 1 | Privacy policy and account-deletion pages exist in the repo (`/privacy`, `/account-deletion`) but the live website returns **404** for both | Data safety + Privacy policy forms (needed before rollout) | Approve/perform a production deploy of `apps/web` to Vercel |
| 2 | Upload keystore backup not yet made off this machine | Not upload; risk if this disk is lost | Follow SIGNING.md "Backup" (encrypted, off-machine) |
| 3 | Changes are committed locally only (branch not pushed, PR not updated) | Reproducible builds by others / CI | Push when ready |
| 4 | No `GOOGLE_MAPS_ANDROID_API_KEY`: Android shows hazards as a list ("Map view is off in this build") | Nothing (listing wording already avoids map claims) | Create a restricted Maps SDK key, set it in EAS/env, rebuild with versionCode 2 |
| 5 | Background hazard alerts are excluded from the Android build (owner decision) | Nothing | To ship later: `ANDROID_BACKGROUND_LOCATION=true`, Play location declaration + demo video |
| 6 | Vision pilot: live API predates `/v1/vision/analyze` (404), vision migrations not applied to live DB, pilot flag off in this build | Nothing for this release | Approve staging→prod migration + API redeploy, then set `EXPO_PUBLIC_VISION_PILOT=true`; update privacy policy to name Anthropic first |
| 7 | Live DB has **no verified hazards** near the demo area, so Home/Map are empty for testers | Tester experience only | Seed real, staff-verified reports (not fake data) |
| 8 | ESLint (newly enabled) reports 13 errors from React Compiler rules (Reanimated `.value` writes, setState in effects); none affect the build | Nothing | Triage separately |
| 9 | `eas.json` uses `appVersionSource: remote` + `autoIncrement`; this local build uses `versionCode 1` from app.config.ts | Future EAS builds | Before the first EAS production build run `eas build:version:set` to 2+ (or bump app.config.ts for local builds) |
| 10 | If this is a **personal** developer account created after Nov 2023, production access requires a closed test with 12+ testers for 14 days | Production only (not internal testing) | Plan a closed test after internal QA |
| 11 | Live AI service is a single serverless function; the first request after idle cold-starts (about 6 s observed: dependency install + model load) | Slower first analysis; the app waits up to 30 s, then offers manual entry | Monitor; consider a warm-up ping |
| 12 | Device QA on a physical Android phone (camera capture, GPS outdoors, push notifications via FCM) not done; push needs Firebase `google-services.json`, not configured | Push notifications won't arrive in this build | Configure Firebase + EAS project ID for push |
