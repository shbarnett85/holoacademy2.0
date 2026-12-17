import { useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import BrandLogo from '../../shared/ui/BrandLogo'
import { getMarketingConsent, setMarketingConsent, subscribeMarketingConsent } from '../../shared/lib/metaPixel'

export type LegalDocKind = 'privacy' | 'terms' | 'accessibility'

interface LegalSection {
  heading: string
  body: string[]
}

const DOCS: Record<LegalDocKind, { title: string; subtitle: string; updated: string; sections: LegalSection[] }> = {
  privacy: {
    title: 'מדיניות פרטיות',
    subtitle: 'כיצד HoloAcademy שומרת על פרטיות המורים, התלמידים ומוסדות החינוך',
    updated: 'עודכן לאחרונה: דצמבר 2026',
    sections: [
      {
        heading: '1. איזה מידע אנו אוספים',
        body: [
          'עבור מורים ואנשי צוות: שם, כתובת דוא"ל, מוסד חינוכי (אם שויך), והשיעורים שנוצרו או נשמרו בספרייה האישית.',
          'עבור תלמידים: שם תצוגה כיתתי כפי שהוזן על-ידי המורה, שיוך לכיתה, ותוצאות התקדמות בשיעורים לצורך משוב פדגוגי למורה בלבד. איננו אוספים כתובות דוא"ל, מספרי טלפון או פרטים מזהים רגישים של קטינים.',
        ],
      },
      {
        heading: '2. פרטיות קטינים וללא פרסומות',
        body: [
          'HoloAcademy מיועדת לשימוש חינוכי בלבד. במסכי התלמידים ובנגן השיעורים (/class, /join, /student, /play) איננו מציגים פרסומות ואיננו טוענים שום פיקסל או כלי מעקב פרסומי. איננו מוכרים מידע אישי ואיננו משתמשים בתוצאות תלמידים לאימון מודלי בינה מלאכותית חיצוניים.',
          'בעמודי השיווק וההרשמה למורים בוגרים בלבד, עשויות להיטען עוגיות מדידת פרסום (Meta Pixel) אך ורק לאחר אישור מפורש של המשתמש בבאנר ההסכמה. ניתן לשנות או לבטל את ההסכמה בכל עת בתחתית עמוד זה.',
        ],
      },
      {
        heading: '3. ספקי תשתית ועיבוד מידע',
        body: [
          'המערכת פועלת על תשתיות ענן מאובטחות (Supabase, Railway, Cloudinary) ומשתמשת בממשקי בינה מלאכותית (Google Gemini, Together AI) ליצירת תכני שיעורים, איורים וקריינות — ללא העברת פרטים מזהים אישיים של תלמידים לספקי ה-AI.',
        ],
      },
      {
        heading: '4. מחיקה, עיון וייצוא מידע',
        body: [
          'מורים, הורים (באמצעות בית הספר) ומנהלים רשאים לבקש עיון, ייצוא או מחיקה מלאה של חשבון או נתוני תלמיד בכל עת באמצעות פנייה לכתובת support@holoacademy.ai. הבקשה מטופלת תוך 14 ימי עסקים.',
        ],
      },
    ],
  },
  terms: {
    title: 'תנאי שימוש',
    subtitle: 'כללי השימוש בפלטפורמת HoloAcademy למורים, תלמידים ומוסדות חינוך',
    updated: 'עודכן לאחרונה: דצמבר 2026',
    sections: [
      {
        heading: '1. מהות השירות',
        body: [
          'HoloAcademy היא פלטפורמה חינוכית ליצירה והפעלה של שיעורים אינטראקטיביים. השירות מיועד לשימוש חינוכי והוראתי בידי מורים, מוסדות חינוך ותלמידים במסגרת לימודית.',
        ],
      },
      {
        heading: '2. אחריות לתוכן שנוצר בעזרת בינה מלאכותית',
        body: [
          'השיעורים, השאלות והאיורים נוצרים בעזרת כלי בינה מלאכותית ועוברים בקרות בטיחות ודיוק אוטומטיות. למרות זאת, האחריות הסופית לבדיקת התאמת השיעור לתוכנית הלימודים ולכיתה לפני שליחה לתלמידים חלה על המורה.',
        ],
      },
      {
        heading: '3. קניין רוחני ושימוש הוגן',
        body: [
          'המורה רשאי להשתמש בכל שיעור שיצר לצורכי הוראה בכיתותיו. שיעורים שפורסמו לספרייה הציבורית זמינים לשכפול ולהוראה בידי מורים אחרים במערכת. חל איסור על שימוש אוטומטי מסיבי (scraping/bots) או ניסיון לעקוף מגבלות שימוש ואבטחה.',
        ],
      },
      {
        heading: '4. מנויים וביטולים',
        body: [
          'תנאי המנוי, תקופת הניסיון ומדיניות הביטול מוצגים בבירור בעמוד המנוי לפני ביצוע תשלום. ניתן לבטל מנוי חודשי בכל עת לפני מועד החידוש הבא, ולקבל תמיכה בכתובת support@holoacademy.ai.',
        ],
      },
    ],
  },
  accessibility: {
    title: 'הצהרת נגישות',
    subtitle: 'מחויבות HoloAcademy לנגישות דיגיטלית לכל התלמידים והמורים',
    updated: 'עודכן לאחרונה: דצמבר 2026',
    sections: [
      {
        heading: '1. תקן הנגישות',
        body: [
          'אנו פועלים להתאמת האתר והמערכת להנחיות הנגישות לתכני אינטרנט WCAG 2.1 ברמה AA ולתקנות שוויון זכויות לאנשים עם מוגבלות (התאמות נגישות לשירות), התשע"ג-2013.',
        ],
      },
      {
        heading: '2. התאמות שבוצעו במערכת',
        body: [
          'ניגודיות צבעים גבוהה בטקסטים ובכפתורים, תמיכה בניווט מקלדת בסיסי, קריינות עברית מובנית לשיעורים עבור תלמידים צעירים ומתקשים בקריאה, ותמיכה בניקוד מותאם לגיל.',
        ],
      },
      {
        heading: '3. דיווח על תקלת נגישות ויצירת קשר',
        body: [
          'אנו ממשיכים לשפר את הנגישות באופן שוטף (כולל הרחבת תמיכה בקוראי מסך וחלופות הקשה בכל סוגי האתגרים). נתקלתם בקושי נגישות? כתבו לנו לכתובת support@holoacademy.ai ונטפל בפנייה בהקדם האפשרי.',
        ],
      },
    ],
  },
}

const TABS: { kind: LegalDocKind; path: string; label: string }[] = [
  { kind: 'privacy', path: '/privacy', label: 'מדיניות פרטיות' },
  { kind: 'terms', path: '/terms', label: 'תנאי שימוש' },
  { kind: 'accessibility', path: '/accessibility', label: 'הצהרת נגישות' },
]

export default function LegalPage({ kind }: { kind: LegalDocKind }) {
  const doc = DOCS[kind]
  const consent = useSyncExternalStore(subscribeMarketingConsent, getMarketingConsent, () => null)

  return (
    <div
      dir="rtl"
      style={{
        minHeight: '100vh',
        background: 'var(--page-background)',
        color: 'var(--color-ink)',
        fontFamily: 'var(--font-body)',
        padding: '32px 20px 64px',
      }}
    >
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 16,
            marginBottom: 28,
            paddingBottom: 18,
            borderBottom: '1px solid var(--color-line)',
          }}
        >
          <Link to="/" aria-label="חזרה לעמוד הבית" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <BrandLogo height={34} />
          </Link>
          <Link
            to="/"
            className="holo-button"
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              fontSize: 14,
              fontWeight: 700,
              textDecoration: 'none',
              background: 'var(--color-surface)',
              color: 'var(--color-ink)',
            }}
          >
            ← חזרה לעמוד הבית
          </Link>
        </header>

        <nav aria-label="מסמכים משפטיים" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
          {TABS.map((t) => {
            const active = t.kind === kind
            return (
              <Link
                key={t.kind}
                to={t.path}
                aria-current={active ? 'page' : undefined}
                style={{
                  padding: '8px 16px',
                  borderRadius: 999,
                  fontSize: 14,
                  fontWeight: 700,
                  textDecoration: 'none',
                  border: active ? '1.5px solid var(--color-machine-deep)' : '1px solid var(--color-line-strong)',
                  background: active ? 'var(--color-machine-tint)' : 'var(--color-surface)',
                  color: active ? 'var(--color-machine-deep)' : 'var(--color-muted)',
                }}
              >
                {t.label}
              </Link>
            )
          })}
        </nav>

        <main
          style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-line)',
            borderRadius: 20,
            padding: '32px 28px',
          }}
        >
          <h1
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 28,
              fontWeight: 800,
              margin: '0 0 8px',
              color: 'var(--color-ink)',
            }}
          >
            {doc.title}
          </h1>
          <p style={{ margin: '0 0 6px', fontSize: 16, color: 'var(--color-muted)', lineHeight: 1.6 }}>
            {doc.subtitle}
          </p>
          <p style={{ margin: '0 0 28px', fontSize: 13, color: 'var(--color-muted)' }}>{doc.updated}</p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {doc.sections.map((s) => (
              <section key={s.heading}>
                <h2
                  style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: 18,
                    fontWeight: 700,
                    margin: '0 0 8px',
                    color: 'var(--color-machine-deep)',
                  }}
                >
                  {s.heading}
                </h2>
                {s.body.map((p, idx) => (
                  <p key={idx} style={{ margin: '0 0 8px', fontSize: 15, lineHeight: 1.75, color: 'var(--color-ink)' }}>
                    {p}
                  </p>
                ))}
              </section>
            ))}
          </div>

          {kind === 'privacy' && (
            <div
              style={{
                marginTop: 28,
                paddingTop: 20,
                borderTop: '1px solid var(--color-line)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <span style={{ fontSize: 14, color: 'var(--color-muted)' }}>
                העדפת עוגיות מדידה (מורים/מבקרים):{' '}
                <strong style={{ color: 'var(--color-ink)' }}>
                  {consent === 'granted' ? 'מאושר' : consent === 'denied' ? 'הכרחיות בלבד' : 'טרם נבחר (כבוי)'}
                </strong>
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setMarketingConsent('denied')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: 'var(--color-surface)',
                    color: 'var(--color-ink)',
                    border: '1px solid var(--color-line-strong)',
                  }}
                >
                  הכרחיות בלבד
                </button>
                <button
                  type="button"
                  onClick={() => setMarketingConsent('granted')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: 'var(--color-machine-deep)',
                    color: 'var(--color-surface)',
                    border: '1px solid var(--color-machine-deep)',
                  }}
                >
                  אישור עוגיות מדידה
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
