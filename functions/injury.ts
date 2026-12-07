// Injury tools of the Food connector (decision 7 December 2026, claude/auftrag-verletzungen.md, migration 0070).
// list_injuries reads; preview_injury / confirm_injury and preview_injury_log / confirm_injury_log write only after the
// user confirmed the unchanged preview, like the plan tools. Rehab advice comes from the same pure functions as the app.

import type { Injury, InjuryLog, InjurySide } from '../src/lib/core/rows.ts'
import { addDay, dailyValues, daysBetween, injuryTitle, isActive, painRise, PAIN_JUMP, regionLabel, rehabAdvice, topWeight, type RehabSession } from '../src/lib/core/injury.ts'
import { displayName, effective } from '../src/lib/core/exercise.ts'
import { findExercise, normalizeRow, zurichDate, type Sql, type TrainingData } from './training.ts'

type Args = Record<string, unknown>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const SIDES: InjurySide[] = ['left', 'right', 'both']
const SIDE_DE: Record<InjurySide, string> = { left: 'links', right: 'rechts', both: 'beidseitig' }

export const INJURY_INSTRUCTIONS = `Injuries: list_injuries shows active and resolved injuries with daily pain values, affected exercises and the rehab recommendation as in the app. Rehab sets never count for progression, records or volume. Create, change or resolve an injury with preview_injury, log a daily pain value (0 to 10, at the first hold of the rehab exercise) with preview_injury_log; show the preview unchanged and store only after an explicit «ja» with confirm_injury or confirm_injury_log.`

export interface InjuryData {
  injuries: Injury[]
  logs: InjuryLog[]
}

export async function loadInjuries(sql: Sql, user: string): Promise<InjuryData> {
  const read = async <T>(table: 'injury' | 'injury_log'): Promise<T[]> =>
    (await sql(`select to_jsonb(t) as r from public.${table} t where t.user_id = $1 and t.deleted_at is null`, [user])).map((x) => normalizeRow<T>(x.r))
  const [injuries, logs] = await Promise.all([read<Injury>('injury'), read<InjuryLog>('injury_log')])
  // Dates come as YYYY-MM-DD from to_jsonb; arrays as JSON arrays
  return { injuries, logs }
}

function dateDe(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
}

function titleDe(i: Pick<Injury, 'regions' | 'side'>): string {
  return `${i.regions.map(regionLabel).join(', ')} ${SIDE_DE[i.side]}`
}

function names(ids: string[], d: TrainingData): string {
  const byId = new Map(d.exercises.map((e) => [e.id, e]))
  return ids.map((id) => { const e = byId.get(id); return e ? displayName(e, byId) : id }).join(', ') || '–'
}

/** Rehab recommendation of an affected exercise, as in the app (lib/injury.ts rehabState). */
export function rehabFor(d: TrainingData, injury: Injury, logs: InjuryLog[], exerciseId: string, today: string) {
  const byId = new Map(d.exercises.map((e) => [e.id, e]))
  const ex = byId.get(exerciseId)
  if (!ex) return null
  const byWorkout = new Map(d.workouts.map((w) => [w.id, w]))
  const perf = d.wes
    .filter((we) => we.exercise_id === exerciseId && !we.skipped_at)
    .flatMap((we) => {
      const w = byWorkout.get(we.workout_id)
      const sets = d.sets.filter((s) => s.workout_exercise_id === we.id && s.set_type === 'working').sort((a, b) => a.position - b.position)
      return w && w.finished_at && sets.length ? [{ we, day: zurichDate(w.started_at), started: w.started_at, sets }] : []
    })
    .sort((a, b) => b.started.localeCompare(a.started))
  const sessions: RehabSession[] = perf.filter((p) => p.we.rehab_injury_id === injury.id).map((p) => ({ day: p.day, sets: p.sets }))
  const before = perf.find((p) => !p.we.rehab_injury_id && p.day < injury.started_on)
  const topBefore = before ? topWeight(before.sets) : null
  const advice = rehabAdvice({ sessions, topBefore, step: effective(ex, byId).weightStep, painLimit: injury.pain_limit, values: dailyValues(logs, injury.id), today })
  return { advice, topBefore, sessions: sessions.length }
}

export function listInjuriesText(d: TrainingData, data: InjuryData, now: Date, includeResolved = true): string {
  const today = zurichDate(now.toISOString())
  const list = data.injuries.filter((i) => includeResolved || isActive(i)).sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.started_on.localeCompare(a.started_on))
  if (!list.length) return 'Keine Verletzungen erfasst.'
  return list.map((i) => {
    const values = dailyValues(data.logs, i.id)
    const end = i.resolved_on ?? today
    const head = `${titleDe(i)} (id ${i.id}) · ${isActive(i) ? 'aktiv' : `abgeschlossen am ${dateDe(i.resolved_on!)}`} · seit ${dateDe(i.started_on)}, Tag ${daysBetween(i.started_on, end) + 1} · Schmerzgrenze ${i.pain_limit}/10`
    const lines = [head]
    if (i.note) lines.push(`Notiz: ${i.note}`)
    lines.push(`Betroffen (beim Start übersprungen, nur als Reha): ${names(i.exercise_ids, d)}`)
    if (i.watch_exercise_ids.length) lines.push(`Mit Hinweis: ${names(i.watch_exercise_ids, d)}`)
    if (i.rehab_exercise_ids.length) lines.push(`Reha-Übungen: ${names(i.rehab_exercise_ids, d)}`)
    if (values.length) {
      lines.push(`Tageswerte (Schmerz beim ersten Halten; Anstieg ≥ ${PAIN_JUMP} gegenüber dem Vortag = Belastung am Vortag zu hoch):`)
      for (const v of values.slice(-21)) {
        const rise = painRise(values, v.logged_on)
        lines.push(`  ${dateDe(v.logged_on)} · ${v.pain}/10${rise !== null ? ` (${rise > 0 ? '+' : ''}${rise}${rise >= PAIN_JUMP ? ', zu hoch' : ''})` : ''}${v.pain > i.pain_limit ? ' · über der Grenze' : ''}${v.note ? ` · ${v.note}` : ''}`)
      }
    } else lines.push('Noch kein Tageswert.')
    if (isActive(i)) {
      lines.push('Reha-Empfehlung pro betroffener Übung (wie in der App):')
      for (const id of i.exercise_ids) {
        const r = rehabFor(d, i, data.logs, id, today)
        if (!r) continue
        const a = r.advice
        lines.push(`  ${names([id], d)}: ${a.weight !== null ? `${a.weight} kg für alle Arbeitssätze` : `nach Gefühl, ${a.reps} leichte Wdh`} · ${a.step} · ${a.reason}${r.topBefore !== null ? ` · Top Set vor der Verletzung ${r.topBefore} kg` : ''} · ${r.sessions} Reha-Trainings`)
      }
    }
    return lines.join('\n')
  }).join('\n\n')
}

// --- writes ------------------------------------------------------------------------------------------------

function day(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string' || !ISO_DAY.test(v)) throw new Error(`${name} must be YYYY-MM-DD.`)
  return v
}

function exerciseIds(v: unknown, d: TrainingData, name: string): string[] | undefined {
  if (v === undefined) return undefined
  if (!Array.isArray(v)) throw new Error(`${name} must be a list of exercise ids or names.`)
  return [...new Set(v.map((x) => findExercise(d, String(x)).id))]
}

function pickInjury(data: InjuryData, id: unknown): Injury {
  if (typeof id === 'string' && id) {
    if (!UUID.test(id)) throw new Error('Invalid injury id.')
    const i = data.injuries.find((x) => x.id === id)
    if (!i) throw new Error('Injury not found; call list_injuries.')
    return i
  }
  const active = data.injuries.filter(isActive)
  if (active.length === 1) return active[0]!
  throw new Error(active.length ? 'Several active injuries; pass injury_id from list_injuries.' : 'No active injury; pass injury_id or create one with preview_injury.')
}

export interface InjuryPlan {
  text: string
  row: Injury | InjuryLog | null
  table: 'injury' | 'injury_log'
  fp: string
  args: Args
}

/** New or changed injury (or «Mark as resolved» with resolve, reopen with reopen). */
export function injuryPlan(d: TrainingData, data: InjuryData, a: Args, now: Date): InjuryPlan {
  const today = zurichDate(now.toISOString())
  const old = typeof a.id === 'string' && a.id ? pickInjury(data, a.id) : undefined
  const regions = a.regions === undefined ? old?.regions : Array.isArray(a.regions) ? a.regions.map((r) => String(r).trim().toLowerCase().replace(/\s+/g, '_')).filter(Boolean) : null
  if (!regions || !regions.length || regions.length > 10) throw new Error('regions: one to ten muscle keys (e.g. chest, triceps, front_delts).')
  const side = (a.side ?? old?.side) as InjurySide | undefined
  if (!side || !SIDES.includes(side)) throw new Error('side: left, right or both.')
  const started = day(a.started_on, 'started_on') ?? old?.started_on ?? today
  const limit = a.pain_limit === undefined ? old?.pain_limit ?? 3 : Number(a.pain_limit)
  if (!Number.isInteger(limit) || limit < 0 || limit > 10) throw new Error('pain_limit: whole number 0 to 10.')
  const note = a.note === undefined ? old?.note ?? null : (String(a.note ?? '').trim() || null)
  const exercises = exerciseIds(a.exercises, d, 'exercises') ?? old?.exercise_ids ?? []
  const watch = (exerciseIds(a.watch_exercises, d, 'watch_exercises') ?? old?.watch_exercise_ids ?? []).filter((id) => !exercises.includes(id))
  const rehab = exerciseIds(a.rehab_exercises, d, 'rehab_exercises') ?? old?.rehab_exercise_ids ?? []
  let status = old?.status ?? 'active'
  let resolved = old?.resolved_on ?? null
  if (a.resolve === true) { status = 'resolved'; resolved = day(a.resolved_on, 'resolved_on') ?? today }
  if (a.reopen === true) { status = 'active'; resolved = null }
  if (resolved && resolved < started) throw new Error('resolved_on lies before started_on.')
  const ts = now.toISOString()
  const row: Injury = {
    id: old?.id ?? (typeof a.new_id === 'string' && UUID.test(a.new_id) ? a.new_id : crypto.randomUUID()), user_id: old?.user_id ?? '', created_at: old?.created_at ?? ts, updated_at: ts, deleted_at: null,
    regions, side, started_on: started, resolved_on: resolved, status, pain_limit: limit, note, exercise_ids: exercises, watch_exercise_ids: watch, rehab_exercise_ids: rehab,
  }
  const same = old && JSON.stringify({ ...old, updated_at: '' }) === JSON.stringify({ ...row, updated_at: '' })
  const lines = [
    `${old ? (a.resolve === true ? 'Verletzung abschliessen' : a.reopen === true ? 'Verletzung wieder öffnen' : 'Verletzung ändern') : 'Neue Verletzung'}: ${titleDe(row)}`,
    `Beginn ${dateDe(row.started_on)}${row.resolved_on ? ` · abgeschlossen ${dateDe(row.resolved_on)}` : ' · aktiv'} · Schmerzgrenze ${row.pain_limit}/10`,
    `Betroffen (beim Start übersprungen, nur als Reha): ${names(row.exercise_ids, d)}`,
    `Mit Hinweis: ${names(row.watch_exercise_ids, d)}`,
    `Reha-Übungen: ${names(row.rehab_exercise_ids, d)}`,
    ...(row.note ? [`Notiz: ${row.note}`] : []),
    ...(a.resolve === true ? ['Danach Wiedereinstieg: die ersten zwei Trainings jeder betroffenen Übung mit 60 % und 80 % des Gewichts vor der Verletzung.'] : []),
  ]
  return { text: same ? 'Keine Änderung.' : lines.join('\n'), row: same ? null : row, table: 'injury', fp: old ? `${old.id}@${old.updated_at}` : 'new', args: old ? a : { ...a, new_id: row.id } }
}

/** Daily pain value of an injury (one per day; a second value replaces the first). */
export function logPlan(d: TrainingData, data: InjuryData, a: Args, now: Date): InjuryPlan {
  const injury = pickInjury(data, a.injury_id)
  const today = zurichDate(now.toISOString())
  const on = day(a.date, 'date') ?? today
  if (on > today) throw new Error('date lies in the future.')
  const pain = Number(a.pain)
  if (!Number.isInteger(pain) || pain < 0 || pain > 10) throw new Error('pain: whole number 0 to 10.')
  const rehab = a.rehab_done === false ? [] : exerciseIds(a.rehab_exercises, d, 'rehab_exercises') ?? injury.rehab_exercise_ids
  const values = dailyValues(data.logs, injury.id)
  const old = values.find((v) => v.logged_on === on)
  const note = a.note === undefined ? old?.note ?? null : (String(a.note ?? '').trim() || null)
  const ts = now.toISOString()
  const row: InjuryLog = { id: old?.id ?? crypto.randomUUID(), user_id: old?.user_id ?? '', created_at: old?.created_at ?? ts, updated_at: ts, deleted_at: null,
    injury_id: injury.id, logged_on: on, pain, rehab_exercise_ids: rehab, note }
  const before = values.find((v) => v.logged_on === addDay(on, -1))
  const rise = before ? pain - before.pain : null
  const lines = [
    `Tageswert ${titleDe(injury)} · ${dateDe(on)}${old ? ` (ersetzt ${old.pain}/10)` : ''}`,
    `Schmerz ${pain}/10 · Grenze ${injury.pain_limit}/10${pain > injury.pain_limit ? ' · über der Grenze' : ''}`,
    rise === null ? 'Kein Wert am Vortag.' : `Gegenüber dem Vortag ${rise > 0 ? '+' : ''}${rise}${rise >= PAIN_JUMP ? ': Belastung am Vortag war zu hoch' : ''}`,
    `Reha gemacht: ${names(rehab, d)}`,
    ...(note ? [`Notiz: ${note}`] : []),
  ]
  return { text: lines.join('\n'), row, table: 'injury_log', fp: old ? `${old.id}@${old.updated_at}` : `new:${injury.id}:${on}`, args: { ...a, injury_id: injury.id, date: on } }
}

/** Upsert of one row; arrays as JSON, timestamps from the confirmation. */
export function upsertStatement(plan: InjuryPlan, user: string, ts: string): { query: string; params: unknown[] } {
  const r = plan.row!
  const arr = (v: string, cast: 'text' | 'uuid') => `array(select x::${cast} from jsonb_array_elements_text(${v}::jsonb) with ordinality t(x, i) order by i)`
  if (plan.table === 'injury') {
    const i = r as Injury
    return {
      query: `insert into public.injury as t (id, user_id, regions, side, started_on, resolved_on, status, pain_limit, note, exercise_ids, watch_exercise_ids, rehab_exercise_ids, created_at, updated_at)
values ($1::uuid, $2, ${arr('$3', 'text')}, $4, $5::date, $6::date, $7, $8::smallint, $9, ${arr('$10', 'uuid')}, ${arr('$11', 'uuid')}, ${arr('$12', 'uuid')}, $13::timestamptz, $13::timestamptz)
on conflict (id) do update set regions = excluded.regions, side = excluded.side, started_on = excluded.started_on, resolved_on = excluded.resolved_on, status = excluded.status,
  pain_limit = excluded.pain_limit, note = excluded.note, exercise_ids = excluded.exercise_ids, watch_exercise_ids = excluded.watch_exercise_ids, rehab_exercise_ids = excluded.rehab_exercise_ids,
  updated_at = greatest(excluded.updated_at, t.updated_at + interval '1 ms')
where t.user_id = excluded.user_id
returning id`,
      params: [i.id, user, JSON.stringify(i.regions), i.side, i.started_on, i.resolved_on, i.status, i.pain_limit, i.note, JSON.stringify(i.exercise_ids), JSON.stringify(i.watch_exercise_ids), JSON.stringify(i.rehab_exercise_ids), ts],
    }
  }
  const l = r as InjuryLog
  return {
    query: `insert into public.injury_log as t (id, user_id, injury_id, logged_on, pain, rehab_exercise_ids, note, created_at, updated_at)
values ($1::uuid, $2, $3::uuid, $4::date, $5::smallint, ${arr('$6', 'uuid')}, $7, $8::timestamptz, $8::timestamptz)
on conflict (id) do update set pain = excluded.pain, rehab_exercise_ids = excluded.rehab_exercise_ids, note = excluded.note,
  updated_at = greatest(excluded.updated_at, t.updated_at + interval '1 ms')
where t.user_id = excluded.user_id
returning id`,
    params: [l.id, user, l.injury_id, l.logged_on, l.pain, JSON.stringify(l.rehab_exercise_ids), l.note, ts],
  }
}

// --- tools ---------------------------------------------------------------------------------------------------

const tokenOnly = { type: 'object', properties: { preview_token: { type: 'string' } }, required: ['preview_token'] } as const
const idList = (what: string) => ({ type: 'array', items: { type: 'string' }, description: `${what}: exercise ids or names (complete list; omitted = unchanged)` })

export const INJURY_TOOLS = [
  {
    name: 'list_injuries', description: 'Read only. Injuries (active first): region, side, start, pain limit, affected exercises, rehab exercises, daily pain values with rises, and the rehab recommendation per affected exercise as in the app.',
    inputSchema: { type: 'object', properties: { include_resolved: { type: 'boolean', description: 'Also resolved injuries (default true)' } } },
  },
  {
    name: 'preview_injury',
    description: 'Preview of a new or changed injury, or of «Mark as resolved» (resolve) or reopening it (reopen). Nothing is stored; show the text unchanged and call confirm_injury after an explicit «ja». Affected exercises start skipped in workouts and count only as rehab.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Injury id to change (from list_injuries); omit for a new one' },
        regions: { type: 'array', items: { type: 'string' }, description: 'Muscle keys as in the exercises, e.g. chest, triceps, front_delts' },
        side: { type: 'string', enum: SIDES },
        started_on: { type: 'string', description: 'YYYY-MM-DD, default today' },
        pain_limit: { type: 'integer', minimum: 0, maximum: 10, description: 'Default 3' },
        note: { type: 'string', description: 'German' },
        exercises: idList('Affected exercises'),
        watch_exercises: idList('Exercises with a hint only'),
        rehab_exercises: idList('Rehab exercises (logged daily)'),
        resolve: { type: 'boolean', description: 'Mark as resolved' },
        resolved_on: { type: 'string', description: 'YYYY-MM-DD with resolve, default today' },
        reopen: { type: 'boolean' },
      },
    },
  },
  { name: 'confirm_injury', description: 'Stores a previewed injury change after the user confirmed it.', inputSchema: tokenOnly },
  {
    name: 'preview_injury_log',
    description: 'Preview of the daily pain value 0 to 10 of an injury (at the first hold of the rehab exercise). Nothing is stored; show the text unchanged and call confirm_injury_log after an explicit «ja». A second value on the same day replaces the first.',
    inputSchema: {
      type: 'object',
      properties: {
        injury_id: { type: 'string', description: 'Default the only active injury' },
        date: { type: 'string', description: 'YYYY-MM-DD, default today (Zurich)' },
        pain: { type: 'integer', minimum: 0, maximum: 10 },
        rehab_done: { type: 'boolean', description: 'false when the rehab exercise was not done (default true)' },
        rehab_exercises: idList('Rehab exercises done (default all of the injury)'),
        note: { type: 'string' },
      },
      required: ['pain'],
    },
  },
  { name: 'confirm_injury_log', description: 'Stores a previewed daily pain value after the user confirmed it.', inputSchema: tokenOnly },
] as const

export const INJURY_TOOL_NAMES: ReadonlySet<string> = new Set(INJURY_TOOLS.map((t) => t.name))

export interface InjuryToken {
  createdAt: number
  kind: 'injury'
  tool: 'injury' | 'log'
  args: Args
  fp: string
}

export interface InjuryCtx {
  sql: Sql
  user: string
  now: Date
  training: () => Promise<TrainingData>
  sign: (p: InjuryToken) => Promise<string>
  verify: (token: string) => Promise<InjuryToken | null>
}

export async function callInjuryTool(name: string, args: Args, ctx: InjuryCtx): Promise<{ text: string }> {
  const [d, data] = await Promise.all([ctx.training(), loadInjuries(ctx.sql, ctx.user)])
  if (name === 'list_injuries') return { text: listInjuriesText(d, data, ctx.now, args.include_resolved !== false) }
  const tool: InjuryToken['tool'] = name.endsWith('injury_log') ? 'log' : 'injury'
  const build = tool === 'log' ? logPlan : injuryPlan
  if (name.startsWith('preview_')) {
    const plan = build(d, data, args, ctx.now)
    if (!plan.row) return { text: plan.text }
    const token = await ctx.sign({ createdAt: ctx.now.getTime(), kind: 'injury', tool, args: plan.args, fp: plan.fp })
    return { text: `${plan.text}\n\npreview_token: ${token}` }
  }
  const again = tool === 'log' ? 'preview_injury_log' : 'preview_injury'
  const p = await ctx.verify(String(args.preview_token ?? ''))
  if (!p || p.kind !== 'injury' || p.tool !== tool) throw new Error(`Invalid or expired preview; call ${again} again.`)
  const plan = build(d, data, p.args, ctx.now)
  if (!plan.row) return { text: 'Bereits gespeichert.' }
  if (plan.fp !== p.fp) throw new Error(`Changed in the app since the preview; call ${again} again and show the new preview.`)
  const st = upsertStatement(plan, ctx.user, ctx.now.toISOString())
  await ctx.sql(st.query, st.params)
  return { text: `Gespeichert (${tool === 'log' ? 'Tageswert' : 'Verletzung'}). Die App übernimmt es beim nächsten Sync (App öffnen oder herunterziehen).` }
}

export { injuryTitle }
