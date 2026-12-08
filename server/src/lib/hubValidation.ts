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
  collectableItem?: { id: string; name: string }
  choices?: NavChoice[]
  nextSceneId?: string | null
}

export interface HubInfo {
  hubSceneId: string
  hubTitle: string
  paths: { entryChoiceText: string; sceneTitles: string[]; keyId: string | null }[]
  lockedChoiceText: string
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

  /* איתור ה-Hub המרכזי לדיווח HubInfo (הסצנה עם הכי הרבה בחירות פתוחות) */
  const hubCandidates = gameData.scenes
    .filter((s) => openChoicesOf(s).length >= 2 && lockedChoicesOf(s).length === 0)
    .sort((a, b) => openChoicesOf(b).length - openChoicesOf(a).length)
  const hub = hubCandidates[0]
  if (!hub) {
    errors.push(
      `לא נמצאה סצנת צומת (Hub) עם בחירות פתוחות שמחברת בין מסלולי המפתחות לדלתות הנעולות`,
    )
    return { ok: false, errors }
  }

  const paths: HubInfo['paths'] = openChoicesOf(hub).map((c) => {
    const target = c.nextSceneId ? sceneById.get(c.nextSceneId) : undefined
    return {
      entryChoiceText: c.text,
      sceneTitles: target ? [target.title] : [],
      keyId: target?.collectableItem?.id ?? null,
    }
  })

  const hubInfo: HubInfo = {
    hubSceneId: hub.id,
    hubTitle: hub.title,
    paths,
    lockedChoiceText: allLockedChoices.map(({ choice }) => choice.text).join(' · '),
  }

  return { ok: errors.length === 0, errors, hub: hubInfo }
}
