import { describe, expect, it } from 'vitest'
import { affectingInjury, dailyValues, injuryPeriods, painJump, reentryShare, rehabAdvice, suggestExercises, topWeight, watchingInjury } from './core/injury'
import { buildAnalytics } from './core/analytics'
import { trainingSessionsOf } from './core/progression'
import type { Exercise, Injury, InjuryLog, Workout, WorkoutExercise, WorkoutSet } from './db'

const base = { user_id: 'u', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null }
const injury = (over: Partial<Injury> = {}): Injury => ({ id: 'inj', ...base, regions: ['chest'], side: 'right', started_on: '2026-11-26', resolved_on: null, status: 'active',
  pain_limit: 3, note: null, exercise_ids: ['press'], watch_exercise_ids: ['ohte'], rehab_exercise_ids: ['band'], ...over })
const log = (day: string, pain: number): InjuryLog => ({ id: day, ...base, injury_id: 'inj', logged_on: day, pain, rehab_exercise_ids: [], note: null })
const set = (weight: number, reps: number, pain: number | null = null, position = 1): WorkoutSet => ({ id: `s${weight}-${position}`, ...base, workout_exercise_id: 'we', position, set_type: 'working',
  weight, reps, reps_left: null, reps_right: null, rir: null, duration_s: null, distance_km: null, completed_at: '2026-12-01T10:00:00Z', pain })
const exercise = (id: string, primary: string[], secondary: string[] = [], parent: string | null = null): Exercise => ({ id, ...base, parent_id: parent, name: id, equipment: null,
  muscles_primary: parent ? null : primary, muscles_secondary: parent ? null : secondary, tracking_type: parent ? null : 'weight_reps', is_unilateral: parent ? null : false,
  weight_step: 10, default_rest_s: null, floor: null, seat: null, foot_position: null, setup_note: null, source_id: null, focus_muscles: null, focus_cue: null })

describe('injuries (decision 7 December 2026)', () => {
  it('finds affected exercises, also variants of an affected main exercise, and the ones with a hint', () => {
    const byId = new Map([exercise('press', ['chest']), exercise('press-v', [], [], 'press')].map((e) => [e.id, e]))
    expect(affectingInjury('press', [injury()])?.id).toBe('inj')
    expect(affectingInjury('press-v', [injury()], byId)?.id).toBe('inj')
    expect(affectingInjury('press', [injury({ status: 'resolved', resolved_on: '2026-12-10' })])).toBeUndefined()
    expect(watchingInjury('ohte', [injury()])?.id).toBe('inj')
  })

  it('suggests exercises by primary and secondary muscles', () => {
    const list = [exercise('press', ['chest'], ['triceps']), exercise('dip', ['triceps'], ['chest']), exercise('curl', ['biceps'])]
    expect(suggestExercises(['chest'], list)).toEqual({ primary: ['press'], secondary: ['dip'] })
  })

  it('flags a rise of 2 or more against the day before', () => {
    const values = dailyValues([log('2026-12-07', 4), log('2026-12-08', 6), log('2026-12-10', 9)], 'inj')
    expect(painJump(values, '2026-12-08')).toBe(true)
    expect(painJump(values, '2026-12-10')).toBe(false) // no value on the day before
  })

  it('starts rehab at 60 % of the last top set, by feel without one', () => {
    const start = rehabAdvice({ sessions: [], topBefore: 80, step: 10, painLimit: 3, values: [], today: '2026-12-08' })
    expect(start).toMatchObject({ step: 'start', weight: 50 })
    expect(rehabAdvice({ sessions: [], topBefore: null, step: 10, painLimit: 3, values: [], today: '2026-12-08' })).toMatchObject({ step: 'feel', weight: null, reps: 15 })
  })

  it('increases one step only with every pain within the limit and no rise the next day', () => {
    const sessions = [{ day: '2026-12-08', sets: [set(50, 10, 2, 1), set(50, 10, 3, 2)] }]
    const calm = [log('2026-12-08', 3), log('2026-12-09', 3)]
    expect(rehabAdvice({ sessions, topBefore: 80, step: 10, painLimit: 3, values: calm, today: '2026-12-10' })).toMatchObject({ step: 'increase', weight: 60 })
    expect(rehabAdvice({ sessions, topBefore: 80, step: 10, painLimit: 3, values: [log('2026-12-08', 3)], today: '2026-12-10' }).step).toBe('wait')
    const rose = [log('2026-12-08', 3), log('2026-12-09', 5)]
    expect(rehabAdvice({ sessions, topBefore: 80, step: 10, painLimit: 3, values: rose, today: '2026-12-10' })).toMatchObject({ step: 'back', weight: 40 })
    const over = [{ day: '2026-12-08', sets: [set(50, 10, 4)] }]
    expect(rehabAdvice({ sessions: over, topBefore: 80, step: 10, painLimit: 3, values: calm, today: '2026-12-10' })).toMatchObject({ step: 'back', weight: 40 })
  })

  it('re-enters at 60 % and 80 % for the first two normal workouts after resolving', () => {
    const done = injury({ status: 'resolved', resolved_on: '2026-12-20' })
    expect(reentryShare('press', [done], () => 0)).toBe(0.6)
    expect(reentryShare('press', [done], () => 1)).toBe(0.8)
    expect(reentryShare('press', [done], () => 2)).toBeNull()
    expect(reentryShare('press', [injury()], () => 0)).toBeNull()
  })

  it('shades open injuries until today', () => {
    expect(injuryPeriods([injury()], '2026-12-08')).toEqual([{ from: '2026-11-26', to: '2026-12-08', label: 'Chest · right' }])
  })

  it('takes the first heaviest work set as the top set', () => {
    expect(topWeight([set(80, 8, null, 1), set(70, 10, null, 2)])).toBe(80)
  })

  it('leaves rehab out of progression sessions and analytics', () => {
    const workout = (id: string, day: string): Workout => ({ id, ...base, template_id: null, template_name_snapshot: null, started_at: `${day}T10:00:00Z`, finished_at: `${day}T11:00:00Z`, note: null })
    const we = (id: string, workoutId: string, rehab: string | null): WorkoutExercise => ({ id, ...base, workout_id: workoutId, exercise_id: 'press', position: 1, rest_s: 120, comment: null, rehab_injury_id: rehab })
    const workouts = [workout('w1', '2026-11-20'), workout('w2', '2026-12-08')]
    const wes = [we('we1', 'w1', null), we('we2', 'w2', 'inj')]
    const sets = [{ ...set(80, 8), id: 'a', workout_exercise_id: 'we1' }, { ...set(50, 10, 2), id: 'b', workout_exercise_id: 'we2' }]
    expect(trainingSessionsOf('press', { workouts, wes, sets }, 2).map((s) => s.workout.id)).toEqual(['w1'])
    const data = buildAnalytics(workouts, wes, sets, [exercise('press', ['chest'])])
    expect(data.sets.map((x) => x.set.id)).toEqual(['a'])
  })
})
