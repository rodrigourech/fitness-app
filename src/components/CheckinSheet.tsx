import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import Sheet from './Sheet'
import { saveBodyWeight } from '../lib/body'
import { loadCheckin, saveMeasurement, snoozeCheckin, type CheckinState } from '../lib/checkin'
import { addPhoto, photoKeyState } from '../lib/photos'
import type { PhotoPose } from '../lib/db'

// Weekly check-in (Änderungsauftrag 2 December 2026, mockup checkin_mockup.png): Home card on Monday and the sheet with
// weight (from this morning), waist at the navel in 0.5 cm steps, body fat of the Beurer scale (trend only) and, on the
// first Monday of the month, the three photos. UI English.

const HOW_TO = [
  'Monday morning, after the toilet, before eating, drinking or the shake',
  'Upper body bare, stand upright, feet hip-width apart, belly relaxed, do not pull in',
  'Place the tape at the centre of the navel',
  'Wrap it around horizontally; check in the mirror that it does not drop at the back',
  'Snug on the skin without pressing in',
  'Breathe normally; read at the end of a normal breath out, to 0.5 cm',
  'Remove the tape and repeat steps 3 to 6 twice',
  'Enter the middle of the three values; always use the same tape',
]
const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })

function signed(x: number, unit: string): string {
  return `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(x).toFixed(1)} ${unit}`
}

/** Home card while the week needs a check-in. */
export function CheckinCard({ userId, today, onOpen }: { userId: string; today: string; onOpen: () => void }) {
  const st = useLiveQuery(() => loadCheckin(today), [today])
  if (!st?.due) return null
  const chip = (label: string, ok: boolean) => (
    <span className={`rounded-full border px-2.5 py-1 text-xs ${ok ? 'border-emerald-200 bg-emerald-50 font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300' : 'border-zinc-200 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300'}`}>{label}</span>
  )
  return (
    <section className="card home-checkin p-4" aria-label="Weekly check-in">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">Weekly check-in</span>
        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">{st.onMonday ? 'Due today' : 'Due since Monday'}</span>
      </div>
      <div className="mt-1 text-lg font-semibold">{dayFormat.format(new Date(`${today}T12:00:00`))}</div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {chip(st.weightToday !== null ? `Weight ${st.weightToday.toFixed(1)} kg` : 'Weight', st.weightToday !== null)}
        {chip('Waist', false)}
        {chip('Body fat', false)}
        {st.photos && chip('Photos · 1st Monday', false)}
      </div>
      <div className="mt-3.5 flex gap-2">
        <button onClick={onOpen} className="flex-1 rounded-xl bg-accent py-2.5 text-sm font-semibold text-accent-fg">Check in</button>
        <button onClick={() => void snoozeCheckin(userId, today)} className="px-2.5 text-sm font-semibold text-accent-ink">Remind me tomorrow</button>
      </div>
    </section>
  )
}

function Stepper({ value, step, unit, onChange, label }: { value: number; step: number; unit: string; onChange: (v: number) => void; label: string }) {
  const btn = 'flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 text-xl text-zinc-700 dark:border-zinc-700 dark:text-zinc-200'
  return (
    <div className="mt-2 flex items-center gap-2.5">
      <button aria-label={`${label} minus ${step}`} onClick={() => onChange(Math.round((value - step) * 10) / 10)} className={btn}>−</button>
      <input aria-label={label} inputMode="decimal" value={value.toFixed(1)} onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (Number.isFinite(v)) onChange(v) }}
        className="min-w-0 flex-1 bg-transparent text-center text-2xl font-semibold tabular-nums outline-none" />
      <span className="text-sm text-zinc-500">{unit}</span>
      <button aria-label={`${label} plus ${step}`} onClick={() => onChange(Math.round((value + step) * 10) / 10)} className={btn}>+</button>
    </div>
  )
}

export default function CheckinSheet({ userId, today, onClose }: { userId: string; today: string; onClose: () => void }) {
  const st = useLiveQuery(() => loadCheckin(today), [today])
  if (!st) return null
  return <CheckinForm key={st.done?.id ?? 'new'} userId={userId} today={today} st={st} onClose={onClose} />
}

function CheckinForm({ userId, today, st, onClose }: { userId: string; today: string; st: CheckinState; onClose: () => void }) {
  const keyState = useLiveQuery(photoKeyState, [])
  const [weight, setWeight] = useState(st.weightToday === null ? '' : st.weightToday.toFixed(1))
  const [waist, setWaist] = useState<number>(st.done?.waist_cm ?? st.previous?.waist_cm ?? 95)
  const [fat, setFat] = useState<number | null>(st.done?.body_fat_pct ?? st.previous?.body_fat_pct ?? null)
  const [howOpen, setHowOpen] = useState(!st.previous)
  const [poses, setPoses] = useState<PhotoPose[]>([])
  const [busy, setBusy] = useState(false)
  const kg = Number(weight.replace(',', '.'))
  const validWeight = st.weightToday !== null || weight.trim() === '' || (kg >= 30 && kg <= 300)

  const save = async () => {
    setBusy(true)
    if (st.weightToday === null && weight.trim() !== '' && validWeight) await saveBodyWeight(userId, today, kg, 'morning_fasted')
    await saveMeasurement(userId, today, waist, fat)
    onClose()
  }
  const photo = async (pose: PhotoPose, file: File | undefined) => {
    if (!file) return
    await addPhoto(userId, today, file, pose)
    setPoses((p) => [...p, pose])
  }
  const prevWaist = st.previous?.waist_cm ?? null
  const row = 'border-t border-zinc-100 py-3 dark:border-zinc-800'
  const lbl = 'flex items-center justify-between text-sm font-semibold'
  const small = 'text-xs font-normal text-zinc-500 dark:text-zinc-400'

  return (
    <Sheet title="Weekly check-in" onClose={onClose}>
      <div className={row}>
        <div className={lbl}>Weight <span className={small}>{st.weightToday !== null ? 'from this morning' : 'no weigh-in today'}</span></div>
        {st.weightToday !== null
          ? <div className="mt-1 text-2xl font-semibold tabular-nums">{st.weightToday.toFixed(1)} <span className="text-sm font-normal text-zinc-500">kg</span></div>
          : <input aria-label="Weight in kg" inputMode="decimal" placeholder="kg, morning fasted" value={weight} onChange={(e) => setWeight(e.target.value)}
              className="mt-2 h-10 w-40 rounded-lg border border-zinc-200 bg-white px-2 text-base tabular-nums dark:border-zinc-700 dark:bg-zinc-900" />}
      </div>

      <div className={row}>
        <div className={lbl}>Waist at navel <span className={small}>{prevWaist !== null ? `last ${prevWaist.toFixed(1)}` : 'first time'}</span></div>
        <Stepper label="Waist in cm" value={waist} step={0.5} unit="cm" onChange={setWaist} />
        {prevWaist !== null && <p className={`mt-1 text-center text-xs font-semibold ${waist < prevWaist ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-500'}`}>{signed(waist - prevWaist, 'cm')} vs last time</p>}
        <div className="mt-2.5 rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/50">
          <button onClick={() => setHowOpen(!howOpen)} aria-expanded={howOpen} className="flex w-full items-center justify-between text-sm font-semibold">How to measure <span className="text-zinc-400">{howOpen ? '⌃' : '⌄'}</span></button>
          {howOpen && <ol className="mt-1.5 list-decimal pl-5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">{HOW_TO.map((t) => <li key={t}>{t}</li>)}</ol>}
        </div>
      </div>

      <div className={row}>
        <div className={lbl}>Body fat (Beurer) <span className={small}>trend only</span></div>
        {fat === null
          ? <button onClick={() => setFat(22)} className="mt-2 text-sm font-semibold text-accent-ink">+ Add body fat</button>
          : <Stepper label="Body fat in percent" value={fat} step={0.1} unit="%" onChange={setFat} />}
      </div>

      {st.photos && (
        <div className={row}>
          <div className={lbl}>Photos <span className={small}>first Monday of the month</span></div>
          {keyState === 'ready' ? (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(['front', 'side', 'back'] as const).map((p) => (
                <label key={p} className={`flex h-16 cursor-pointer items-center justify-center rounded-xl border-[1.5px] border-dashed text-xs capitalize ${poses.includes(p) ? 'border-emerald-400 bg-emerald-50 font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'border-zinc-300 text-zinc-500 dark:border-zinc-600'}`}>
                  {poses.includes(p) ? `${p} ✓` : p}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => void photo(p, e.target.files?.[0])} />
                </label>
              ))}
            </div>
          ) : <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Unlock photos under Body › Photos first, then add them here or there.</p>}
        </div>
      )}

      <div className="mt-3 flex gap-2">
        {!st.done && <button onClick={() => void snoozeCheckin(userId, today).then(onClose)} className="flex-1 rounded-xl border border-zinc-200 py-3 text-sm font-semibold text-accent-ink dark:border-zinc-700">Do it tomorrow</button>}
        <button disabled={busy || !validWeight} onClick={() => void save()} className="flex-1 rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg disabled:opacity-40">Save</button>
      </div>
    </Sheet>
  )
}
