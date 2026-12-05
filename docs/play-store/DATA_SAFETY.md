# Google Play — Data safety, content rating and app content answers

Source of truth: the code at the commit that built the AAB (see SUBMISSION.md). Re-check this file
whenever data handling changes. Play Console → Policy → App content.

## Data safety — overview questions
| Question | Answer | Evidence |
|---|---|---|
| Does your app collect or share any of the required user data types? | **Yes** | accounts, reports, location, photos |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | HTTPS only: Supabase, AI service (`https://`), OSRM (`https://`), Expo push |
| Do you provide a way for users to request that their data is deleted? | **Yes**: in-app (Profile → Privacy → Delete account) and web URL `https://roadshield-ai-eg.vercel.app/account-deletion` | `src/app/settings/delete-account.tsx`, `supabase/functions/delete-account` |
| Account creation method | Username/email and password | `src/app/(auth)/sign-up.tsx` |
| Delete account URL | `https://roadshield-ai-eg.vercel.app/account-deletion` | live (HTTP 200, checked 5 Dec 2026) |

## Data types
Location is marked **Required** (conservative): reporting needs a hazard location, and the app cannot
prevent a coarse/precise fix from being sent once the user grants permission and submits.

"Shared" below means sent to a third party that is not acting only as our service provider.
Supabase, Vercel (our AI service) and the Expo/FCM push service are service providers, so their
processing is "collected", not "shared".

| Category → type | Collected | Shared | Optional? | Purposes | Notes |
|---|---|---|---|---|---|
| Personal info → Name | Yes | No | Required | Account management, App functionality | full name at sign-up |
| Personal info → Email address | Yes | No | Required | Account management, App functionality | sign-in, account email |
| Personal info → User IDs | Yes | No | Required | Account management, App functionality | internal account UUID |
| Location → Precise location | Yes | **Yes** (OSRM routing) | Required | App functionality | GPS position of reports (stored, shown with verified reports); saved places; nearby-hazard queries; route start/end sent to `router.project-osrm.org`. Flagged by Google on vc1 (5 Dec 2026). |
| Location → Approximate location | Yes | **Yes** (OSRM routing) | Required | App functionality | ACCESS_COARSE_LOCATION may yield approximate fixes; city/area of reports; map-area (bbox) hazard queries. Flagged by Google on vc1 (5 Dec 2026). |
| Photos and videos → Photos | Yes | No | Required to report | App functionality | report photos; analysed by our AI service with face/plate blurring; no video |
| App activity → Other user-generated content | Yes | No | Required to report | App functionality | report description, inspections, work logs (staff) |
| App activity → App interactions | No | — | — | — | no analytics SDK |
| Device or other IDs | Yes | No | Optional | App functionality (notifications) | Expo push token + device name, only if notifications allowed |
| App info and performance → Crash logs / Diagnostics | No | — | — | — | no crash/analytics SDK in the app |
| Financial info | No* | — | — | — | *Field staff of organizations record work costs; these are business records, not the user's financial info |
| Contacts, Messages, Audio, Health, Calendar, Files | No | — | — | — | RECORD_AUDIO is blocked in the manifest |

Ephemeral processing: No (photos and reports are stored).
Data collected only in transit: No.

**The Vision pilot is OFF in store builds (`eas.json` production env and local `.env`). If you enable it later:** field-staff photos are
sent (after redaction) to Anthropic by the server. Anthropic is a service provider for that analysis,
but update the privacy policy to name it before enabling it.

## Other App content declarations
| Item | Answer |
|---|---|
| Privacy policy URL | `https://roadshield-ai-eg.vercel.app/privacy` |
| Ads | No, the app contains no ads |
| App access | **Restricted**: provide a test account (email + password) for reviewers. Create a dedicated citizen account and give it in "All or some functionality is restricted". Do not use your owner/admin account. |
| Content rating (IARC questionnaire) | Category: Utility, Productivity, Communication or Other. User-generated content: **Yes**: users can share photos and text visible to others (hazard reports); no chat between users; location sharing: **Yes** (report locations are public). No violence, sexual content, gambling, drugs. Expected rating: Everyone / PEGI 3 with "Users Interact"/"Shares Location" notices. |
| Target audience | 18 and over (avoid the Families policy; the app shows a do-not-use-while-driving warning) |
| News app | No |
| COVID-19 contact tracing/status | No |
| Government app | **No**. RoadShield AI is independent; the listing, app (onboarding, sign-up, Privacy screen) and website state it is not affiliated with any government entity. It shows no official government information; data sources (users, OpenStreetMap, OSRM) are linked in the full description. |
| Financial features | None |
| Health | None |
| Permissions declarations | None needed for this build: no `ACCESS_BACKGROUND_LOCATION`, no `FOREGROUND_SERVICE_LOCATION`, no SMS/call log, no all-files access. Verified with `aapt2 dump permissions` on the built bundle (see SUBMISSION.md). |
| Foreground service declaration | Not needed (no foreground service types in the manifest) |
| Advertising ID | **No**: the app does not use the advertising ID. Confirm the merged manifest has no `com.google.android.gms.permission.AD_ID` (see SUBMISSION.md). |

## UGC policy note
Hazard reports are user-generated and public. Play's UGC policy expects a way to report objectionable
content and moderation. Staff review every report before it is "verified" (admin queue), and reports can be
rejected. Mention this in the App access / review notes.
