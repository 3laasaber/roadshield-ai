/**
 * Privacy policy and account-deletion text for the RoadShield AI mobile app.
 * Written from the app's actual behaviour (src/, supabase/, services/ai) — update it whenever data
 * handling changes. Used by /privacy and /account-deletion, which Google Play links to.
 */
import type { Locale } from './i18n/dict';

export const LEGAL_UPDATED = '2026-12-05';

type Section = { h: string; p?: string[]; li?: string[] };
type Legal = { privacyTitle: string; privacyLead: string; sections: Section[]; deletionTitle: string; deletionLead: string; deletion: Section[]; updated: string; contactCta: string };

export const legal: Record<Locale, Legal> = {
  en: {
    privacyTitle: 'Privacy policy — RoadShield AI app',
    privacyLead:
      'RoadShield AI is an independent app for reporting road hazards such as potholes and cracks, and for road-maintenance organizations that use the platform to review them. This policy explains what the mobile app collects, why, who receives it, and how to delete it.',
    updated: 'Last updated',
    contactCta: 'Contact us',
    sections: [
      { h: 'Independent service', p: [
        'RoadShield AI is independent. It is not affiliated with, endorsed by or acting for any government entity. Reports made in RoadShield AI are not official government complaints and are not automatically sent to any government authority. The app does not provide official government information.',
      ] },
      { h: 'What we collect', li: [
        'Account: your name, email address and password (the password is stored only as a hash by our authentication provider). Language and notification preferences.',
        'Hazard reports: the photos you take or choose, the hazard category, severity and description you enter, and the location of the hazard (GPS position or a point you pick on the map), with an approximate street address.',
        'Precise location (GPS) and approximate location, only while you use the app and only with your permission: to place reports, show hazards near you and warn you about verified hazards nearby. The coordinates of a report are sent to our servers and stored with the report. If you save places (such as home or work) their coordinates are stored with your account. The Android app does not access your location in the background.',
        'Device push token and device name: if you allow notifications, so we can tell you when the status of your report changes or a verified hazard is near.',
        'Field staff of road organizations additionally submit inspections, work logs, evidence photos and costs on behalf of their organization.',
      ] },
      { h: 'What we do not collect', li: [
        'No advertising identifiers, no third-party analytics or advertising SDKs, no contacts, no microphone audio, no sale of personal data.',
        'Photos are re-encoded on your phone before upload, which removes hidden metadata such as the GPS position and camera model stored in the original file.',
      ] },
      { h: 'How we use it', li: [
        'To publish and track hazard reports, make them available to road-maintenance organizations that use the platform, detect duplicates and notify you about progress.',
        'To suggest the type of damage in a photo with our road-damage detection model. Before analysis, the service blurs faces and licence plates it detects (best effort).',
        'To secure the service: rate limiting, abuse prevention and an audit log of administrative actions.',
      ] },
      { h: 'What other people can see', p: [
        'After review, verified hazard reports are public by design: other app users and road-maintenance organizations using the platform can see the photo, category, severity, description and location of a verified hazard. Your name and email are not shown publicly.',
      ] },
      { h: 'Service providers and third parties', li: [
        'Supabase (database, authentication, file storage) hosts account data, reports and photos.',
        'Our RoadShield AI analysis service, hosted on Vercel, processes report photos to suggest the damage type.',
        'Expo push service (and Google Firebase Cloud Messaging on Android) deliver notifications using your device push token.',
        'Route planning sends the start and end points of a route you request (precise coordinates) to an independent OSRM routing server (currently the public router.project-osrm.org). Apart from your phone\'s built-in geocoding service (below), this is the only case where the app sends your location to a third party that is not our service provider.',
        'Turning a GPS position into a street address uses your phone\'s built-in geocoding service (Google on most Android phones).',
      ] },
      { h: 'Security', p: [
        'All traffic uses HTTPS. Access to data is enforced in the database with row-level security, so users and organizations can only read and change what they are allowed to.',
      ] },
      { h: 'Retention and deletion', p: [
        'You can delete your account at any time in the app (Profile → Privacy → Delete account) or by request (see the account deletion page). Deletion removes your account, profile, push tokens, profile picture and the photos you attached to hazard reports. Hazard reports you submitted (including their location) stay available to road-maintenance organizations and the public for road safety, but are no longer linked to you. Records that field staff submitted for an organization (inspections, work logs, evidence photos, costs) belong to that organization and are kept by it.',
        'Photos and reports saved on your phone (drafts and offline cache) stay on the device until you send or delete them, clear the cache (Profile → Privacy), or uninstall the app.',
      ] },
      { h: 'Children', p: ['RoadShield AI is not directed at children under 13 and should not be used to report hazards while driving.'] },
      { h: 'Changes and contact', p: ['We will update this page when our data handling changes. For questions or requests about your data, use the contact page.'] },
    ],
    deletionTitle: 'Delete your RoadShield AI account',
    deletionLead: 'You can delete your RoadShield AI account and its personal data at any time.',
    deletion: [
      { h: 'In the app (fastest)', li: ['Open RoadShield AI and sign in.', 'Go to Profile → Privacy → Delete account.', 'Confirm. Deletion is immediate and cannot be undone.'] },
      { h: 'Without the app', p: ['Send a request through our contact page using the email address of your account and the subject "Delete my account". We verify that the request comes from the account owner and complete it within 30 days.'] },
      { h: 'What is deleted', li: ['Your account, name, email and password hash', 'Your profile and notification preferences', 'Device push tokens', 'Your profile picture and the photos you attached to hazard reports'] },
      { h: 'What is kept', li: [
        'Hazard reports you submitted (category, location, description), without any link to you, because road-maintenance organizations rely on them for public safety.',
        'Records you submitted as field staff for a road organization, which belong to that organization.',
        'A minimal security audit entry that an account was deleted, containing only an internal account ID (no name or email).',
      ] },
    ],
  },
  ar: {
    privacyTitle: 'سياسة الخصوصية — تطبيق RoadShield AI',
    privacyLead:
      'RoadShield AI تطبيق مستقل للإبلاغ عن مخاطر الطرق مثل الحفر والتشققات، ولتمكين جهات صيانة الطرق التي تستخدم المنصة من مراجعتها. توضّح هذه السياسة ما يجمعه تطبيق الهاتف ولماذا ومن يتلقاه وكيفية حذفه.',
    updated: 'آخر تحديث',
    contactCta: 'تواصل معنا',
    sections: [
      { h: 'خدمة مستقلة', p: [
        'RoadShield AI تطبيق مستقل، غير تابع لأي جهة حكومية ولا يحظى بتأييدها ولا يعمل نيابةً عنها. البلاغات داخل التطبيق ليست شكاوى حكومية رسمية ولا تُرسل تلقائيًا إلى أي جهة حكومية، ولا يقدّم التطبيق معلومات حكومية رسمية.',
      ] },
      { h: 'ما نجمعه', li: [
        'الحساب: اسمك وبريدك الإلكتروني وكلمة المرور (تُخزَّن كلمة المرور مشفّرة فقط لدى مزوّد المصادقة)، وتفضيلات اللغة والإشعارات.',
        'بلاغات المخاطر: الصور التي تلتقطها أو تختارها، وفئة الخطر وشدته ووصفه، وموقع الخطر (موقع GPS أو نقطة تختارها على الخريطة) مع عنوان تقريبي.',
        'الموقع الدقيق (GPS) والموقع التقريبي، أثناء استخدام التطبيق فقط وبإذنك: لتحديد مكان البلاغ وعرض المخاطر القريبة وتنبيهك إلى المخاطر المؤكدة بالقرب منك. تُرسل إحداثيات البلاغ إلى خوادمنا وتُخزَّن معه. وإذا حفظت أماكن (مثل المنزل أو العمل) تُخزَّن إحداثياتها مع حسابك. لا يصل تطبيق أندرويد إلى موقعك في الخلفية.',
        'رمز الإشعارات واسم الجهاز: إذا سمحت بالإشعارات، لإبلاغك بتغيّر حالة بلاغك أو بوجود خطر مؤكد قريب.',
        'يرسل موظفو جهات الطرق الميدانيون أيضًا فحوصات وسجلات عمل وصور إثبات وتكاليف نيابةً عن جهتهم.',
      ] },
      { h: 'ما لا نجمعه', li: [
        'لا معرّفات إعلانية، ولا أدوات تحليلات أو إعلانات خارجية، ولا جهات اتصال، ولا تسجيل صوت، ولا نبيع البيانات الشخصية.',
        'يُعاد ترميز الصور على هاتفك قبل رفعها، مما يزيل البيانات المخفية مثل موقع GPS وطراز الكاميرا المخزّنة في الملف الأصلي.',
      ] },
      { h: 'كيف نستخدمها', li: [
        'لنشر بلاغات المخاطر ومتابعتها وإتاحتها لجهات صيانة الطرق التي تستخدم المنصة واكتشاف البلاغات المكررة وإعلامك بالتقدم.',
        'لاقتراح نوع الضرر في الصورة باستخدام نموذجنا لاكتشاف أضرار الطرق. قبل التحليل تطمس الخدمة الوجوه ولوحات السيارات التي تكتشفها (بأفضل جهد).',
        'لحماية الخدمة: تحديد معدل الطلبات ومنع إساءة الاستخدام وسجل تدقيق للإجراءات الإدارية.',
      ] },
      { h: 'ما يمكن للآخرين رؤيته', p: [
        'بعد المراجعة، تكون بلاغات المخاطر المؤكدة عامة بطبيعتها: يمكن لمستخدمي التطبيق وجهات صيانة الطرق التي تستخدم المنصة رؤية صورة الخطر وفئته وشدته ووصفه وموقعه. لا يظهر اسمك أو بريدك الإلكتروني للعامة.',
      ] },
      { h: 'مزوّدو الخدمة والأطراف الخارجية', li: [
        'Supabase (قاعدة البيانات والمصادقة وتخزين الملفات) يستضيف بيانات الحساب والبلاغات والصور.',
        'خدمة التحليل الخاصة بنا RoadShield AI، المستضافة على Vercel، تعالج صور البلاغات لاقتراح نوع الضرر.',
        'خدمة إشعارات Expo (وخدمة Firebase Cloud Messaging من Google على أندرويد) توصل الإشعارات باستخدام رمز جهازك.',
        'يرسل تخطيط المسار نقطتي البداية والنهاية للمسار الذي تطلبه (إحداثيات دقيقة) إلى خادم توجيه OSRM مستقل (حاليًا الخادم العام router.project-osrm.org). وباستثناء خدمة تحديد العناوين المدمجة في هاتفك (أدناه)، هذه هي الحالة الوحيدة التي يُرسل فيها التطبيق موقعك إلى طرف خارجي ليس مزوّد خدمة لدينا.',
        'تحويل موقع GPS إلى عنوان يستخدم خدمة تحديد العناوين المدمجة في هاتفك (Google في معظم هواتف أندرويد).',
      ] },
      { h: 'الأمان', p: [
        'كل الاتصالات تستخدم HTTPS. ويُفرض التحكم في الوصول داخل قاعدة البيانات بأمان على مستوى الصفوف، فلا يقرأ المستخدمون والجهات أو يعدّلون إلا ما يُسمح لهم به.',
      ] },
      { h: 'الاحتفاظ والحذف', p: [
        'يمكنك حذف حسابك في أي وقت من التطبيق (حسابي ← الخصوصية ← حذف الحساب) أو بطلب (راجع صفحة حذف الحساب). يحذف ذلك حسابك وملفك الشخصي ورموز الإشعارات وصورتك الشخصية والصور التي أرفقتها ببلاغات المخاطر. تبقى بلاغات المخاطر التي أرسلتها (بما في ذلك موقعها) متاحة لجهات صيانة الطرق وللعامة من أجل سلامة الطرق، لكنها لا تعود مرتبطة بك. أما السجلات التي أرسلها الموظفون الميدانيون لصالح جهة ما (الفحوصات وسجلات العمل وصور الإثبات والتكاليف) فهي ملك لتلك الجهة وتحتفظ بها.',
        'تبقى الصور والبلاغات المحفوظة على هاتفك (المسودات والذاكرة المؤقتة) على الجهاز حتى ترسلها أو تحذفها أو تمسح الذاكرة المؤقتة (حسابي ← الخصوصية) أو تحذف التطبيق.',
      ] },
      { h: 'الأطفال', p: ['RoadShield AI غير موجّه للأطفال دون 13 عامًا، ولا ينبغي استخدامه للإبلاغ عن المخاطر أثناء القيادة.'] },
      { h: 'التغييرات والتواصل', p: ['سنحدّث هذه الصفحة عند تغيّر طريقة تعاملنا مع البيانات. للأسئلة أو الطلبات المتعلقة ببياناتك استخدم صفحة التواصل.'] },
    ],
    deletionTitle: 'حذف حسابك في RoadShield AI',
    deletionLead: 'يمكنك حذف حسابك في RoadShield AI وبياناته الشخصية في أي وقت.',
    deletion: [
      { h: 'من التطبيق (الأسرع)', li: ['افتح RoadShield AI وسجّل الدخول.', 'افتح تبويب حسابي، ثم الخصوصية ← حذف الحساب.', 'أكّد الحذف. يتم الحذف فورًا ولا يمكن التراجع عنه.'] },
      { h: 'بدون التطبيق', p: ['أرسل طلبًا عبر صفحة التواصل باستخدام البريد الإلكتروني لحسابك وبعنوان "حذف حسابي". نتحقق من أن الطلب من صاحب الحساب وننفذه خلال 30 يومًا.'] },
      { h: 'ما يُحذف', li: ['حسابك واسمك وبريدك الإلكتروني وكلمة المرور المشفّرة', 'ملفك الشخصي وتفضيلات الإشعارات', 'رموز الإشعارات للجهاز', 'صورتك الشخصية والصور التي أرفقتها ببلاغات المخاطر'] },
      { h: 'ما يُحتفظ به', li: [
        'بلاغات المخاطر التي أرسلتها (الفئة والموقع والوصف) دون أي ارتباط بك، لأن جهات صيانة الطرق تعتمد عليها لسلامة العامة.',
        'السجلات التي أرسلتها كموظف ميداني لصالح جهة طرق، وهي ملك لتلك الجهة.',
        'قيد تدقيق أمني موجز بأن حسابًا قد حُذف، يحتوي فقط على معرّف داخلي للحساب (دون اسم أو بريد إلكتروني).',
      ] },
    ],
  },
};
