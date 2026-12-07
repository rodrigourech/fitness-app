// Injuries and rehab without database access (shared by the app and the Food connector; decision 7 December 2026,
// claude/auftrag-verletzungen.md, migration 0070).
import type { Exercise, Injury, InjuryLog, WorkoutSet } from './rows.ts'
import { lowerWeight, nextWeight, shareOf, topIndex } from '../topset.ts'

/** Start of rehab: 60 % of the last top set before the injury; without history by feel with 15 light reps. */
export const REHAB_START_SHARE = 0.6
export const REHAB_FEEL_REPS = 15
/** Rise of the daily value against the day before that means the load was too high. */
export const PAIN_JUMP = 2
/** Re-entry after «Mark as resolved»: first workout 60 %, second 80 %, then normal progression. */
export const REENTRY_SHARES = [0.6, 0.8] as const

export const SIDE_LABEL = { left: 'left', right: 'right', both: 'both sides' } as const

export function isActive(i: Injury): boolean {
  return i.deleted_at === null && i.status === 'active'
}

function rootOf(exerciseId: string, byId?: Map<string, Exercise>): string | null {
  return byId?.get(exerciseId)?.parent_id ?? null
}

/** The active injury that affects an exercise (a variant is affected when its main exercise is), or undefined. */
export function affectingInjury(exerciseId: string, injuries: Injury[], byId?: Map<string, Exercise>): Injury | undefined {
  const root = rootOf(exerciseId, byId)
  return injuries.find((i) => isActive(i) && (i.exercise_ids.includes(exerciseId) || (root !== null && i.exercise_ids.includes(root))))
}

/** The active injury that lists an exercise with a hint only, or undefined. */
export function watchingInjury(exerciseId: string, injuries: Injury[], byId?: Map<string, Exercise>): Injury | undefined {
  const root = rootOf(exerciseId, byId)
  return injuries.find((i) => isActive(i) && (i.watch_exercise_ids.includes(exerciseId) || (root !== null && i.watch_exercise_ids.includes(root))))
}

/** The active injury whose rehab exercises include this exercise, or undefined. */
export function rehabOf(exerciseId: string, injuries: Injury[]): Injury | undefined {
  return injuries.find((i) => isActive(i) && i.rehab_exercise_ids.includes(exerciseId))
}

/**
 * Affected exercises suggested from the regions (decision 7 December 2026): main exercises with a region among the
 * primary muscles, and separately those with a region among the secondary muscles. Variants inherit from the main one.
 */
export function suggestExercises(regions: string[], exercises: Exercise[]): { primary: string[]; secondary: string[] } {
  const want = new Set(regions)
  const primary: string[] = []
  const secondary: string[] = []
  for (const e of exercises) {
    if (e.deleted_at !== null || e.parent_id !== null) continue
    if ((e.muscles_primary ?? []).some((m) => want.has(m))) primary.push(e.id)
    else if ((e.muscles_secondary ?? []).some((m) => want.has(m))) secondary.push(e.id)
  }
  return { primary, secondary }
}

/** Muscle keys of the exercise catalogue in use, for the region chips. */
export function regionsInUse(exercises: Exercise[]): string[] {
  const out = new Set<string>()
  for (const e of exercises) {
    if (e.deleted_at !== null) continue
    for (const m of [...(e.muscles_primary ?? []), ...(e.muscles_secondary ?? [])]) out.add(m)
  }
  return [...out].sort()
}

export function addDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)
}

/** Live daily values of an injury, oldest first, one per day (the newest row of a day wins). */
export function dailyValues(logs: InjuryLog[], injuryId: string): InjuryLog[] {
  const byDay = new Map<string, InjuryLog>()
  for (const l of logs) {
    if (l.deleted_at !== null || l.injury_id !== injuryId) continue
    const old = byDay.get(l.logged_on)
    if (!old || l.updated_at > old.updated_at) byDay.set(l.logged_on, l)
  }
  return [...byDay.values()].sort((a, b) => a.logged_on.localeCompare(b.logged_on))
}

/** Rise of a daily value against the day before (null without a value on the day before). */
export function painRise(values: InjuryLog[], day: string): number | null {
  const today = values.find((v) => v.logged_on === day)
  const before = values.find((v) => v.logged_on === addDay(day, -1))
  return today && before ? today.pain - before.pain : null
}

/** True when the daily value rose by 2 or more against the day before: the load of the day before was too high. */
export function painJump(values: InjuryLog[], day: string): boolean {
  const rise = painRise(values, day)
  return rise !== null && rise >= PAIN_JUMP
}

export interface RehabSession {
  /** Local day of the workout */
  day: string
  sets: WorkoutSet[]
}

export type RehabStep = 'start' | 'feel' | 'increase' | 'hold' | 'back' | 'wait'

export interface RehabAdvice {
  step: RehabStep
  /** Weight for every work set of the rehab exercise; null = by feel */
  weight: number | null
  /** Reps to aim for; 15 light reps by feel */
  reps: number | null
  /** Short English reason for the app */
  reason: string
}

function work(sets: WorkoutSet[]): WorkoutSet[] {
  return sets.filter((s) => s.deleted_at === null && s.set_type === 'working')
}

/** Weight of the top set of a normal performance: the first heaviest work set. */
export function topWeight(sets: WorkoutSet[]): number | null {
  const w = work(sets)
  const i = topIndex(w.map((s) => s.weight))
  return i === -1 ? null : w[i]!.weight
}

/**
 * Rehab progression (decision 7 December 2026). Rehab work sets all use one weight; per workout at most one step.
 *  - First rehab workout: 60 % of the last top set before the injury; without one by feel (15 light reps).
 *  - Increase by the smallest step only when every pain value of the last rehab workout was at most the pain limit
 *    and the daily value after it did not rise by 2 or more; back one step when a set was above the limit or the
 *    value rose by 2 or more; otherwise hold (also while the next daily value is still missing).
 */
export function rehabAdvice(input: {
  sessions: RehabSession[]
  topBefore: number | null
  step: number | null
  painLimit: number
  values: InjuryLog[]
  today: string
}): RehabAdvice {
  const { sessions, topBefore, step, painLimit, values, today } = input
  const last = sessions[0]
  if (!last) {
    if (topBefore === null || topBefore <= 0) return { step: 'feel', weight: null, reps: REHAB_FEEL_REPS, reason: 'By feel, 15 light reps (no top set before the injury)' }
    const kg = shareOf(topBefore, REHAB_START_SHARE, step).kg
    return { step: 'start', weight: kg, reps: null, reason: `60 % of the last top set (${topBefore} kg)` }
  }
  const sets = work(last.sets)
  const weight = Math.max(0, ...sets.map((s) => s.weight ?? 0)) || null
  const pains = sets.map((s) => s.pain ?? null)
  const over = pains.some((p) => p !== null && p > painLimit)
  const next = addDay(last.day, 1)
  const rose = painJump(values, next)
  if (weight === null) return { step: 'hold', weight: null, reps: REHAB_FEEL_REPS, reason: 'By feel as last time' }
  if (over || rose) {
    const kg = step ? lowerWeight(weight, step) : weight
    return { step: 'back', weight: kg, reps: null, reason: over ? `Pain above ${painLimit} last time` : 'Daily value rose by 2 or more after the last rehab' }
  }
  if (pains.some((p) => p === null)) return { step: 'hold', weight, reps: null, reason: 'Pain missing in a set last time' }
  if (next > today || !values.some((v) => v.logged_on === next)) return { step: 'wait', weight, reps: null, reason: 'Hold until the daily value after the last rehab is in' }
  if (!step) return { step: 'hold', weight, reps: null, reason: 'No weight step: hold' }
  return { step: 'increase', weight: nextWeight(weight, step), reps: null, reason: `Pain ≤ ${painLimit} and no rise: one step up` }
}

/**
 * Re-entry after an injury (decision 7 December 2026): the first normal workouts after «Mark as resolved» start at
 * 60 % and 80 % of the weight before the injury, then normal progression. Returns the share, or null.
 */
export function reentryShare(exerciseId: string, injuries: Injury[], normalDaysSince: (since: string) => number, byId?: Map<string, Exercise>): number | null {
  const root = rootOf(exerciseId, byId)
  const resolved = injuries
    .filter((i) => i.deleted_at === null && i.status === 'resolved' && i.resolved_on !== null
      && (i.exercise_ids.includes(exerciseId) || (root !== null && i.exercise_ids.includes(root))))
    .sort((a, b) => b.resolved_on!.localeCompare(a.resolved_on!))[0]
  if (!resolved) return null
  return REENTRY_SHARES[normalDaysSince(resolved.resolved_on!)] ?? null
}

/** Periods to shade in charts: start to end day, open injuries until today. */
export function injuryPeriods(injuries: Injury[], today: string): { from: string; to: string; label: string }[] {
  return injuries
    .filter((i) => i.deleted_at === null)
    .map((i) => ({ from: i.started_on, to: i.resolved_on ?? today, label: injuryTitle(i) }))
    .sort((a, b) => a.from.localeCompare(b.from))
}

export function regionLabel(key: string): string {
  const s = key.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** «Chest · right» */
export function injuryTitle(i: Pick<Injury, 'regions' | 'side'>): string {
  return `${i.regions.map(regionLabel).join(', ')} · ${SIDE_LABEL[i.side]}`
}
