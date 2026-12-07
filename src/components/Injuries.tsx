import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import Sheet from './Sheet'
import { LineChart } from './Charts'
import { todayLocal } from '../lib/body'
import { db, displayName, type Exercise, type Injury, type InjurySide } from '../lib/db'
import {
  daysBetween,
  deleteInjury,
  injuryTitle,
  injuryValues,
  isActive,
  loadInjuries,
  painJump,
  painRise,
  regionLabel,
  regionsInUse,
  rehabPainByDay,
  rehabState,
  reopenInjury,
  resolveInjury,
  saveDailyValue,
  saveInjury,
  suggestExercises,
  SIDE_LABEL,
  PAIN_JUMP,
  type InjuryInput,
} from '../lib/injury'
import { displayWeight } from '../lib/topset'

// Injuries (decision 7 December 2026, claude/auftrag-verletzungen.md): Body › Injuries, the daily value on Home and the
// injury page with the pain course, rehab recommendation per affected exercise and «Mark as resolved».

const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const longDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const day = (d: string) => new Date(`${d}T12:00:00`)
const label = 'text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400'
const chipBase = 'rounded-full border px-2.5 py-1 text-xs'
const chipOn = 'border-accent bg-accent-soft font-semibold text-accent-ink'
const chipOff = 'border-zinc-200 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300'

function useExercises() {
  return useLiveQuery(async () => {
    const all = await db.exercise.toArray()
    return { all: all.filter((e) => e.deleted_at === null), byId: new Map(all.map((e) => [e.id, e])) }
  }, [])
}

const nameOf = (id: string, byId: Map<string, Exercise>) => {
  const e = byId.get(id)
  return e ? displayName(e, byId) : 'Unknown exercise'
}

// --- pain scale ------------------------------------------------------------------------------------------

/** Pain 0 to 10 as chips: green up to the limit, red above (decision 7 December 2026). */
export function PainScale({ value, limit, onChange }: { value: number | null; limit: number; onChange: (v: number) => void }) {
  return (
    <div role="radiogroup" aria-label="Pain 0 to 10" className="grid grid-cols-11 gap-1">
      {Array.from({ length: 11 }, (_, i) => {
        const on = value === i
        const tone = on
          ? i > limit ? 'border-red-500 bg-red-500 text-white' : 'border-emerald-600 bg-emerald-600 text-white'
          : i > limit ? 'border-red-200 text-red-700 dark:border-red-900 dark:text-red-300' : 'border-emerald-200 text-emerald-800 dark:border-emerald-900 dark:text-emerald-300'
        return (
          <button key={i} role="radio" aria-checked={on} aria-label={`Pain ${i}`} onClick={() => onChange(i)}
            className={`flex h-9 items-center justify-center rounded-lg border text-sm font-semibold tabular-nums ${tone}`}>{i}</button>
        )
      })}
    </div>
  )
}

// --- Home --------------------------------------------------------------------------------------------------

/** Daily value of every active injury on Home: pain at the first hold and the rehab exercises done today. */
export function InjuryHomeCards({ onOpen }: { onOpen: (injuryId: string) => void }) {
  const today = todayLocal()
  const data = useLiveQuery(async () => {
    const injuries = (await loadInjuries()).filter(isActive)
    return Promise.all(injuries.map(async (i) => ({ injury: i, values: await injuryValues(i.id) })))
  }, [today])
  const ex = useExercises()
  if (!data?.length || !ex) return null
  return <>{data.map(({ injury, values }) => <InjuryHomeCard key={injury.id} injury={injury} values={values} today={today} byId={ex.byId} onOpen={() => onOpen(injury.id)} />)}</>
}

function InjuryHomeCard({ injury, values, today, byId, onOpen }: { injury: Injury; values: Awaited<ReturnType<typeof injuryValues>>; today: string; byId: Map<string, Exercise>; onOpen: () => void }) {
  const saved = values.find((v) => v.logged_on === today)
  const [pain, setPain] = useState<number | null>(saved?.pain ?? null)
  const [done, setDone] = useState<string[]>(saved?.rehab_exercise_ids ?? [])
  const [busy, setBusy] = useState(false)
  const dirty = pain !== null && (pain !== saved?.pain || done.join() !== (saved?.rehab_exercise_ids ?? []).join())
  const rise = painRise(values, today)
  return (
    <section className="card p-4" aria-label={`Injury ${injuryTitle(injury)}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={label}>Injury · day {daysBetween(injury.started_on, today) + 1}</span>
        <button onClick={onOpen} className="text-sm font-semibold text-accent-ink">Details ›</button>
      </div>
      <div className="mt-1 text-lg font-semibold">{injuryTitle(injury)}</div>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">Pain today at the first hold · limit {injury.pain_limit}</p>
      <div className="mt-2"><PainScale value={pain} limit={injury.pain_limit} onChange={setPain} /></div>
      {injury.rehab_exercise_ids.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {injury.rehab_exercise_ids.map((id) => {
            const on = done.includes(id)
            return (
              <button key={id} aria-pressed={on} onClick={() => setDone(on ? done.filter((x) => x !== id) : [...done, id])}
                className={`${chipBase} ${on ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : chipOff}`}>
                {on ? '✓ ' : ''}{nameOf(id, byId)}
              </button>
            )
          })}
        </div>
      )}
      {saved && !dirty && rise !== null && rise >= PAIN_JUMP && (
        <p className="mt-2.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">+{rise} against yesterday: yesterday's load was too high. Hold or go lighter.</p>
      )}
      <button disabled={!dirty || busy} onClick={async () => { setBusy(true); try { await saveDailyValue(injury, today, pain!, done) } finally { setBusy(false) } }}
        className="mt-3 w-full rounded-xl bg-accent py-2.5 text-sm font-semibold text-accent-fg disabled:opacity-40">
        {saved && !dirty ? `Saved · ${saved.pain}/10` : saved ? 'Update today' : 'Save today'}
      </button>
    </section>
  )
}

// --- Body › Injuries --------------------------------------------------------------------------------------

export default function InjuriesCard({ userId, className = '', openId, onOpenChange }: { userId: string; className?: string; openId?: string | null; onOpenChange?: (id: string | null) => void }) {
  const injuries = useLiveQuery(loadInjuries, [])
  const [ownOpen, setOwnOpen] = useState<string | null>(null)
  const open = openId !== undefined ? openId : ownOpen
  const setOpen = onOpenChange ?? setOwnOpen
  const [creating, setCreating] = useState(false)
  if (injuries === undefined) return null
  const today = todayLocal()
  const current = injuries.find((i) => i.id === open)
  return (
    <section className={`card p-4 ${className}`}>
      <div className="flex items-center justify-between">
        <span className={label}>Injuries</span>
        <button onClick={() => setCreating(true)} className="rounded-lg border border-zinc-200 px-2 py-0.5 text-sm font-semibold text-accent-ink dark:border-zinc-700">+ New</button>
      </div>
      {injuries.length === 0 ? <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">No injuries. Affected exercises are skipped while one is active.</p> : (
        <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
          {injuries.map((i) => (
            <li key={i.id}>
              <button onClick={() => setOpen(i.id)} className="flex w-full items-center gap-3 py-2.5 text-left">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${isActive(i) ? 'bg-red-500' : 'bg-zinc-300 dark:bg-zinc-600'}`} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{injuryTitle(i)}</span>
                  <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                    {isActive(i) ? `Active since ${dayFormat.format(day(i.started_on))} · day ${daysBetween(i.started_on, today) + 1}` : `${dayFormat.format(day(i.started_on))} – ${dayFormat.format(day(i.resolved_on!))} · resolved`}
                  </span>
                </span>
                <span className="text-zinc-400" aria-hidden="true">›</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && <InjuryEditor userId={userId} onClose={() => setCreating(false)} />}
      {current && <InjuryPage injury={current} userId={userId} onClose={() => setOpen(null)} />}
    </section>
  )
}

// --- editor ---------------------------------------------------------------------------------------------------

function InjuryEditor({ userId, injury, onClose }: { userId: string; injury?: Injury; onClose: () => void }) {
  const ex = useExercises()
  const [regions, setRegions] = useState<string[]>(injury?.regions ?? [])
  const [side, setSide] = useState<InjurySide>(injury?.side ?? 'right')
  const [since, setSince] = useState(injury?.started_on ?? todayLocal())
  const [limit, setLimit] = useState(injury?.pain_limit ?? 3)
  const [note, setNote] = useState(injury?.note ?? '')
  const [affected, setAffected] = useState<string[]>(injury?.exercise_ids ?? [])
  const [watch, setWatch] = useState<string[]>(injury?.watch_exercise_ids ?? [])
  const [rehab, setRehab] = useState<string[]>(injury?.rehab_exercise_ids ?? [])
  const [touched, setTouched] = useState(!!injury)
  const [error, setError] = useState<string | null>(null)
  if (!ex) return null
  const suggestion = suggestExercises(regions, ex.all)
  // New injury: the primary suggestions are ticked until the list is changed by hand
  // Rehab exercises are never affected exercises
  const ticked = (touched ? affected : suggestion.primary).filter((id) => !rehab.includes(id))
  const listed = [...new Set([...suggestion.primary, ...suggestion.secondary, ...ticked, ...watch])].filter((id) => !rehab.includes(id))
  const secondary = new Set(suggestion.secondary)
  const roots = ex.all.filter((e) => e.parent_id === null).sort((a, b) => a.name.localeCompare(b.name))
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

  async function save() {
    if (!regions.length) return setError('Choose at least one region.')
    if (!since) return setError('Enter the start day.')
    const input: InjuryInput = { regions, side, started_on: since, pain_limit: limit, note: note.trim() || null, exercise_ids: ticked, watch_exercise_ids: watch.filter((id) => !ticked.includes(id)), rehab_exercise_ids: rehab }
    await saveInjury(userId, input, injury)
    onClose()
  }

  return (
    <Sheet title={injury ? 'Edit injury' : 'New injury'} onClose={onClose}>
      <div className="flex flex-col gap-4 text-sm">
        <div>
          <div className={label}>Region</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {regionsInUse(ex.all).filter((r) => r !== 'cardio').map((r) => (
              <button key={r} aria-pressed={regions.includes(r)} onClick={() => setRegions(toggle(regions, r))} className={`${chipBase} ${regions.includes(r) ? chipOn : chipOff}`}>{regionLabel(r)}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className={label}>Side</div>
            <div role="radiogroup" className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
              {(Object.keys(SIDE_LABEL) as InjurySide[]).map((s) => (
                <button key={s} role="radio" aria-checked={side === s} onClick={() => setSide(s)}
                  className={`rounded-md py-1 text-xs ${side === s ? 'bg-white font-semibold shadow-sm dark:bg-zinc-700' : 'text-zinc-500 dark:text-zinc-400'}`}>{s === 'both' ? 'Both' : s === 'left' ? 'Left' : 'Right'}</button>
              ))}
            </div>
          </div>
          <label>
            <span className={label}>Since</span>
            <input type="date" value={since} max={todayLocal()} onChange={(e) => setSince(e.target.value)} className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-transparent px-2 py-1.5 dark:border-zinc-700" />
          </label>
        </div>
        <label className="flex items-center justify-between gap-3">
          <span><span className={label}>Pain limit</span><span className="block text-xs text-zinc-500 dark:text-zinc-400">Rehab goes up only while every set stays at or below it</span></span>
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="rounded-lg border border-zinc-300 bg-transparent px-2 py-1.5 font-semibold tabular-nums dark:border-zinc-700">
            {Array.from({ length: 11 }, (_, i) => <option key={i} value={i}>{i}/10</option>)}
          </select>
        </label>
        <div>
          <div className={label}>Affected exercises</div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Skip: skipped at workout start, done only as rehab. Hint: shown with a note.</p>
          {listed.length === 0 ? <p className="mt-1.5 text-zinc-500">Choose a region to get suggestions.</p> : (
            <ul className="mt-1.5 divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
              {listed.map((id) => {
                const on = ticked.includes(id)
                const hint = !on && watch.includes(id)
                return (
                  <li key={id} className="flex items-center gap-2 px-2.5 py-2">
                    <span className="min-w-0 flex-1 truncate">{nameOf(id, ex.byId)}{secondary.has(id) && <span className="ml-1 text-xs text-zinc-500">secondary</span>}</span>
                    <button aria-pressed={on} onClick={() => { setTouched(true); setAffected(toggle(ticked, id)); setWatch(watch.filter((x) => x !== id)) }} className={`${chipBase} ${on ? 'border-red-300 bg-red-50 font-semibold text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200' : chipOff}`}>Skip</button>
                    <button aria-pressed={hint} onClick={() => { setTouched(true); setAffected(ticked.filter((x) => x !== id)); setWatch(toggle(watch, id)) }} className={`${chipBase} ${hint ? chipOn : chipOff}`}>Hint</button>
                  </li>
                )
              })}
            </ul>
          )}
          <AddExercise roots={roots} byId={ex.byId} exclude={listed} label="+ Other exercise" onPick={(id) => { setTouched(true); setAffected([...ticked, id]) }} />
        </div>
        <div>
          <div className={label}>Rehab exercises</div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Logged daily on Home; the pain at the first hold is the daily value.</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {rehab.map((id) => <button key={id} onClick={() => setRehab(rehab.filter((x) => x !== id))} className={`${chipBase} ${chipOn}`}>{nameOf(id, ex.byId)} ✕</button>)}
          </div>
          <AddExercise roots={roots} byId={ex.byId} exclude={rehab} label="+ Rehab exercise" onPick={(id) => setRehab([...rehab, id])} />
        </div>
        <label>
          <span className={label}>Note</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700" />
        </label>
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <button onClick={() => void save()} className="w-full rounded-xl bg-accent py-3 font-semibold text-accent-fg">{injury ? 'Save' : 'Save injury'}</button>
      </div>
    </Sheet>
  )
}

function AddExercise({ roots, byId, exclude, label: text, onPick }: { roots: Exercise[]; byId: Map<string, Exercise>; exclude: string[]; label: string; onPick: (id: string) => void }) {
  const options = roots.filter((e) => !exclude.includes(e.id))
  return (
    <select value="" onChange={(e) => e.target.value && onPick(e.target.value)} aria-label={text}
      className="mt-1.5 w-full rounded-lg border border-dashed border-zinc-300 bg-transparent px-2.5 py-2 text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
      <option value="">{text}</option>
      {options.map((e) => <option key={e.id} value={e.id}>{displayName(e, byId)}</option>)}
    </select>
  )
}

// --- injury page ----------------------------------------------------------------------------------------------

export function InjuryPage({ injury, userId, onClose }: { injury: Injury; userId: string; onClose: () => void }) {
  const today = todayLocal()
  const ex = useExercises()
  const data = useLiveQuery(async () => {
    const all = await db.exercise.toArray()
    const byId = new Map(all.map((e) => [e.id, e]))
    const values = await injuryValues(injury.id)
    const rehab = await rehabPainByDay(injury)
    const advice = await Promise.all(injury.exercise_ids.map(async (id) => {
      const e = byId.get(id)
      return { id, state: e ? await rehabState(e, injury, byId, today) : null }
    }))
    return { values, rehab, advice }
  }, [injury, today])
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<null | 'resolve' | 'delete'>(null)
  if (!ex || !data) return null
  const active = isActive(injury)
  const end = injury.resolved_on ?? today
  const points = data.values.map((v) => ({ x: day(v.logged_on).getTime(), y: v.pain, tooltip: `${dayFormat.format(day(v.logged_on))}: ${v.pain}/10` }))
  return (
    <Sheet title={injuryTitle(injury)} onClose={onClose}>
      <div className="flex flex-col gap-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${active ? 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200' : 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'}`}>{active ? 'Active' : 'Resolved'}</span>
          <span className="text-zinc-600 dark:text-zinc-300">Since {longDay.format(day(injury.started_on))} · day {daysBetween(injury.started_on, end) + 1}{injury.resolved_on && ` · resolved ${longDay.format(day(injury.resolved_on))}`} · limit {injury.pain_limit}/10</span>
        </div>
        {injury.note && <p className="whitespace-pre-line text-zinc-700 dark:text-zinc-300">{injury.note}</p>}

        <div>
          <div className={label}>Pain · daily value</div>
          {points.length === 0 ? <p className="mt-1.5 text-zinc-500">No daily value yet. Log it on Home.</p> : (
            <LineChart points={points} formatY={(v) => String(Math.round(v))} height={150} range={[0, 10]} limit={injury.pain_limit}
              span={[day(injury.started_on).getTime(), day(end).getTime()]} label={`Daily pain value 0 to 10 with the limit ${injury.pain_limit}`} />
          )}
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Dashed: pain limit. A rise of {PAIN_JUMP} or more against the day before means the load of that day was too high.</p>
        </div>

        {data.values.length > 0 && (
          <table className="w-full tabular-nums">
            <thead><tr className="text-[11px] font-semibold text-zinc-500 uppercase dark:text-zinc-400"><th className="py-1 text-left">Day</th><th className="text-right">Pain</th><th className="text-right">Δ</th><th className="pl-2 text-left">Rehab</th></tr></thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {[...data.values].reverse().map((v) => {
                const rise = painRise(data.values, v.logged_on)
                const jump = painJump(data.values, v.logged_on)
                return (
                  <tr key={v.id}>
                    <td className="py-1.5">{dayFormat.format(day(v.logged_on))}</td>
                    <td className={`text-right font-semibold ${v.pain > injury.pain_limit ? 'text-red-600 dark:text-red-400' : ''}`}>{v.pain}</td>
                    <td className={`text-right ${jump ? 'font-semibold text-red-600 dark:text-red-400' : 'text-zinc-500'}`}>{rise === null ? '' : rise > 0 ? `+${rise}` : rise}</td>
                    <td className="truncate pl-2 text-zinc-600 dark:text-zinc-300">{v.rehab_exercise_ids.length ? v.rehab_exercise_ids.map((id) => nameOf(id, ex.byId)).join(', ') : '–'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

        <div>
          <div className={label}>Affected exercises · rehab</div>
          {injury.exercise_ids.length === 0 ? <p className="mt-1.5 text-zinc-500">None.</p> : (
            <ul className="mt-1.5 divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
              {data.advice.map(({ id, state }) => {
                const step = ex.byId.get(id)?.weight_step ?? null
                const a = state?.advice
                return (
                  <li key={id} className="px-2.5 py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold">{nameOf(id, ex.byId)}</span>
                      <span className="shrink-0 text-xs text-zinc-500 tabular-nums">Before {state?.topBefore != null ? `${displayWeight(state.topBefore, step)} kg` : '–'}</span>
                    </div>
                    {active && a && (
                      <div className="text-xs text-amber-800 dark:text-amber-200">
                        {a.weight !== null ? `Rehab next ${displayWeight(a.weight, step)} kg · ${a.reason}` : `Rehab ${a.reason.charAt(0).toLowerCase()}${a.reason.slice(1)}`}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {injury.watch_exercise_ids.length > 0 && <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">With a hint: {injury.watch_exercise_ids.map((id) => nameOf(id, ex.byId)).join(', ')}</p>}
        </div>

        {data.rehab.length > 0 && (
          <div>
            <div className={label}>Rehab sets in workouts · highest pain</div>
            <ul className="mt-1.5 text-zinc-700 tabular-nums dark:text-zinc-300">
              {[...data.rehab].reverse().slice(0, 12).map((r, i) => (
                <li key={i} className="flex justify-between gap-2 py-0.5"><span className="truncate">{dayFormat.format(day(r.day))} · {r.exercise}</span><span className={r.max > injury.pain_limit ? 'font-semibold text-red-600 dark:text-red-400' : ''}>{r.max}/10</span></li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <button onClick={() => setEditing(true)} className="w-full rounded-xl border border-zinc-300 py-2.5 font-semibold dark:border-zinc-700">Edit</button>
          {active
            ? <button onClick={() => setConfirm('resolve')} className="w-full rounded-xl bg-accent py-2.5 font-semibold text-accent-fg">Mark as resolved</button>
            : <button onClick={() => void reopenInjury(injury)} className="w-full rounded-xl border border-zinc-300 py-2.5 font-semibold dark:border-zinc-700">Reopen</button>}
          <button onClick={() => setConfirm('delete')} className="w-full py-2 text-red-600 dark:text-red-400">Delete injury</button>
        </div>
        {confirm && (
          <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
            <p>{confirm === 'resolve'
              ? 'Resolved today: badges disappear, and the first two workouts of each affected exercise start at 60 % and 80 % of the weight before the injury.'
              : 'The injury and its daily values go away; workouts keep their rehab marks.'}</p>
            <div className="mt-2 flex gap-2">
              <button onClick={() => { void (confirm === 'resolve' ? resolveInjury(injury, today) : deleteInjury(injury).then(onClose)); setConfirm(null) }}
                className={`flex-1 rounded-lg py-2 font-semibold text-white ${confirm === 'resolve' ? 'bg-accent' : 'bg-red-600'}`}>{confirm === 'resolve' ? 'Resolve' : 'Delete'}</button>
              <button onClick={() => setConfirm(null)} className="flex-1 rounded-lg border border-zinc-300 py-2 dark:border-zinc-700">Back</button>
            </div>
          </div>
        )}
      </div>
      {editing && <InjuryEditor userId={userId} injury={injury} onClose={() => setEditing(false)} />}
    </Sheet>
  )
}
