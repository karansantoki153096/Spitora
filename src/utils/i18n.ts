import type { CurrencyCode, SupportedLanguage } from '../types/trip.ts';

export interface LanguageOption {
  code: SupportedLanguage;
  nativeLabel: string;
  shortLabel: string;
  englishName: string;
  locale: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  {
    code: 'en',
    nativeLabel: 'English',
    shortLabel: 'EN',
    englishName: 'English',
    locale: 'en-US',
  },
  {
    code: 'hi',
    nativeLabel: 'हिन्दी',
    shortLabel: 'हिं',
    englishName: 'Hindi',
    locale: 'hi-IN',
  },
  {
    code: 'gu',
    nativeLabel: 'ગુજરાતી',
    shortLabel: 'ગુજ',
    englishName: 'Gujarati',
    locale: 'gu-IN',
  },
  {
    code: 'es',
    nativeLabel: 'Español',
    shortLabel: 'ES',
    englishName: 'Spanish',
    locale: 'es-ES',
  },
];

export const LANGUAGE_STORAGE_KEY = 'settletrip_language_v1';

const VALID_LANGUAGES = new Set<SupportedLanguage>(
  LANGUAGE_OPTIONS.map((option) => option.code)
);

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return typeof value === 'string' && VALID_LANGUAGES.has(value as SupportedLanguage);
}

export function getLocaleForLanguage(
  language: SupportedLanguage,
  currency?: CurrencyCode
): string {
  if (currency === 'INR' && language === 'en') return 'en-IN';
  const match = LANGUAGE_OPTIONS.find((item) => item.code === language);
  return match?.locale ?? 'en-US';
}

export function loadSavedLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isSupportedLanguage(raw)) return raw;
    const browserLang = (window.navigator?.language || '').slice(0, 2).toLowerCase();
    if (isSupportedLanguage(browserLang)) return browserLang;
  } catch {
    // Ignore storage read errors in restricted iframes.
  }
  return 'en';
}

export function saveLanguage(language: SupportedLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Ignore storage write errors in restricted iframes.
  }
}

export const TRANSLATIONS = {
  en: {
    'nav.dashboard': 'All Trips',
    'nav.overview': 'Overview',
    'nav.expenses': 'Expenses',
    'nav.analytics': 'Analytics',
    'nav.members': 'Members',
    'nav.settle': 'Settle Up',
    'nav.activity': 'Activity',
    'nav.newTrip': 'New Trip',
    'nav.addExpense': 'Add Expense',
    'nav.language': 'Language',
    'auth.signIn': 'Sign In',
    'auth.createAccount': 'Create Account',
    'auth.continueWithGoogle': 'Continue with Google',
    'auth.continueWithApple': 'Continue with Apple',
    'auth.orWithEmail': 'or continue with email',
    'auth.tagline': 'Split group travel & shared expenses cleanly.',
    'auth.socialNotConfigured':
      '{provider} sign-in is ready for OAuth credentials. Configure the provider environment variables on the server to enable one-tap login.',
    'expenses.title': 'Trip Expenses',
    'expenses.onlyMine': 'My Expenses',
    'expenses.yourShare': 'Your share',
    'expenses.searchPlaceholder': 'Search expenses, items, notes...',
    'expenses.viewList': 'List',
    'expenses.viewTimelineMap': 'Timeline & Map',
    'expenses.mapTitle': 'Expense Map',
    'expenses.timelineTitle': 'Day-by-Day Timeline',
    'expenses.noLocations': 'Add a place pin to any expense to plot stops on your trip map.',
    'expenses.pinnedStops': '{count} pinned stops',
    'expenses.dayLabel': 'Day {day}',
    'settle.debtGraphTitle': 'Debt Network Diagram',
    'settle.debtGraphSubtitle': 'Visualize who pays whom and how simplification trims transfers.',
    'settle.simplifiedPlan': 'Simplified Plan',
    'settle.rawDebts': 'Raw Direct Debts',
    'settle.transfersSaved': '{saved} fewer transfers ({raw} → {simplified})',
    'settle.allSettled': 'Everyone is settled up — zero open transfers.',
    'settle.clickNodeHint': 'Click any member node to highlight their transfers.',
    'settle.owes': 'Owes',
    'settle.receives': 'Receives',
    'settle.resetFilter': 'Reset filter',
    'activity.tabChat': 'Trip Chat',
    'activity.tabAudit': 'Audit Log',
    'chat.title': 'Trip Group Chat',
    'chat.subtitle': 'Coordinate plans, pin villa Wi-Fi or meeting spots, and keep everyone aligned.',
    'chat.placeholder': 'Message the group (e.g., Meet at lobby at 8:30 AM)...',
    'chat.send': 'Send',
    'chat.pin': 'Pin',
    'chat.unpin': 'Unpin',
    'chat.pinnedBanner': 'Pinned Notes',
    'chat.empty': 'No group messages yet. Start the conversation for this trip.',
    'insights.title': 'Monthly Spend Trends & Smart Nudges',
    'insights.subtitle': 'Patterns across your trips and recurring groups.',
    'insights.monthlyTrend': 'Monthly Spend Trend',
    'insights.nudges': 'Spending Nudges',
    'insights.noData': 'Add expenses across trips to unlock monthly trends and category nudges.',
    'templates.savedGroups': 'Saved Group Templates',
    'templates.saveCurrentTrip': 'Save current trip as reusable group template',
    'templates.seedRecurring': 'Seed starter recurring bills',
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.delete': 'Delete',
  },
  hi: {
    'nav.dashboard': 'सभी ट्रिप्स',
    'nav.overview': 'सारांश',
    'nav.expenses': 'खर्च',
    'nav.analytics': 'विश्लेषण',
    'nav.members': 'सदस्य',
    'nav.settle': 'हिसाब चुकता',
    'nav.activity': 'गतिविधि',
    'nav.newTrip': 'नई ट्रिप',
    'nav.addExpense': 'खर्च जोड़ें',
    'nav.language': 'भाषा',
    'auth.signIn': 'साइन इन करें',
    'auth.createAccount': 'खाता बनाएं',
    'auth.continueWithGoogle': 'Google के साथ जारी रखें',
    'auth.continueWithApple': 'Apple के साथ जारी रखें',
    'auth.orWithEmail': 'या ईमेल से जारी रखें',
    'auth.tagline': 'ग्रुप ट्रैवल और साझा खर्चों का साफ हिसाब रखें।',
    'auth.socialNotConfigured':
      '{provider} साइन-इन तैयार है। वन-टैप लॉगिन चालू करने के लिए सर्वर पर OAuth क्रेडेंशियल सेट करें।',
    'expenses.title': 'ट्रिप के खर्च',
    'expenses.onlyMine': 'मेरे खर्च',
    'expenses.yourShare': 'आपका हिस्सा',
    'expenses.searchPlaceholder': 'खर्च, आइटम या नोट्स खोजें...',
    'expenses.viewList': 'सूची',
    'expenses.viewTimelineMap': 'टाइमलाइन और मैप',
    'expenses.mapTitle': 'खर्च का नक्शा',
    'expenses.timelineTitle': 'दिन-प्रतिदिन टाइमलाइन',
    'expenses.noLocations': 'मैप पर जगह दिखाने के लिए किसी भी खर्च में लोकेशन पिन जोड़ें।',
    'expenses.pinnedStops': '{count} पिन की गई जगहें',
    'expenses.dayLabel': 'दिन {day}',
    'settle.debtGraphTitle': 'हिसाब नेटवर्क आरेख',
    'settle.debtGraphSubtitle': 'देखें कि किसे किसे भुगतान करना है और सरलीकरण से कितने ट्रांसफर कम हुए।',
    'settle.simplifiedPlan': 'सरल योजना',
    'settle.rawDebts': 'सीधे बकाया',
    'settle.transfersSaved': '{saved} कम ट्रांसफर ({raw} → {simplified})',
    'settle.allSettled': 'सभी का हिसाब बराबर है — कोई बकाया नहीं।',
    'settle.clickNodeHint': 'किसी सदस्य के ट्रांसफर देखने के लिए उनके नाम पर क्लिक करें।',
    'settle.owes': 'देना है',
    'settle.receives': 'मिलना है',
    'settle.resetFilter': 'फ़िल्टर हटाएं',
    'activity.tabChat': 'ट्रिप चैट',
    'activity.tabAudit': 'ऑडिट लॉग',
    'chat.title': 'ट्रिप ग्रुप चैट',
    'chat.subtitle': 'प्लान तय करें, विला वाई-फ़ाई या मिलने की जगह पिन करें।',
    'chat.placeholder': 'ग्रुप को संदेश लिखें (जैसे सुबह 8:30 बजे लॉबी में मिलें)...',
    'chat.send': 'भेजें',
    'chat.pin': 'पिन करें',
    'chat.unpin': 'अनपिन',
    'chat.pinnedBanner': 'पिन किए गए नोट्स',
    'chat.empty': 'अभी कोई संदेश नहीं है। इस ट्रिप के लिए बातचीत शुरू करें।',
    'insights.title': 'मासिक खर्च रुझान और स्मार्ट सुझाव',
    'insights.subtitle': 'आपकी सभी ट्रिप्स और ग्रुप के खर्च का पैटर्न।',
    'insights.monthlyTrend': 'मासिक खर्च ग्राफ़',
    'insights.nudges': 'खर्च सुझाव',
    'insights.noData': 'मासिक रुझान और सुझाव देखने के लिए ट्रिप्स में खर्च जोड़ें।',
    'templates.savedGroups': 'सहेजे गए ग्रुप टेम्पलेट',
    'templates.saveCurrentTrip': 'वर्तमान ट्रिप को ग्रुप टेम्पलेट के रूप में सहेजें',
    'templates.seedRecurring': 'शुरुआती आवर्ती बिल जोड़ें',
    'common.close': 'बंद करें',
    'common.cancel': 'रद्द करें',
    'common.save': 'सहेजें',
    'common.delete': 'हटाएं',
  },
  gu: {
    'nav.dashboard': 'બધી ટ્રિપ્સ',
    'nav.overview': 'સારાંશ',
    'nav.expenses': 'ખર્ચ',
    'nav.analytics': 'વિશ્લેષણ',
    'nav.members': 'સભ્યો',
    'nav.settle': 'હિસાબ પૂરો કરો',
    'nav.activity': 'પ્રવૃત્તિ',
    'nav.newTrip': 'નવી ટ્રિપ',
    'nav.addExpense': 'ખર્ચ ઉમેરો',
    'nav.language': 'ભાષા',
    'auth.signIn': 'સાઇન ઇન કરો',
    'auth.createAccount': 'ખાતું બનાવો',
    'auth.continueWithGoogle': 'Google સાથે ચાલુ રાખો',
    'auth.continueWithApple': 'Apple સાથે ચાલુ રાખો',
    'auth.orWithEmail': 'અથવા ઇમેઇલથી ચાલુ રાખો',
    'auth.tagline': 'ગ્રુપ ટ્રાવેલ અને સહિયારા ખર્ચનો સરળ હિસાબ રાખો.',
    'auth.socialNotConfigured':
      '{provider} સાઇન-ઇન તૈયાર છે. વન-ટેપ લોગિન માટે સર્વર પર OAuth વિગતો ઉમેરો.',
    'expenses.title': 'ટ્રિપના ખર્ચ',
    'expenses.onlyMine': 'મારા ખર્ચ',
    'expenses.yourShare': 'તમારો હિસ્સો',
    'expenses.searchPlaceholder': 'ખર્ચ, આઇટમ અથવા નોંધ શોધો...',
    'expenses.viewList': 'યાદી',
    'expenses.viewTimelineMap': 'ટાઇમલાઇન અને નકશો',
    'expenses.mapTitle': 'ખર્ચનો નકશો',
    'expenses.timelineTitle': 'દિવસ પ્રમાણે ટાઇમલાઇન',
    'expenses.noLocations': 'નકશા પર જોવા માટે કોઈપણ ખર્ચમાં સ્થળ પિન ઉમેરો.',
    'expenses.pinnedStops': '{count} પિન કરેલા સ્થળો',
    'expenses.dayLabel': 'દિવસ {day}',
    'settle.debtGraphTitle': 'હિસાબ નેટવર્ક આલેખ',
    'settle.debtGraphSubtitle': 'કોણે કોને ચૂકવવાના છે અને સરળ યોજનાથી કેટલા ટ્રાન્સફર ઘટ્યા તે જુઓ.',
    'settle.simplifiedPlan': 'સરળ યોજના',
    'settle.rawDebts': 'સીધી લેવડદેવડ',
    'settle.transfersSaved': '{saved} ઓછા ટ્રાન્સફર ({raw} → {simplified})',
    'settle.allSettled': 'બધાનો હિસાબ પૂરો છે — કોઈ બાકી નથી.',
    'settle.clickNodeHint': 'સભ્યના ટ્રાન્સફર જોવા માટે તેમના નોડ પર ક્લિક કરો.',
    'settle.owes': 'ચૂકવવાના',
    'settle.receives': 'મેળવવાના',
    'settle.resetFilter': 'ફિલ્ટર દૂર કરો',
    'activity.tabChat': 'ટ્રિપ ચેટ',
    'activity.tabAudit': 'ઓડિટ લોગ',
    'chat.title': 'ટ્રિપ ગ્રુપ ચેટ',
    'chat.subtitle': 'પ્લાન ગોઠવો, વિલા વાઇ-ફાઇ અથવા મળવાનું સ્થળ પિન કરો.',
    'chat.placeholder': 'ગ્રુપને સંદેશ લખો (દા.ત. સવારે 8:30 વાગ્યે લોબીમાં મળો)...',
    'chat.send': 'મોકલો',
    'chat.pin': 'પિન',
    'chat.unpin': 'અનપિન',
    'chat.pinnedBanner': 'પિન કરેલી નોંધો',
    'chat.empty': 'હજી કોઈ સંદેશ નથી. આ ટ્રિપ માટે વાતચીત શરૂ કરો.',
    'insights.title': 'માસિક ખર્ચ વલણ અને સ્માર્ટ સૂચનો',
    'insights.subtitle': 'તમારી ટ્રિપ્સ અને ગ્રુપ ખર્ચની પેટર્ન.',
    'insights.monthlyTrend': 'માસિક ખર્ચ ચાર્ટ',
    'insights.nudges': 'ખર્ચ સૂચનો',
    'insights.noData': 'માસિક વલણ અને સૂચનો જોવા માટે ખર્ચ ઉમેરો.',
    'templates.savedGroups': 'સાચવેલા ગ્રુપ ટેમ્પલેટ',
    'templates.saveCurrentTrip': 'હાલની ટ્રિપને ગ્રુપ ટેમ્પલેટ તરીકે સાચવો',
    'templates.seedRecurring': 'પ્રારંભિક નિયમિત બિલ ઉમેરો',
    'common.close': 'બંધ કરો',
    'common.cancel': 'રદ કરો',
    'common.save': 'સાચવો',
    'common.delete': 'કાઢી નાખો',
  },
  es: {
    'nav.dashboard': 'Todos los viajes',
    'nav.overview': 'Resumen',
    'nav.expenses': 'Gastos',
    'nav.analytics': 'Analítica',
    'nav.members': 'Miembros',
    'nav.settle': 'Liquidar',
    'nav.activity': 'Actividad',
    'nav.newTrip': 'Nuevo viaje',
    'nav.addExpense': 'Añadir gasto',
    'nav.language': 'Idioma',
    'auth.signIn': 'Iniciar sesión',
    'auth.createAccount': 'Crear cuenta',
    'auth.continueWithGoogle': 'Continuar con Google',
    'auth.continueWithApple': 'Continuar con Apple',
    'auth.orWithEmail': 'o continuar con correo',
    'auth.tagline': 'Divide gastos de viajes y grupos sin fricción.',
    'auth.socialNotConfigured':
      'El inicio con {provider} está listo. Configura las credenciales OAuth en el servidor para habilitar el acceso directo.',
    'expenses.title': 'Gastos del viaje',
    'expenses.onlyMine': 'Mis gastos',
    'expenses.yourShare': 'Tu parte',
    'expenses.searchPlaceholder': 'Buscar gastos, conceptos o notas...',
    'expenses.viewList': 'Lista',
    'expenses.viewTimelineMap': 'Cronología y mapa',
    'expenses.mapTitle': 'Mapa de gastos',
    'expenses.timelineTitle': 'Cronología día a día',
    'expenses.noLocations': 'Añade un lugar a cualquier gasto para ver paradas en el mapa.',
    'expenses.pinnedStops': '{count} paradas fijadas',
    'expenses.dayLabel': 'Día {day}',
    'settle.debtGraphTitle': 'Grafo de deudas',
    'settle.debtGraphSubtitle': 'Visualiza quién paga a quién y cómo el plan simplificado reduce transferencias.',
    'settle.simplifiedPlan': 'Plan simplificado',
    'settle.rawDebts': 'Deudas directas',
    'settle.transfersSaved': '{saved} transferencias menos ({raw} → {simplified})',
    'settle.allSettled': 'Todo liquidado — cero transferencias pendientes.',
    'settle.clickNodeHint': 'Haz clic en un miembro para resaltar sus transferencias.',
    'settle.owes': 'Debe',
    'settle.receives': 'Recibe',
    'settle.resetFilter': 'Restablecer',
    'activity.tabChat': 'Chat del viaje',
    'activity.tabAudit': 'Registro',
    'chat.title': 'Chat grupal del viaje',
    'chat.subtitle': 'Coordina planes, fija notas clave o puntos de encuentro.',
    'chat.placeholder': 'Escribe al grupo (ej. Nos vemos en el lobby a las 8:30)...',
    'chat.send': 'Enviar',
    'chat.pin': 'Fijar',
    'chat.unpin': 'Desfijar',
    'chat.pinnedBanner': 'Notas fijadas',
    'chat.empty': 'Aún no hay mensajes. Inicia la conversación del viaje.',
    'insights.title': 'Tendencias mensuales y avisos inteligentes',
    'insights.subtitle': 'Patrones de gasto entre todos tus viajes y grupos.',
    'insights.monthlyTrend': 'Tendencia mensual de gasto',
    'insights.nudges': 'Avisos de gasto',
    'insights.noData': 'Añade gastos en tus viajes para ver tendencias mensuales y avisos.',
    'templates.savedGroups': 'Plantillas de grupo guardadas',
    'templates.saveCurrentTrip': 'Guardar viaje actual como plantilla de grupo',
    'templates.seedRecurring': 'Incluir gastos recurrentes iniciales',
    'common.close': 'Cerrar',
    'common.cancel': 'Cancelar',
    'common.save': 'Guardar',
    'common.delete': 'Eliminar',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.en;

export function translate(
  language: SupportedLanguage,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const dict = TRANSLATIONS[language] ?? TRANSLATIONS.en;
  let template: string = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  if (vars) {
    for (const [varKey, value] of Object.entries(vars)) {
      template = template.replace(new RegExp(`\\{${varKey}\\}`, 'g'), String(value));
    }
  }
  return template;
}

export function formatLocalizedDate(
  isoDate: string,
  language: SupportedLanguage
): string {
  if (!isoDate) return '';
  const parsed = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  const locale = getLocaleForLanguage(language);
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(parsed);
  } catch {
    return isoDate;
  }
}
