// Injuries in the app (decision 7 December 2026, migration 0070): capture, daily value, rehab in workouts.
import { db, type Exercise, type Injury, type InjuryLog, type WorkoutExercise, type WorkoutSet } from './db'
import { saveRows } from './sync'
import { dayKey } from './core/analytics'
import { effective } from './core/exercise'
import { dailyValues, isActive, rehabAdvice, topWeight, type RehabAdvice, type RehabSession } from './core/injury'

export * from './core/injury'

const now = () => new Date().toISOString()

/** Live injuries, active first, then the newest. */
export async function loadInjuries(): Promise<Injury[]> {
  const all = (await db.injury.toArray()).filter((i) => i.deleted_at === null)
  return all.sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.started_on.localeCompare(a.started_on))
}

export async function activeInjuries(): Promise<Injury[]> {
  return (await loadInjuries()).filter(isActive)
}

export async function injuryValues(injuryId: string): Promise<InjuryLog[]> {
  return dailyValues(await db.injury_log.where('injury_id').equals(injuryId).toArray(), injuryId)
}

export type InjuryInput = Pick<Injury, 'regions' | 'side' | 'started_on' | 'pain_limit' | 'note' | 'exercise_ids' | 'watch_exercise_ids' | 'rehab_exercise_ids'>

/** Creates or changes an injury. */
export async function saveInjury(userId: string, input: InjuryInput, existing?: Injury): Promise<Injury> {
  const ts = now()
  const row: Injury = existing
    ? { ...existing, ...input }
    : { id: crypto.randomUUID(), user_id: userId, status: 'active', resolved_on: null, created_at: ts, updated_at: ts, deleted_at: null, ...input }
  await saveRows('injury', [row])
  return row
}

/** «Mark as resolved»: end date, badges disappear, re-entry starts (decision 7 December 2026). */
export async function resolveInjury(injury: Injury, day: string): Promise<void> {
  const current = (await db.injury.get(injury.id)) ?? injury
  await saveRows('injury', [{ ...current, status: 'resolved', resolved_on: day < current.started_on ? current.started_on : day }])
}

export async function reopenInjury(injury: Injury): Promise<void> {
  const current = (await db.injury.get(injury.id)) ?? injury
  await saveRows('injury', [{ ...current, status: 'active', resolved_on: null }])
}

export async function deleteInjury(injury: Injury): Promise<void> {
  const current = (await db.injury.get(injury.id)) ?? injury
  await saveRows('injury', [{ ...current, deleted_at: now() }])
}

/** Saves the daily value of a day (one row per injury and day; a second save changes it). */
export async function saveDailyValue(injury: Injury, day: string, pain: number, rehabIds: string[], note: string | null = null): Promise<void> {
  const existing = (await injuryValues(injury.id)).find((v) => v.logged_on === day)
  const ts = now()
  const row: InjuryLog = existing
    ? { ...existing, pain, rehab_exercise_ids: rehabIds, note: note ?? existing.note }
    : { id: crypto.randomUUID(), user_id: injury.user_id, injury_id: injury.id, logged_on: day, pain, rehab_exercise_ids: rehabIds, note, created_at: ts, updated_at: ts, deleted_at: null }
  await saveRows('injury_log', [row])
}

export async function deleteDailyValue(log: InjuryLog): Promise<void> {
  await saveRows('injury_log', [{ ...log, deleted_at: now() }])
}

interface Performance {
  day: string
  started: string
  we: WorkoutExercise
  sets: WorkoutSet[]
}

/** Finished performances of an exercise with their sets, newest first (deleted and skipped ones left out). */
async function performances(exerciseId: string, excludeWorkoutId?: string): Promise<Performance[]> {
  const wes = (await db.workout_exercise.where('exercise_id').equals(exerciseId).toArray())
    .filter((we) => we.deleted_at === null && !we.skipped_at && we.workout_id !== excludeWorkoutId)
  const workouts = await db.workout.bulkGet(wes.map((we) => we.workout_id))
  const out: Performance[] = []
  for (const [i, we] of wes.entries()) {
    const w = workouts[i]
    if (!w || w.deleted_at !== null || w.finished_at === null) continue
    const sets = (await db.workout_set.where('workout_exercise_id').equals(we.id).toArray()).filter((s) => s.deleted_at === null && s.set_type === 'working')
    if (!sets.length) continue
    out.push({ day: dayKey(new Date(w.started_at)), started: w.started_at, we, sets: sets.sort((a, b) => a.position - b.position) })
  }
  return out.sort((a, b) => b.started.localeCompare(a.started))
}

export interface RehabState {
  advice: RehabAdvice
  sessions: RehabSession[]
  topBefore: number | null
}

/** Current rehab recommendation of an exercise for an injury (decision 7 December 2026). */
export async function rehabState(exercise: Exercise, injury: Injury, byId: Map<string, Exercise>, today: string, excludeWorkoutId?: string): Promise<RehabState> {
  const all = await performances(exercise.id, excludeWorkoutId)
  const sessions = all.filter((p) => p.we.rehab_injury_id === injury.id).map((p) => ({ day: p.day, sets: p.sets }))
  const before = all.find((p) => !p.we.rehab_injury_id && p.day < injury.started_on)
  const topBefore = before ? topWeight(before.sets) : null
  const values = await injuryValues(injury.id)
  const advice = rehabAdvice({ sessions, topBefore, step: effective(exercise, byId).weightStep, painLimit: injury.pain_limit, values, today })
  return { advice, sessions, topBefore }
}

/** Normal (non-rehab) performances of an exercise since a day, for the re-entry after an injury. */
export async function normalCountSince(exerciseId: string, since: string, excludeWorkoutId?: string): Promise<number> {
  return (await performances(exerciseId, excludeWorkoutId)).filter((p) => !p.we.rehab_injury_id && p.day >= since).length
}

/**
 * Brings an exercise skipped because of an injury back as rehab (decision 7 December 2026): no warm-up, every work set at
 * the rehab weight (by feel: empty with 15 reps as hint), pain per set mandatory.
 */
export async function doAsRehab(we: WorkoutExercise, injury: Injury): Promise<void> {
  const current = (await db.workout_exercise.get(we.id)) ?? we
  const byId = new Map((await db.exercise.toArray()).map((e) => [e.id, e]))
  const ex = byId.get(current.exercise_id)
  if (!ex) throw new Error('Exercise not found')
  const { advice } = await rehabState(ex, injury, byId, dayKey(new Date()), current.workout_id)
  const sets = (await db.workout_set.where('workout_exercise_id').equals(current.id).toArray()).filter((s) => s.deleted_at === null)
  const ts = now()
  const changed: WorkoutSet[] = sets.map((s) => s.set_type === 'warmup'
    ? { ...s, deleted_at: ts }
    : { ...s, weight: advice.weight, reps: null, reps_left: null, reps_right: null, pain: null, completed_at: null })
  await saveRows('workout_exercise', [{ ...current, skipped_at: null, skip_reason: null, rehab_injury_id: injury.id, warm_up: false,
    target_reps: advice.reps ?? current.target_reps }])
  if (changed.length) await saveRows('workout_set', changed)
}

/** Back to skipped (rehab not done after all), only while no set is done. */
export async function skipForInjury(we: WorkoutExercise): Promise<void> {
  const current = (await db.workout_exercise.get(we.id)) ?? we
  const sets = await db.workout_set.where('workout_exercise_id').equals(we.id).toArray()
  if (sets.some((s) => s.deleted_at === null && s.completed_at !== null)) throw new Error('Some sets are already done.')
  await saveRows('workout_exercise', [{ ...current, skipped_at: now(), skip_reason: 'injury', rehab_injury_id: null }])
}

/** Pain values of the rehab sets of an injury per day, for the chart of the injury page. */
export async function rehabPainByDay(injury: Injury): Promise<{ day: string; max: number; exercise: string }[]> {
  const wes = (await db.workout_exercise.toArray()).filter((we) => we.deleted_at === null && we.rehab_injury_id === injury.id && !we.skipped_at)
  const workouts = new Map((await db.workout.bulkGet([...new Set(wes.map((we) => we.workout_id))])).filter((w) => w && w.deleted_at === null && w.finished_at !== null).map((w) => [w!.id, w!]))
  const exercises = new Map((await db.exercise.toArray()).map((e) => [e.id, e]))
  const out: { day: string; max: number; exercise: string }[] = []
  for (const we of wes) {
    const w = workouts.get(we.workout_id)
    if (!w) continue
    const pains = (await db.workout_set.where('workout_exercise_id').equals(we.id).toArray())
      .filter((s) => s.deleted_at === null && s.set_type === 'working' && s.pain != null).map((s) => s.pain!)
    if (pains.length) out.push({ day: dayKey(new Date(w.started_at)), max: Math.max(...pains), exercise: exercises.get(we.exercise_id)?.name ?? 'Exercise' })
  }
  return out.sort((a, b) => a.day.localeCompare(b.day))
}

/**
 * After finishing a workout: the first pain value of a rehab exercise of an active injury (e.g. the band hold) becomes
 * the daily value of that day, unless one is already there (decision 7 December 2026: value at the first hold).
 */
export async function dailyValuesFromWorkout(workoutId: string): Promise<void> {
  const w = await db.workout.get(workoutId)
  if (!w || w.deleted_at !== null) return
  const injuries = await activeInjuries()
  if (!injuries.length) return
  const day = dayKey(new Date(w.started_at))
  const wes = (await db.workout_exercise.where('workout_id').equals(workoutId).toArray()).filter((we) => we.deleted_at === null && !we.skipped_at)
  for (const injury of injuries) {
    const mine = wes.filter((we) => injury.rehab_exercise_ids.includes(we.exercise_id)).sort((a, b) => a.position - b.position)
    if (!mine.length) continue
    const values = await injuryValues(injury.id)
    if (values.some((v) => v.logged_on === day)) continue
    let first: number | null = null
    for (const we of mine) {
      const sets = (await db.workout_set.where('workout_exercise_id').equals(we.id).toArray())
        .filter((s) => s.deleted_at === null && s.set_type === 'working' && s.pain != null).sort((a, b) => a.position - b.position)
      if (sets[0]) { first = sets[0].pain!; break }
    }
    if (first !== null) await saveDailyValue(injury, day, first, mine.map((we) => we.exercise_id))
  }
}
