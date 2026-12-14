import type { HubInfo, JunctionInfo } from '../../../src/shared/lib/branchRules.js'
export type { HubInfo } from '../../../src/shared/lib/branchRules.js'

/* ולידציה תכנותית של מבנה מפתחות ודלתות בקווסט:
   - בדיוק N מפתחות ייחודיים (collectableItem) ובדיוק N דלתות נעולות (requiredItemIds)
   - כל דלת נעולה דורשת **מפתח אחד בלבד** (requiredItemIds.length === 1) — אסור דלת שדורשת יותר ממפתח אחד
   - התאמה חד-חד-ערכית (1:1) בין המפתחות לדלתות
   - שער נעול יושב בסצנת מכשול ייעודית — לעולם לא על סצנת Hub עם 2+ בחירות פתוחות
   - פתירות מלאה (סימולציית BFS): מנקודת הפתיחה אפשר לאסוף את כל N המפתחות, לפתוח את כל N הדלתות ולהגיע לסצנת השיא ללא מבוי סתום */

interface NavChoice {
  id: string
  text: string
  nextSceneId?: string | null
  requiredItemIds?: string[]
  unlockText?: string
}

interface SceneNode {
  id: string
  title: string
  requiresItemId?: string | null
  collectableItem?: { id: string; name: string }
  choices?: NavChoice[]
  nextSceneId?: string | null
}

export interface HubValidationResult {
  ok: boolean
  errors: string[]
  hub?: HubInfo
}

function openChoicesOf(scene: SceneNode): NavChoice[] {
  return (scene.choices ?? []).filter((c) => !(c.requiredItemIds?.length ?? 0))
}

function lockedChoicesOf(scene: SceneNode): NavChoice[] {
  return (scene.choices ?? []).filter((c) => (c.requiredItemIds?.length ?? 0) > 0)
}

/* סימולציית נגישות מלאה (BFS עם איסוף מפתחות): מתחיל מ-entrySceneId בלי מפתחות,
   אוסף כל collectableItem בסצנה נגישה, ופותח כל דלת שהמפתח היחיד שלה כבר בתיק. */
function simulateReachability(
  gameData: { scenes: SceneNode[]; entrySceneId: string },
  sceneById: Map<string, SceneNode>,
): { reachableScenes: Set<string>; collectedKeys: Set<string>; unlockedChoiceIds: Set<string> } {
  const reachableScenes = new Set<string>()
  const collectedKeys = new Set<string>()
  const unlockedChoiceIds = new Set<string>()

  const start = sceneById.has(gameData.entrySceneId)
    ? gameData.entrySceneId
    : gameData.scenes[0]?.id
  if (!start) return { reachableScenes, collectedKeys, unlockedChoiceIds }

  reachableScenes.add(start)
  let changed = true
  while (changed) {
    changed = false
    for (const sid of [...reachableScenes]) {
      const s = sceneById.get(sid)
      if (!s) continue
      if (s.collectableItem?.id && !collectedKeys.has(s.collectableItem.id)) {
        collectedKeys.add(s.collectableItem.id)
        changed = true
      }
      if (s.nextSceneId && sceneById.has(s.nextSceneId) && !reachableScenes.has(s.nextSceneId)) {
        reachableScenes.add(s.nextSceneId)
        changed = true
      }
      for (const c of s.choices ?? []) {
        const req = c.requiredItemIds ?? []
        if (req.length === 0) {
          if (c.nextSceneId && sceneById.has(c.nextSceneId) && !reachableScenes.has(c.nextSceneId)) {
            reachableScenes.add(c.nextSceneId)
            changed = true
          }
        } else if (req.every((k) => collectedKeys.has(k))) {
          if (!unlockedChoiceIds.has(c.id)) {
            unlockedChoiceIds.add(c.id)
            changed = true
          }
          if (c.nextSceneId && sceneById.has(c.nextSceneId) && !reachableScenes.has(c.nextSceneId)) {
            reachableScenes.add(c.nextSceneId)
            changed = true
          }
        }
      }
    }
  }

  return { reachableScenes, collectedKeys, unlockedChoiceIds }
}

/**
 * בדיקת מבנה מפתחות ודלתות (יחס 1:1 קשיח):
 * - בדיוק expectedKeys מפתחות ייחודיים ובדיוק expectedKeys דלתות נעולות
 * - כל דלת דורשת בדיוק מפתח אחד (requiredItemIds.length === 1)
 * - התאמה 1:1 בין מפתחות לדלתות (אין מפתח מיותר ואין שתי דלתות על אותו מפתח)
 * - שער נעול יושב בסצנת מכשול נפרדת (לא על סצנת Hub עם 2+ בחירות פתוחות)
 * - מ-entrySceneId ניתן לאסוף את כל המפתחות, לפתוח את כל הדלתות ולהגיע לסצנת שיא
 */
export function validateHubStructure(
  gameData: { scenes: SceneNode[]; entrySceneId: string },
  expectedKeys: number,
): HubValidationResult {
  const errors: string[] = []
  const sceneById = new Map(gameData.scenes.map((s) => [s.id, s]))

  const allKeyIds = gameData.scenes
    .filter((s) => s.collectableItem)
    .map((s) => s.collectableItem!.id)
  const uniqueKeyIds = new Set(allKeyIds)
  if (allKeyIds.length !== expectedKeys) errors.push('מספר המפתחות אינו תואם לבקשה')
  if (uniqueKeyIds.size !== allKeyIds.length) {
    errors.push('נמצאו שני מפתחות עם אותו מזהה (id) — לכל מפתח חייב להיות מזהה ייחודי')
  }

  /* כל הבחירות הנעולות בקווסט */
  const lockedScenes = gameData.scenes.filter((s) => lockedChoicesOf(s).length > 0)
  const allLockedChoices = lockedScenes.flatMap((s) =>
    lockedChoicesOf(s).map((c) => ({ scene: s, choice: c })),
  )

  if (allLockedChoices.length === 0) {
    errors.push(
      `לא נמצאה אף דלת נעולה (requiredItemIds) — נדרשות בדיוק ${expectedKeys} דלתות נעולות, אחת לכל מפתח`,
    )
    return { ok: false, errors }
  }

  /* איסור מוחלט: דלת שדורשת יותר ממפתח אחד */
  for (const { scene, choice } of allLockedChoices) {
    const reqCount = choice.requiredItemIds?.length ?? 0
    if (reqCount > 1) {
      errors.push(
        `הדלת "${choice.text}" בסצנה "${scene.title}" דורשת ${reqCount} מפתחות (${choice.requiredItemIds!.join(', ')}) — אסור! כל דלת חייבת לדרוש מפתח אחד בלבד`,
      )
    }
  }

  /* מספר הדלתות חייב להיות זהה למספר המפתחות */
  if (allLockedChoices.length !== expectedKeys) {
    errors.push(
      `מספר הדלתות הנעולות (${allLockedChoices.length}) אינו זהה למספר המפתחות (${expectedKeys}) — נדרשות בדיוק ${expectedKeys} דלתות נעולות (דלת אחת לכל מפתח)`,
    )
  }

  /* איסור: בחירה נעולה על סצנת Hub (סצנה עם 2+ בחירות פתוחות) */
  for (const s of lockedScenes) {
    if (openChoicesOf(s).length >= 2) {
      errors.push(
        `הדלת הנעולה "${lockedChoicesOf(s)[0].text}" יושבת על סצנת צומת/Hub ("${s.title}") — העבר אותה לסצנת מכשול ייעודית ונפרדת`,
      )
    }
    if (lockedChoicesOf(s).length > 1) {
      errors.push(
        `בסצנת המכשול "${s.title}" יש ${lockedChoicesOf(s).length} דלתות נעולות — כל דלת נעולה חייבת סצנת מכשול ייעודית משלה`,
      )
    }
  }

  /* התאמה חד-חד-ערכית 1:1 בין מפתחות לדלתות */
  const doorByKey = new Map<string, string>()
  for (const { scene, choice } of allLockedChoices) {
    const req = choice.requiredItemIds ?? []
    if (req.length !== 1) continue
    const keyId = req[0]
    if (!uniqueKeyIds.has(keyId)) {
      errors.push(
        `הדלת "${choice.text}" בסצנה "${scene.title}" דורשת מפתח לא קיים ("${keyId}")`,
      )
      continue
    }
    if (doorByKey.has(keyId)) {
      errors.push(
        `המפתח "${keyId}" נדרש בשתי דלתות שונות ("${doorByKey.get(keyId)}" ו-"${choice.text}") — כל מפתח פותח דלת אחת בלבד`,
      )
    } else {
      doorByKey.set(keyId, choice.text)
    }
  }
  for (const keyId of uniqueKeyIds) {
    if (!doorByKey.has(keyId)) {
      errors.push(
        `המפתח "${keyId}" אינו פותח אף דלת נעולה — חייבת להיות דלת אחת ייחודית לכל מפתח`,
      )
    }
  }

  /* אימות יעד של כל דלת נעולה */
  for (const { scene, choice } of allLockedChoices) {
    if (!choice.nextSceneId || !sceneById.has(choice.nextSceneId)) {
      errors.push(
        `הדלת הנעולה "${choice.text}" בסצנה "${scene.title}" אינה מובילה לסצנה קיימת (nextSceneId חסר או שגוי)`,
      )
    }
  }

  /* סימולציית פתירות מלאה (BFS): אין מבוי סתום או נעילה מעגלית */
  const sim = simulateReachability(gameData, sceneById)
  for (const keyId of uniqueKeyIds) {
    if (!sim.collectedKeys.has(keyId)) {
      errors.push(
        `המפתח "${keyId}" אינו נגיש מהפתיחה (נעילה מעגלית או מסלול מנותק) — ודא שכל מפתח נאסף לפני הדלת שדורשת אותו`,
      )
    }
  }
  for (const { scene, choice } of allLockedChoices) {
    if (!sim.unlockedChoiceIds.has(choice.id)) {
      errors.push(
        `לא ניתן לפתוח את הדלת "${choice.text}" בסצנה "${scene.title}" במהלך המשחק — בדוק את סדר הנגישות של המפתחות`,
      )
    }
  }

  /* בדיקה שסצנת שיא (ללא nextSceneId וללא choices) נגישה אחרי פתיחת הדלתות */
  const hasReachableClimax = [...sim.reachableScenes].some((sid) => {
    const s = sceneById.get(sid)
    return !!s && !s.nextSceneId && !(s.choices?.length)
  })
  if (!hasReachableClimax) {
    errors.push(
      'לא נמצאה סצנת שיא נגישה בסוף המסע (סצנה ללא nextSceneId וללא choices שאליה מובילה הדלת האחרונה)',
    )
  }

  if (errors.length) return { ok: false, errors }
  try {
    const sections = inspectSections(gameData, sceneById)
    if (!sections.length) return { ok: false, errors: ['חסר צומת בשיעור עם מפתחות'] }
    return { ok: true, errors, hub: { ...sections[0], sections } }
  } catch (e) {
    return { ok: false, errors: [e instanceof Error ? e.message : 'מבנה מסלולים לא תקין'] }
  }
}

/** Walk the only legal progression through each section, independently of the
 * order of the buttons or scenes. The first trip earns a key and loops back.
 * Every other trip must cross its own door. All but the exit earn the next
 * key and loop back to this same junction. Every page belongs to one trip. */
function inspectSections(data: { scenes: SceneNode[]; entrySceneId: string }, byId: Map<string, SceneNode>): JunctionInfo[] {
  const used = new Set<string>()
  const locks = new Set<string>()
  const sections: JunctionInfo[] = []
  const isHub = (s: SceneNode) => openChoicesOf(s).length >= 2
  const nextOf = (s: SceneNode) => s.nextSceneId || s.choices?.[0]?.nextSceneId
  function take(id?: string | null): SceneNode {
    const s = id && byId.get(id)
    if (!s || used.has(s.id)) throw new Error(`קישור חסר או מסלול חוזר ללא מוצא ליד ${id ?? 'סוף השיעור'}`)
    used.add(s.id)
    if (s.requiresItemId || (s.nextSceneId && s.choices?.length) || s.choices?.some(c => !c.nextSceneId))
      throw new Error(`קישור דו־משמעי או סיום מוקדם בעמוד ${s.title}`)
    return s
  }
  if (byId.size !== data.scenes.length) throw new Error('מזהי הסצנות חייבים להיות ייחודיים')
  let cursor = take(data.entrySceneId)
  for (;;) {
    while (!isHub(cursor)) {
      if (cursor.collectableItem || lockedChoicesOf(cursor).length)
        throw new Error(`מפתח או דלת מחוץ למקטע בעמוד ${cursor.title}`)
      if (!nextOf(cursor)) {
        if (used.size !== data.scenes.length || cursor.id !== data.scenes.at(-1)?.id)
          throw new Error('מסלול הסיום מדלג על תחנות או מסתיים לפני הסצנה האחרונה')
        return sections
      }
      cursor = take(nextOf(cursor))
    }
    const hub = cursor
    if (hub.collectableItem || lockedChoicesOf(hub).length) throw new Error('צומת חייב להכיל רק בחירות פתוחות')
    const paths = openChoicesOf(hub).map(choice => {
      const first = take(choice.nextSceneId)
      const door = lockedChoicesOf(first)[0]
      return { choice, first, door, titles: [first.title], keyId: null as string | null }
    })
    const doors = paths.filter(p => p.door)
    const free = paths.filter(p => !p.door)
    if (free.length !== 1)
      throw new Error(`בצומת ${hub.title} יש ${paths.length} בחירות. נדרשות ${doors.length + 1} (מספר המפתחות במקטע ועוד אחת)`)
    for (const { first, door } of doors) {
      if (first.collectableItem || first.choices?.length !== 2 || openChoicesOf(first)[0]?.nextSceneId !== hub.id
          || !door.id || locks.has(door.id))
        throw new Error(`הדלת ${first.title} דורשת מזהה ייחודי וחזרה לצומת ${hub.title}`)
      locks.add(door.id)
    }
    let path = free[0]
    let page = path.first
    const remaining = new Set(doors)
    while (remaining.size) {
      // A leg may have linear reading pages before its key.
      while (!page.collectableItem) {
        if (isHub(page) || lockedChoicesOf(page).length) throw new Error(`חסר מפתח במקטע ${hub.title}`)
        page = take(nextOf(page))
        path.titles.push(page.title)
      }
      if (isHub(page) || lockedChoicesOf(page).length || nextOf(page) !== hub.id)
        throw new Error(`לאחר איסוף המפתח ב־${page.title} יש לחזור לצומת ${hub.title}`)
      const key = page.collectableItem.id
      path.keyId = key
      const match = [...remaining].find(p => p.door.requiredItemIds?.[0] === key)
      if (!match) throw new Error(`המפתח ${key} אינו פותח דלת במקטע ${hub.title}`)
      remaining.delete(match)
      path = match
      page = take(path.door.nextSceneId)
      if (remaining.size) path.titles.push(page.title)
    }
    sections.push({
      hubSceneId: hub.id, hubTitle: hub.title, lockedChoiceText: path.choice.text,
      paths: paths.map(p => ({ entryChoiceText: p.choice.text, sceneTitles: p.titles, keyId: p.keyId })),
    })
    cursor = page
  }
}
