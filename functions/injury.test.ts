import { describe, expect, it } from 'vitest'
import { callInjuryTool, injuryPlan, listInjuriesText, logPlan, upsertStatement, type InjuryData, type InjuryToken } from './injury.ts'
import type { TrainingData } from './training.ts'
import type { Exercise, Injury, InjuryLog, Workout, WorkoutExercise, WorkoutSet } from '../src/lib/core/rows.ts'

const U = 'u1'
const T0 = '2026-11-01T00:00:00.000Z'
const NOW = new Date('2026-12-09T08:00:00Z')
const base = { user_id: U, created_at: T0, updated_at: T0, deleted_at: null }
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const ex = (n: number, name: string, extra: Partial<Exercise> = {}): Exercise => ({ ...base, id: id(n), parent_id: null, name, equipment: 'plate_loaded', muscles_primary: ['chest'],
  muscles_secondary: ['triceps'], tracking_type: 'weight_reps', is_unilateral: false, weight_step: 10, default_rest_s: 120, floor: null, seat: null, foot_position: null, setup_note: null,
  source_id: null, focus_muscles: null, focus_cue: null, top_set: true, ...extra })
const PRESS = ex(1, 'Chest Press (Machine)')
const BAND = ex(2, 'Isometric Band Hold (Chest)', { tracking_type: 'duration', equipment: 'bodyweight', weight_step: null })
const w = (n: number, day: string): Workout => ({ ...base, id: id(n), template_id: null, template_name_snapshot: 'Full Body A', started_at: `${day}T09:00:00Z`, finished_at: `${day}T10:00:00Z`, note: null })
const we = (n: number, workout: Workout, rehab: string | null = null): WorkoutExercise => ({ ...base, id: id(n), workout_id: workout.id, exercise_id: PRESS.id, position: 1, rest_s: 120, comment: null, rehab_injury_id: rehab })
const set = (n: number, owner: WorkoutExercise, weight: number, reps: number, pain: number | null = null): WorkoutSet => ({ ...base, id: id(n), workout_exercise_id: owner.id, position: 1,
  set_type: 'working', weight, reps, reps_left: null, reps_right: null, rir: null, duration_s: null, distance_km: null, completed_at: T0, pain })

const INJ: Injury = { ...base, id: id(900), regions: ['chest'], side: 'right', started_on: '2026-11-26', resolved_on: null, status: 'active', pain_limit: 3, note: null,
  exercise_ids: [PRESS.id], watch_exercise_ids: [], rehab_exercise_ids: [BAND.id] }
const log = (n: number, day: string, pain: number): InjuryLog => ({ ...base, id: id(n), injury_id: INJ.id, logged_on: day, pain, rehab_exercise_ids: [BAND.id], note: null })

const W1 = w(10, '2026-11-20')
const W2 = w(11, '2026-12-07')
const WE1 = we(20, W1)
const WE2 = we(21, W2, INJ.id)
const D: TrainingData = { exercises: [PRESS, BAND], templates: [], tes: [], tsets: [], workouts: [W1, W2], wes: [WE1, WE2], sets: [set(30, WE1, 80, 8), set(31, WE2, 50, 10, 2)], weights: [], settings: new Map() }
const DATA: InjuryData = { injuries: [INJ], logs: [log(40, '2026-12-07', 4), log(41, '2026-12-08', 3)] }

describe('injury tools (decision 7 December 2026)', () => {
  it('lists the injury with daily values, rises and the rehab recommendation', () => {
    const text = listInjuriesText(D, DATA, NOW)
    expect(text).toContain('Chest rechts')
    expect(text).toContain('Tag 14')
    expect(text).toContain('08.12.2026 · 3/10 (-1)')
    expect(text).toContain('Chest Press (Machine): 60 kg für alle Arbeitssätze · increase')
    expect(text).toContain('Top Set vor der Verletzung 80 kg')
  })

  it('previews a daily value with the rise against the day before', () => {
    const plan = logPlan(D, DATA, { pain: 5 }, NOW)
    expect(plan.text).toContain('Schmerz 5/10 · Grenze 3/10 · über der Grenze')
    expect(plan.text).toContain('Gegenüber dem Vortag +2: Belastung am Vortag war zu hoch')
    expect(plan.row).toMatchObject({ injury_id: INJ.id, logged_on: '2026-12-09', pain: 5 })
    expect(() => logPlan(D, DATA, { pain: 11 }, NOW)).toThrow('pain')
  })

  it('resolves an injury and keeps the id of a new one between preview and confirm', () => {
    const done = injuryPlan(D, DATA, { id: INJ.id, resolve: true }, NOW)
    expect(done.row).toMatchObject({ status: 'resolved', resolved_on: '2026-12-09' })
    expect(done.text).toContain('Wiedereinstieg')
    const fresh = injuryPlan(D, DATA, { regions: ['triceps'], side: 'left', exercises: ['Chest Press'] }, NOW)
    const again = injuryPlan(D, DATA, fresh.args, NOW)
    expect(again.row!.id).toBe(fresh.row!.id)
    expect((again.row as Injury).exercise_ids).toEqual([PRESS.id])
  })

  it('writes only after a valid token of the same kind', async () => {
    const queries: string[] = []
    const sql = async (q: string) => { queries.push(q); return [] }
    const tokens = new Map<string, InjuryToken>()
    const ctx = { sql, user: U, now: NOW, training: async () => D, sign: async (p: InjuryToken) => { tokens.set('t', p); return 't' }, verify: async (t: string) => tokens.get(t) ?? null }
    // loadInjuries reads through sql: return the injury and logs as to_jsonb rows
    const rows = async (q: string) => { queries.push(q); return q.includes('injury_log t') ? DATA.logs.map((r) => ({ r })) : q.includes('public.injury t') ? DATA.injuries.map((r) => ({ r })) : [] }
    const preview = await callInjuryTool('preview_injury_log', { pain: 2 }, { ...ctx, sql: rows })
    expect(preview.text).toContain('preview_token: t')
    await expect(callInjuryTool('confirm_injury', { preview_token: 't' }, { ...ctx, sql: rows })).rejects.toThrow('Invalid')
    const saved = await callInjuryTool('confirm_injury_log', { preview_token: 't' }, { ...ctx, sql: rows })
    expect(saved.text).toContain('Gespeichert (Tageswert)')
    expect(queries.some((q) => q.startsWith('insert into public.injury_log'))).toBe(true)
  })

  it('builds an upsert with arrays in order', () => {
    const st = upsertStatement(injuryPlan(D, DATA, { id: INJ.id, pain_limit: 4 }, NOW), U, NOW.toISOString())
    expect(st.query).toContain('on conflict (id) do update')
    expect(st.params[2]).toBe('["chest"]')
    expect(st.params[7]).toBe(4)
  })
})
