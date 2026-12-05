import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import CheckinSheet from './CheckinSheet'
import { todayLocal } from '../lib/body'
import { measurements } from '../lib/checkin'
import { db } from '../lib/db'

// Body › Measurements (weekly check-in, decision 2 December 2026): waist and body fat over time with the weight of the
// same day. Body fat of the Beurer scale is only a trend.

const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

export default function MeasurementsCard({ userId, className = '' }: { userId: string; className?: string }) {
  const rows = useLiveQuery(async () => {
    const ms = await measurements()
    const ws = await db.body_weight.where('measured_on').anyOf(ms.map((m) => m.measured_on)).toArray()
    return ms.map((m) => ({ ...m, weight: ws.find((w) => w.deleted_at === null && w.measured_on === m.measured_on)?.weight_kg ?? null }))
  }, [])
  const [metric, setMetric] = useState<'waist' | 'fat'>('waist')
  const [open, setOpen] = useState(false)
  if (rows === undefined) return null
  const today = todayLocal()
  const pts = rows.map((r) => ({ day: r.measured_on, v: metric === 'waist' ? r.waist_cm : r.body_fat_pct })).filter((p): p is { day: string; v: number } => p.v !== null).reverse()

  return (
    <section className={`card p-4 ${className}`}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">Measurements</span>
        <button onClick={() => setOpen(true)} className="rounded-lg border border-zinc-200 px-2 py-0.5 text-sm font-semibold text-accent-ink dark:border-zinc-700">Check in</button>
      </div>
      {rows.length === 0 ? <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">No measurements yet. The weekly check-in on Monday asks for waist and body fat.</p> : <>
        <div role="radiogroup" aria-label="Measurement" className="mt-2.5 grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
          {(['waist', 'fat'] as const).map((m) => (
            <button key={m} role="radio" aria-checked={metric === m} onClick={() => setMetric(m)}
              className={`rounded-md py-1 text-xs ${metric === m ? 'bg-white font-semibold shadow-sm dark:bg-zinc-700' : 'text-zinc-500 dark:text-zinc-400'}`}>{m === 'waist' ? 'Waist' : 'Body fat'}</button>
          ))}
        </div>
        <MiniLine pts={pts} unit={metric === 'waist' ? 'cm' : '%'} />
        <table className="mt-2 w-full text-sm tabular-nums">
          <thead><tr className="text-[11px] font-semibold text-zinc-500 uppercase dark:text-zinc-400"><th className="py-1 text-left">Date</th><th className="text-right">Weight</th><th className="text-right">Waist</th><th className="text-right">Body fat</th></tr></thead>
          <tbody>{rows.slice(0, 5).map((r) => (
            <tr key={r.id} className="border-t border-zinc-100 dark:border-zinc-800">
              <td className="py-1.5">{short.format(new Date(`${r.measured_on}T12:00:00`))}</td>
              <td className="text-right">{r.weight !== null ? r.weight.toFixed(1) : '–'}</td>
              <td className="text-right">{r.waist_cm !== null ? r.waist_cm.toFixed(1) : '–'}</td>
              <td className="text-right">{r.body_fat_pct !== null ? `${r.body_fat_pct.toFixed(1)} %` : '–'}</td>
            </tr>
          ))}</tbody>
        </table>
      </>}
      {open && <CheckinSheet userId={userId} today={today} onClose={() => setOpen(false)} />}
    </section>
  )
}

function MiniLine({ pts, unit }: { pts: { day: string; v: number }[]; unit: string }) {
  if (pts.length === 0) return <p className="mt-2 text-xs text-zinc-500">No values yet.</p>
  const W = 320, H = 110, pl = 30, pr = 8, pt = 8, pb = 18
  const vs = pts.map((p) => p.v)
  const lo = Math.floor(Math.min(...vs) - 1), hi = Math.ceil(Math.max(...vs) + 1)
  const t0 = Date.parse(pts[0]!.day), t1 = Math.max(Date.parse(pts[pts.length - 1]!.day), t0 + 7 * 86_400_000)
  const X = (d: string) => pl + ((Date.parse(d) - t0) / (t1 - t0)) * (W - pl - pr)
  const Y = (v: number) => pt + ((hi - v) / (hi - lo)) * (H - pt - pb)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 w-full" role="img" aria-label={`Trend in ${unit}`}>
      {[lo, hi].map((v) => <g key={v}><line x1={pl} x2={W - pr} y1={Y(v)} y2={Y(v)} stroke="var(--viz-grid)" /><text x={pl - 5} y={Y(v) + 3.5} fontSize={10} textAnchor="end" fill="var(--viz-muted)">{v}</text></g>)}
      <polyline fill="none" stroke="var(--viz-s1)" strokeWidth={2.2} strokeLinejoin="round" points={pts.map((p) => `${X(p.day)},${Y(p.v)}`).join(' ')} />
      {pts.map((p) => <circle key={p.day} cx={X(p.day)} cy={Y(p.v)} r={3.5} fill="var(--viz-s1)" />)}
      <text x={pl} y={H - 3} fontSize={10} fill="var(--viz-muted)">{short.format(new Date(`${pts[0]!.day}T12:00:00`))}</text>
      {pts.length > 1 && <text x={W - pr} y={H - 3} fontSize={10} textAnchor="end" fill="var(--viz-muted)">{short.format(new Date(`${pts[pts.length - 1]!.day}T12:00:00`))}</text>}
    </svg>
  )
}
