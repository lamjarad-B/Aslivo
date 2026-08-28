import { createContext, useContext } from 'react';

/**
 * French and Arabic.
 *
 * Not the same decision as the traveller site, which serves French, English and
 * Spanish. Operators are Moroccan: many run their business in Arabic, and a
 * tool they cannot read in the language they think in is a tool used wrongly at
 * a meeting point.
 *
 * Arabic means right-to-left, which is a layout property rather than a
 * translation one — hence `dir` alongside the strings, applied on the document
 * element so the whole interface mirrors rather than each component deciding.
 */

export type ProLocale = 'fr' | 'ar';

export const LOCALE_DIR: Record<ProLocale, 'ltr' | 'rtl'> = {
  fr: 'ltr',
  ar: 'rtl',
};

const fr = {
  'app.name': 'Aslivo Pro',
  'nav.roadsheet': 'Feuille de route',
  'nav.experiences': 'Mes expériences',
  'nav.payouts': 'Règlements',
  'nav.signOut': 'Se déconnecter',

  'login.title': 'Accéder à mon espace',
  'login.phone': 'Numéro de téléphone',
  'login.phoneHint': 'Par exemple 0612345678',
  'login.sendCode': 'Recevoir un code',
  'login.code': 'Code reçu par message',
  'login.verify': 'Se connecter',
  'login.codeSent': 'Un code vous a été envoyé si ce numéro est enregistré.',
  'login.back': 'Changer de numéro',

  'roadsheet.title': 'Départs du jour',
  'roadsheet.empty': "Aucun départ prévu aujourd'hui.",
  'roadsheet.noPassengers': 'Aucune réservation sur ce départ.',
  'roadsheet.seats': 'places',
  'roadsheet.checkedIn': 'pointés',
  'roadsheet.scan': 'Pointer un participant',
  'roadsheet.scanPlaceholder': 'Code à six chiffres',
  'roadsheet.scanSubmit': 'Valider',
  'roadsheet.noShow': 'Absent',
  'roadsheet.noShowReason': "Que s'est-il passé ?",
  'roadsheet.confirm': 'Confirmer',
  'roadsheet.cancel': 'Annuler',

  'scan.accepted': 'Participant pointé',
  'scan.NOT_FOUND': 'Ce code ne correspond à aucune de vos réservations.',
  'scan.ALREADY_SCANNED': 'Ce participant a déjà été pointé.',
  'scan.CANCELLED': 'Cette réservation a été annulée.',
  'scan.NOT_CONFIRMED': "Cette réservation n'est pas confirmée.",
  'scan.TOO_EARLY': 'Trop tôt : le pointage ouvre quatre heures avant le départ.',
  'scan.TOO_LATE': 'Trop tard : le pointage est clos 48 heures après le départ.',
  'scan.MALFORMED': 'Code illisible.',
  'scan.BAD_SIGNATURE': "Ce code n'est pas valide.",

  'status.PENDING': 'En attente de vérification',
  'status.VERIFIED': 'Vérifié',
  'status.SUSPENDED': 'Suspendu',

  'onboarding.missing': 'Documents à fournir avant publication',
  'doc.RC': 'Registre de commerce',
  'doc.RCP_INSURANCE': 'Assurance responsabilité civile professionnelle',
  'doc.RIB': 'Relevé d’identité bancaire',

  'error.generic': 'Une erreur est survenue. Réessayez.',
  'error.offline': 'Pas de connexion. La feuille de route affichée date de votre dernier accès.',
  'common.loading': 'Chargement…',
} as const;

export type TranslationKey = keyof typeof fr;

const ar: Record<TranslationKey, string> = {
  'app.name': 'أسليفو برو',
  'nav.roadsheet': 'ورقة الطريق',
  'nav.experiences': 'تجاربي',
  'nav.payouts': 'المدفوعات',
  'nav.signOut': 'تسجيل الخروج',

  'login.title': 'الدخول إلى فضائي',
  'login.phone': 'رقم الهاتف',
  'login.phoneHint': 'مثال 0612345678',
  'login.sendCode': 'إرسال رمز',
  'login.code': 'الرمز المستلم عبر رسالة',
  'login.verify': 'تسجيل الدخول',
  'login.codeSent': 'تم إرسال رمز إذا كان هذا الرقم مسجلاً.',
  'login.back': 'تغيير الرقم',

  'roadsheet.title': 'رحلات اليوم',
  'roadsheet.empty': 'لا توجد رحلات اليوم.',
  'roadsheet.noPassengers': 'لا حجوزات على هذه الرحلة.',
  'roadsheet.seats': 'مقاعد',
  'roadsheet.checkedIn': 'تم تسجيلهم',
  'roadsheet.scan': 'تسجيل مشارك',
  'roadsheet.scanPlaceholder': 'رمز من ستة أرقام',
  'roadsheet.scanSubmit': 'تأكيد',
  'roadsheet.noShow': 'غائب',
  'roadsheet.noShowReason': 'ماذا حدث؟',
  'roadsheet.confirm': 'تأكيد',
  'roadsheet.cancel': 'إلغاء',

  'scan.accepted': 'تم تسجيل المشارك',
  'scan.NOT_FOUND': 'هذا الرمز لا يطابق أي حجز لديك.',
  'scan.ALREADY_SCANNED': 'تم تسجيل هذا المشارك من قبل.',
  'scan.CANCELLED': 'تم إلغاء هذا الحجز.',
  'scan.NOT_CONFIRMED': 'هذا الحجز غير مؤكد.',
  'scan.TOO_EARLY': 'مبكر جداً: التسجيل يفتح قبل أربع ساعات من الانطلاق.',
  'scan.TOO_LATE': 'متأخر جداً: التسجيل يغلق بعد 48 ساعة من الانطلاق.',
  'scan.MALFORMED': 'رمز غير مقروء.',
  'scan.BAD_SIGNATURE': 'هذا الرمز غير صالح.',

  'status.PENDING': 'في انتظار التحقق',
  'status.VERIFIED': 'تم التحقق',
  'status.SUSPENDED': 'موقوف',

  'onboarding.missing': 'وثائق مطلوبة قبل النشر',
  'doc.RC': 'السجل التجاري',
  'doc.RCP_INSURANCE': 'تأمين المسؤولية المدنية المهنية',
  'doc.RIB': 'بيان الهوية البنكية',

  'error.generic': 'حدث خطأ. حاول مرة أخرى.',
  'error.offline': 'لا يوجد اتصال. ورقة الطريق المعروضة من آخر زيارة.',
  'common.loading': 'جارٍ التحميل…',
};

const CATALOGUES: Record<ProLocale, Record<TranslationKey, string>> = { fr, ar };

export const LocaleContext = createContext<ProLocale>('fr');

export function useTranslate(): (key: TranslationKey) => string {
  const locale = useContext(LocaleContext);

  // Falls back to French rather than showing the key. A missing Arabic string
  // is a translation gap; showing `roadsheet.title` to an operator is a bug
  // they cannot work around.
  return (key) => CATALOGUES[locale][key] || fr[key];
}

export function useLocale(): ProLocale {
  return useContext(LocaleContext);
}
