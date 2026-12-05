# Google Play rejection remediation — 2026-12-05

App: RoadShield AI — com.roadshieldai.app. Rejected version code: 1.
Two confirmed findings: Missing Source Link for Government Information (full description); undeclared off-device Precise Location and Approximate Location.

## Replacement store listing (English; verify against actual uploaded build)

Short description: Report road damage and explore community road-condition reports.

Full description:

RoadShield AI is an independent road-condition reporting tool. It is not affiliated with, endorsed by, or representative of any government entity. Reports made in RoadShield AI are not official government complaints and are not automatically submitted to government authorities.

Use RoadShield AI to photograph potholes and cracks, add a location and describe the road condition. Browse reports and track their status within the platform. AI-assisted suggestions may be incorrect and should be checked by a person. RoadShield AI is not an emergency service or a guarantee of road safety.

Location and photos are used for road-reporting features. Please pull over safely before using the app.

Road condition reports originate from users and platform records, not official government records. Where OpenStreetMap data is used, its source is https://www.openstreetmap.org/copyright .

## Arabic draft

RoadShield AI تطبيق مستقل للإبلاغ عن حالة الطرق، ولا يتبع أي جهة حكومية ولا يمثلها أو يحظى بتأييدها. البلاغات داخل التطبيق ليست شكاوى حكومية رسمية ولا تُرسل تلقائيًا للجهات الحكومية.

يمكنك تصوير الحفر والشقوق وإضافة الموقع ووصف حالة الطريق، واستعراض البلاغات ومتابعة حالتها داخل المنصة. اقتراحات الذكاء الاصطناعي قد تكون غير دقيقة وتحتاج إلى مراجعة بشرية. التطبيق ليس خدمة طوارئ ولا يضمن سلامة الطرق. توقف في مكان آمن قبل استخدامه.

مصدر البلاغات هو مستخدمو المنصة وسجلاتها، وليس سجلات حكومية رسمية. عند استخدام بيانات OpenStreetMap فإن مصدرها https://www.openstreetmap.org/copyright .

## Government information gate

Verify screenshots, descriptions in every locale, map data, organization workflows and actual release content. Remove any implication of official government service or affiliation unless authorization exists. If any actual government information remains, cite the original functional official source in the store listing and app, or remove the information; OpenStreetMap is not a government source. Do not declare absence of government information without checking. Review Government apps declaration accurately.

## Data safety correction

For both Precise Location and Approximate Location select Collected (Google explicitly observed both being transmitted off-device). Purpose: App functionality; include other purposes only when verified. Report coordinates may be retained; do not mark the data category as exclusively ephemeral. Verify required vs optional against sign-in/permission-denial flows. Review Shared separately: inspect maps, OSRM routing endpoints, third-party SDKs, report visibility, service-provider terms and applicable Google exceptions. Do not assume Not shared.

Review all other data categories including name/email/user IDs, photos, user-generated reports, push tokens and identifiers, diagnostics and financial/inspection records where applicable. Verify encryption in transit, account-deletion URL and all data retention/deletion claims against actual service configuration. Do not select unverified answers.

Additional blocker: app.config.ts explicitly requests ACCESS_BACKGROUND_LOCATION, FOREGROUND_SERVICE_LOCATION and enables background Expo location. The rejected description only mentions alerts while the app is open. Verify the actual AAB manifest and feature behavior. Prefer removing Android background location for launch if not essential, including plugin-generated permissions, runtime calls and UI, and build a new AAB with incremented version code. Otherwise satisfy separate background-location policy and declaration, prominent disclosure and consent before permission, and truthful description. Never simply hide the feature in the listing.

## Release gate

- Verify original release AAB, code/config and SDK network behavior; no fabricated test results.
- Publish working privacy and account-deletion pages; test logged-out URLs.
- Update both store listing and App content > Data safety, Government apps and location declarations as appropriate.
- If code/manifest changes, upload a new tested signed AAB with versionCode > 1. Do not merge or publish a broken build.
- Send changes for review only when disclosures match release behavior.

Official policy references:
- https://support.google.com/googleplay/android-developer/answer/9514050
- https://support.google.com/googleplay/android-developer/answer/10787469
- https://support.google.com/googleplay/android-developer/answer/10144311

Status: repository remediation draft only. Console changes, release artifact inspection and on-device tests NOT VERIFIED.

## Android foreground-only candidate

This branch disables Android background location and location foreground-service permission, blocks plugin-generated permissions, prevents Android background task execution and removes the Android background toggle. Foreground GPS and route preview remain available; iOS optional background alerts are unchanged. Added in-app English/Arabic independence and location notices. Candidate versionCode in local config is 2; EAS remote versioning must be checked to ensure the actual signed AAB code exceeds all previously uploaded codes. Build, manifest inspection, CI and device tests remain required. This change does not correct Play Console Data safety automatically; both location categories must still be declared.
