/* אורך מרבי לשדות של שיעור חדש. אותם מספרים בטופס ובשרת.
   בלי תקרה, בקשה אחת עם טקסט ענק מייקרת כל קריאה למודל שהטקסט נשלח בה. */
export const LESSON_TITLE_MAX = 200
export const LESSON_CONTENT_MAX = 20000
export const LESSON_LENGTH_MAX = 20

export const TITLE_TOO_LONG = `שם השיעור ארוך מדי (עד ${LESSON_TITLE_MAX} תווים)`
export const CONTENT_TOO_LONG = `חומר הלימוד ארוך מדי (עד ${LESSON_CONTENT_MAX.toLocaleString('en-US')} תווים). קצרו אותו ונסו שוב.`
