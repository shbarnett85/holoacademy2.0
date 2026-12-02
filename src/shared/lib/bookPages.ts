/* הספרייה ההולוגרפית: התלמיד רואה "עמוד" (בקוד ובמסד: scene).
   מספר העמוד הוא המקום של העמוד בספר (1 = העמוד הראשון), ולא כמה עמודים כבר נקראו: בספר עם צומת
   הקריאה קופצת בין עמודים, והמספר נשאר של העמוד עצמו. אותו חישוב ב-HUD ("עמוד 3 מתוך 6") ובסימנייה שבמדף ("עמוד 3"). */
export function pageNumberOf(scenes: readonly { id: string }[] | null | undefined, sceneId: string | null | undefined): number | null {
  if (!scenes?.length || !sceneId) return null
  const i = scenes.findIndex((s) => s.id === sceneId)
  return i >= 0 ? i + 1 : null
}

/* הסימנייה של שיעור שנעצר באמצע: העמוד שבו נמצאת הקריאה הפתוחה האחרונה. המקום השמור (sessions.current_scene_id: נשמר
   בכל מעבר עמוד וביציאה מאמצע שיעור, וממנו השיעור ממשיך) קודם; בלעדיו, הדופק החי (sessions.live.sceneId).
   בלי קריאה פתוחה, בלי אף אחד מהם או עם עמוד שלא קיים בספר: אין מספר (במדף מוצג "בקריאה" בלי עמוד). */
export interface OpenReading { completed_at?: string | null; last_seen_at?: string | null; started_at?: string | null; current_scene_id?: string | null; live?: { sceneId?: unknown } | null }
export const readingSceneId = (s: OpenReading): string | null =>
  s.current_scene_id || (typeof s.live?.sceneId === 'string' ? s.live.sceneId : null)
/* הקריאה הפתוחה האחרונה (בלי completed_at), לפי הדופק האחרון ואז לפי ההתחלה */
export function latestOpenReading<T extends OpenReading>(sessions: readonly T[]): T | null {
  const when = (s: OpenReading) => String(s.last_seen_at ?? s.started_at ?? '')
  return sessions.filter((s) => !s.completed_at).sort((a, b) => when(b).localeCompare(when(a)))[0] ?? null
}
export function bookmarkPage(scenes: readonly { id: string }[] | null | undefined, sessions: readonly OpenReading[]): number | null {
  const open = sessions.filter((s) => !s.completed_at && readingSceneId(s))
  const latest = latestOpenReading(open)
  return latest ? pageNumberOf(scenes, readingSceneId(latest)) : null
}

/* "המשך" (לבקשת המשתמש: יציאה מאמצע שיעור לא סוגרת אותו): המקום השמור של הקריאה הפתוחה האחרונה, כשהוא אחרי מסך
   הפתיחה. רק current_scene_id, כי ממנו השיעור באמת ממשיך (POST /sessions/start), יחד עם התיק והעמודים שנקראו */
export function resumePoint(scenes: readonly { id: string; imageUrl?: string | null }[] | null | undefined, entrySceneId: string | null | undefined, sessions: readonly OpenReading[]): { sceneId: string; page: number | null; imageUrl: string | null } | null {
  const id = latestOpenReading(sessions)?.current_scene_id
  if (!id || id === entrySceneId) return null
  const scene = scenes?.find((s) => s.id === id)
  return scene ? { sceneId: id, page: pageNumberOf(scenes, id), imageUrl: scene.imageUrl ?? null } : null
}

/* פס ההתקדמות ב-HUD: מקטע לכל עמוד בספר, לפי סדר העמודים. read = עמוד שכבר נפתח, current = העמוד שקוראים עכשיו */
export type PageMark = 'read' | 'current' | 'unread'
export function pageMarks(scenes: readonly { id: string }[] | null | undefined, visited: readonly string[], currentId: string | null | undefined): PageMark[] {
  const seen = new Set(visited)
  return (scenes ?? []).map((s) => (s.id === currentId ? 'current' : seen.has(s.id) ? 'read' : 'unread'))
}
