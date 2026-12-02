import { useLiveQuery } from 'dexie-react-hooks'
import ProgressionSheet from '../components/ProgressionSheet'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Heatmap, Sparkline } from '../components/Charts'
import Popover from '../components/Popover'
import { CROWD_LABEL, CROWD_SLOTS, WEEKDAYS, crowdGrid, loadAnalytics, weeklyGoal, type AnalyticsData } from '../lib/analytics'
import { bodyWeightSeries, todayLocal, trendWeighIns, type BodyWeightPoint } from '../lib/body'
import { MONTHS, dayOffset, roughDate, weightForecast, type Forecast } from '../lib/forecast'
import { goalStages } from '../lib/core/goalStages'
import { loadPlanProgress, type PlanProgressRow, type ProgressStatus } from '../lib/planProgress'
import { formatMinutes, formatTopSet, workoutReports, type WorkoutReport } from '../lib/report'
import { DEFAULT_WEEKLY_GOAL, getGoalPlan, getNutrition, getWeeklyGoal, saveGoalWeight, saveWeeklyGoal, type WeeklyGoal } from '../lib/settings'
import { formatDuration, paceSeconds } from '../lib/workout'
import { ChangeChips, ReportView } from './ReportPage'

// Stats as one overview (decision 1 November 2026): progression of the current plan, training summary, latest reports
// and the gym crowd (collapsed). Two and three columns on wide screens. Since 20 November 2026 Stats is a section of
// Training; the goal weight card with the forecast lives in Body (navigation variant B).

const DAY = 86_400_000

function Card({ title, aside, className = '', children }: { title: string; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`card p-4 ${className}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside && <span className="text-xs text-zinc-500 dark:text-zinc-400">{aside}</span>}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-3 text-sm text-zinc-500 dark:text-zinc-400">{children}</p>
}

function Tile({ label, value, unit, sub, tone }: { label: string; value: string; unit?: string; sub?: ReactNode; tone?: 'green' }) {
  return (
    <div className="min-w-0 rounded-xl bg-zinc-100 p-3 dark:bg-zinc-800">
      <div className="text-xs text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className={`mt-0.5 text-2xl leading-tight font-semibold tracking-tight tabular-nums ${tone === 'green' ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
        {value}{unit && <span className="ml-1 text-xs font-normal tracking-normal text-zinc-500 dark:text-zinc-400">{unit}</span>}
      </div>
      {sub && <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{sub}</div>}
    </div>
  )
}

export default function StatsTab({ userId }: { userId: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const [allReports, setAllReports] = useState(false)
  // Fixed per visit of the tab, so all cards use the same reference time
  const [now] = useState(() => new Date())

  if (open) return (
    <div className="mx-auto flex max-w-xl flex-col gap-3">
      <button onClick={() => setOpen(null)} className="self-start rounded-lg bg-zinc-200/70 px-3 py-1.5 text-sm font-semibold dark:bg-zinc-800">‹ {allReports ? 'Reports' : 'Stats'}</button>
      <ReportView workoutId={open} />
    </div>
  )
  if (allReports) return (
    <div className="mx-auto flex max-w-xl flex-col gap-3">
      <button onClick={() => setAllReports(false)} className="self-start rounded-lg bg-zinc-200/70 px-3 py-1.5 text-sm font-semibold dark:bg-zinc-800">‹ Stats</button>
      <ReportList onOpen={setOpen} />
    </div>
  )
  return (
    <div className="grid gap-4 lg:grid-cols-3 lg:items-start">
      <ProgressionCard now={now} className="lg:col-span-3" />
      <TrainingCard userId={userId} now={now} />
      <ReportList limit={3} onOpen={setOpen} onAll={() => setAllReports(true)} className="lg:col-span-2" />
      <CrowdCard className="lg:col-span-3" />
    </div>
  )
}

// --- goal weight and forecast ----------------------------------------------------------------

type ChartRange = '1m' | '3m' | '6m' | 'all'
const CHART_RANGES: { key: ChartRange; label: string; days: number | null }[] = [
  { key: '1m', label: '1m', days: 30 },
  { key: '3m', label: '3m', days: 91 },
  { key: '6m', label: '6m', days: 182 },
  { key: 'all', label: 'All', days: null },
]

/** Weigh-ins that count for the trend: morning fasted or without a condition. */
function addDays(date: string, days: number): Date {
  return new Date(Date.parse(`${date}T12:00:00`) + days * DAY)
}

export function GoalWeightCard({ userId, className }: { userId: string; className?: string }) {
  const series = useLiveQuery(bodyWeightSeries, [])
  const plan = useLiveQuery(getGoalPlan, [])
  const creatine = useLiveQuery(async () => (await getNutrition()).creatine, [])
  const [editing, setEditing] = useState(false)
  const [range, setRange] = useState<ChartRange>('3m')
  if (series === undefined || plan === undefined) return null
  const today = todayLocal()
  const latest = series[0]
  const first = series[series.length - 1]

  if (!latest || !first) return (
    <Card title="Body weight" className={className}><Empty>Log your weight in Body to see the trend and a forecast.</Empty></Card>
  )

  const now = latest.avg7
  const goal = plan?.goal ?? null
  const stage1 = plan?.stage1 ?? null
  const stages = plan ? goalStages(series, plan) : null
  const weighIns = trendWeighIns(series)
  const forecast = weightForecast(weighIns, today, goal)
  const stageForecast = stage1 !== null && !stages?.reachedOn ? weightForecast(weighIns, today, stage1) : null
  const target = stages?.target ?? null
  const when = (f: Forecast | null) => !f ? 'more weigh-ins needed'
    : f.goalInDays === null ? 'not on the current trend'
      : f.goalInDays === 0 ? 'today'
        : f.goalInDays <= 10 ? `in ${f.goalInDays} ${f.goalInDays === 1 ? 'day' : 'days'}`
          : roughDate(addDays(today, f.goalInDays), addDays(today, 0))
  const editor = editing && <GoalWeightEditor goal={goal ?? Math.round(now)} stage1={stage1} start={first.entry.weight_kg}
    onSave={(kg, stage) => void saveGoalWeight(userId, kg, stage).then(() => setEditing(false))} onCancel={() => setEditing(false)} />
  const editButton = (
    <button onClick={() => setEditing(true)} className="ml-2 rounded-lg border border-zinc-200 px-2 py-0.5 align-middle text-sm font-semibold tracking-normal text-accent-ink dark:border-zinc-700">
      {goal === null ? 'Set goal' : 'Edit'}
    </button>
  )
  const down = goal !== null && first.entry.weight_kg >= goal
  const forecastInfo = 'Date: trend of your morning weigh-ins of the last 4 weeks. Grey area in the chart: 80 % range of that trend; it narrows with more weigh-ins.'

  return (
    <section className={`card grid gap-5 p-4 lg:grid-cols-[320px_1fr] lg:items-center lg:p-6 ${className}`}>
      <div>
        <div className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
          {goal === null ? 'Body weight' : stages?.stage ? `Goal · Stage ${stages.stage} of 2` : 'Goal'}
        </div>
        <div className="mt-1 text-3xl font-semibold tracking-tight tabular-nums lg:text-4xl">
          {now.toFixed(1)}
          {target !== null && <><span className="mx-1.5 font-normal text-zinc-400">→</span>{target} kg</>}
          {goal === null && <span className="ml-1 text-base font-normal text-zinc-500">kg</span>}
          {editButton}
        </div>
        {editor}
        {goal !== null && (
          <>
            <GoalTrack start={first.entry.weight_kg} startDate={first.entry.measured_on} now={now} stage1={stage1} reached={!!stages?.reachedOn} goal={goal} />
            {stage1 !== null && stages?.firstBeyond && !stages.reachedOn && (
              <p className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                <CheckDot />{down ? 'Under' : 'Over'} {stage1} for the first time · {stages.firstBeyond.kg.toFixed(1)} kg
              </p>
            )}
            {stage1 !== null ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <StageBox label="Stage 1" kg={stage1} state={stages?.reachedOn ? 'done' : 'active'}
                  detail={stages?.reachedOn ? `reached ${shortDay.format(new Date(`${stages.reachedOn}T12:00:00`))}` : when(stageForecast)}
                  info={stages?.reachedOn ? null : `Counts when the 7-day average is ${down ? 'below' : 'above'} ${stage1} kg (now ${now.toFixed(1)}). ${forecastInfo}`} />
                <StageBox label="Stage 2" kg={goal} state={stages?.reachedOn ? 'active' : 'next'} detail={when(forecast)}
                  info={stages?.reachedOn ? forecastInfo : null} />
              </div>
            ) : (
              <div className="mt-3 flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
                  {goal} kg expected<InfoPopover text={forecastInfo} />
                </span>
                <span className="font-semibold">{when(forecast)}</span>
              </div>
            )}
          </>
        )}
        <p className="sr-only">7-day average {now.toFixed(1)} kg</p>
      </div>
      <div>
        <div role="radiogroup" aria-label="Time range" className="mb-2 grid grid-cols-4 gap-1 rounded-lg bg-zinc-100 p-1 lg:ml-auto lg:w-56 dark:bg-zinc-800">
          {CHART_RANGES.map((r) => (
            <button key={r.key} role="radio" aria-checked={range === r.key} onClick={() => setRange(r.key)}
              className={`rounded-md py-1 text-xs ${range === r.key ? 'bg-white font-semibold shadow-sm dark:bg-zinc-700' : 'text-zinc-500 dark:text-zinc-400'}`}>
              {r.label}
            </button>
          ))}
        </div>
        <WeightGoalChart series={series} goal={goal} forecast={forecast} today={today} rangeDays={CHART_RANGES.find((r) => r.key === range)!.days}
          stage={stage1 === null ? null : { kg: stage1, inDays: stageForecast?.goalInDays ?? null, reachedX: stages?.reachedOn ? dayOffset(stages.reachedOn, today) : null }}
          marker={creatine ? { x: dayOffset(creatine.since, today), label: 'Creatine' } : null} />
        {creatine && <p className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="inline-block h-3 border-l-2 border-dashed border-blue-600 dark:border-blue-400" aria-hidden="true" />
          Creatine since {Number(creatine.since.slice(8))} {MONTHS[Number(creatine.since.slice(5, 7)) - 1]} · water +0.5–1 kg at first</p>}
      </div>
    </section>
  )
}

function InfoPopover({ text }: { text: string }) {
  return (
    <Popover hover ariaLabel="About the forecast" label={<span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px]">i</span>}>
      <span className="block w-60 text-left text-sm leading-snug font-normal tracking-normal normal-case">{text}</span>
    </Popover>
  )
}

function CheckDot({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={`shrink-0 ${className}`} aria-hidden="true">
      <circle cx="10" cy="10" r="9" className="fill-emerald-700 dark:fill-emerald-500" />
      <path d="M6 10.5l2.5 2.5L14 7.5" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  )
}

/** Stage box under the track (decision 2 December 2026): blue frame = current stage, green = reached. */
function StageBox({ label, kg, state, detail, info }: { label: string; kg: number; state: 'active' | 'done' | 'next'; detail: string; info: string | null }) {
  const frame = state === 'active' ? 'border-blue-600 ring-1 ring-blue-600 dark:border-blue-400 dark:ring-blue-400'
    : state === 'done' ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950' : 'border-zinc-200 dark:border-zinc-700'
  const muted = state === 'done' ? 'text-emerald-700 dark:text-emerald-300' : 'text-zinc-500 dark:text-zinc-400'
  return (
    <div className={`rounded-xl border px-2.5 py-2 ${frame}`}>
      <div className={`flex items-center gap-1 text-[11px] font-semibold tracking-wide uppercase ${muted}`}>
        {state === 'done' && <CheckDot className="h-3.5 w-3.5" />}{label}{info && <InfoPopover text={info} />}
      </div>
      <div className="mt-0.5 text-base font-semibold tabular-nums">{kg} kg</div>
      <div className={`text-xs ${muted}`}>{detail}</div>
    </div>
  )
}

/**
 * Way from the first weigh-in to the goal with Stage 1 as a station (decision 2 December 2026, variant A): filled up to
 * the 7-day average, which rides along as a blue marker; a reached station turns green with a check.
 */
function GoalTrack({ start, startDate, now, stage1, reached, goal }: { start: number; startDate: string; now: number; stage1: number | null; reached: boolean; goal: number }) {
  const pos = (x: number) => (start === goal ? 1 : Math.min(1, Math.max(0, (start - x) / (start - goal))))
  const pct = (x: number) => `${(pos(x) * 100).toFixed(1)}%`
  const at = pos(now)
  const pillShift = at < 0.08 ? '0%' : at > 0.92 ? '-100%' : '-50%'
  const done = pos(now) >= 1
  return (
    <div className="mt-4 px-2" aria-label={`From ${start} kg to ${goal} kg, now ${now.toFixed(1)} kg`}>
      <div className="relative h-12">
        <div className="absolute inset-x-0 top-[30px] h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-700" />
        <div className="absolute left-0 top-[30px] h-1.5 rounded-full bg-gradient-to-r from-emerald-400 to-emerald-700 dark:from-emerald-500 dark:to-emerald-400" style={{ width: pct(now) }} />
        <span className="absolute top-[25px] h-4 w-4 -translate-x-1/2 rounded-full border-[3px] border-zinc-400 bg-white dark:bg-zinc-900" style={{ left: '0%' }} />
        {stage1 !== null && (reached
          ? <span className="absolute top-[24px] -translate-x-1/2" style={{ left: pct(stage1) }}><CheckDot /></span>
          : <span className="absolute top-[25px] h-4 w-4 -translate-x-1/2 rounded-full border-[3px] border-emerald-700 bg-white dark:border-emerald-400 dark:bg-zinc-900" style={{ left: pct(stage1) }} />)}
        {done
          ? <span className="absolute top-[24px] -translate-x-1/2" style={{ left: '100%' }}><CheckDot /></span>
          : <span className="absolute top-[25px] h-4 w-4 -translate-x-1/2 rounded-full border-[3px] border-emerald-700 bg-emerald-700 dark:border-emerald-400 dark:bg-emerald-400" style={{ left: '100%' }} />}
        <span className="absolute top-0 flex flex-col items-center" style={{ left: pct(now), transform: `translateX(${pillShift})`, alignItems: pillShift === '0%' ? 'flex-start' : pillShift === '-100%' ? 'flex-end' : 'center' }}>
          <span className="rounded-full bg-blue-600 px-1.5 py-px text-[11px] font-bold text-white tabular-nums">{now.toFixed(1)}</span>
        </span>
        <span className="absolute top-[27px] h-3 w-3 -translate-x-1/2 rounded-full border-2 border-white bg-blue-600 shadow-[0_0_0_1px_#2563eb] dark:border-zinc-900" style={{ left: pct(now) }} />
      </div>
      <div className="relative mt-1 h-8 text-[11px] leading-tight text-zinc-500 dark:text-zinc-400">
        <span className="absolute left-0"><b className="font-semibold text-zinc-900 dark:text-zinc-100">{start}</b><br />{shortDay.format(new Date(`${startDate}T12:00:00`))}</span>
        {stage1 !== null && pos(stage1) < 0.86 && pos(stage1) > 0.14 && (
          <span className="absolute -translate-x-1/2 text-center" style={{ left: pct(stage1) }}><b className="font-semibold text-zinc-900 dark:text-zinc-100">{stage1}</b><br />Stage 1</span>
        )}
        <span className="absolute right-0 text-right"><b className="font-semibold text-zinc-900 dark:text-zinc-100">{goal}</b><br />{stage1 !== null ? 'Stage 2' : 'Goal'}</span>
      </div>
    </div>
  )
}

function GoalWeightEditor({ goal, stage1, start, onSave, onCancel }: { goal: number; stage1: number | null; start: number; onSave: (kg: number, stage1: number | null) => void; onCancel: () => void }) {
  const [draftStage, setDraftStage] = useState(stage1 === null ? '' : String(stage1))
  const [draftGoal, setDraftGoal] = useState(String(goal))
  const kg = Number(draftGoal.replace(',', '.'))
  const validGoal = Number.isFinite(kg) && kg >= 30 && kg <= 300
  const stageText = draftStage.trim()
  const stage = stageText === '' ? null : Number(stageText.replace(',', '.'))
  const validStage = stage === null || (Number.isFinite(stage) && stage >= 30 && stage <= 300 && stage !== kg && (stage - kg) * (start - kg) > 0)
  const field = 'w-24 rounded-lg border border-zinc-300 bg-transparent px-2 py-1.5 text-sm tabular-nums dark:border-zinc-700'
  return (
    <div className="mt-3 grid gap-2">
      <label className="flex items-center gap-2 text-sm"><span className="w-32">Stage 1 (optional)</span>
        <input aria-label="Stage 1 in kg" inputMode="decimal" value={draftStage} onChange={(e) => setDraftStage(e.target.value)} className={field} /><span className="text-zinc-500">kg</span></label>
      <label className="flex items-center gap-2 text-sm"><span className="w-32">Final goal</span>
        <input aria-label="Final goal in kg" inputMode="decimal" value={draftGoal} onChange={(e) => setDraftGoal(e.target.value)} className={field} /><span className="text-zinc-500">kg</span></label>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">Stage 1 lies between your start and the final goal. Leave it empty for one goal only.</p>
      <div className="flex items-center gap-2">
        <button onClick={onCancel} className="ml-auto rounded-lg px-3 py-1.5 text-sm">Cancel</button>
        <button disabled={!validGoal || !validStage} onClick={() => onSave(kg, stage)} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-fg disabled:opacity-40">Save</button>
      </div>
    </div>
  )
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

/**
 * 7-day average, trend of the last 4 weeks up to the goal and the 80 % band to the right edge, clipped at the goal
 * (decisions 1 November 2026). The goal line is the bottom of the chart; month ticks on the axis.
 */
function WeightGoalChart({ series, goal, forecast, today, rangeDays, marker = null, stage = null }: {
  /** Start of creatine as a dashed blue line (decision 23 November 2026): explains water weight in the weeks after */
  marker?: { x: number; label: string } | null
  /** Stage 1 as a dashed line (decision 2 December 2026): forecast day while open, day reached once reached */
  stage?: { kg: number; inDays: number | null; reachedX: number | null } | null
  series: BodyWeightPoint[]
  goal: number | null
  forecast: Forecast | null
  today: string
  rangeDays: number | null
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const height = width < 500 ? 160 : 200
  const history = [...series].reverse().map((p) => ({ x: dayOffset(p.entry.measured_on, today), y: p.avg7 }))
  const firstX = history[0]!.x
  const x0 = rangeDays === null ? firstX : Math.max(firstX, -rangeDays)
  const goalX = forecast?.goalInDays ?? null
  const x1 = forecast ? Math.min(240, goalX !== null ? goalX + 42 : 60) : 7
  const shown = history.filter((p) => p.x >= x0)
  const values = [...shown.map((p) => p.y), ...(forecast ? [forecast.at(0) + forecast.band(0)] : [])]
  const lo = goal !== null && goal <= Math.min(...values) ? goal : Math.floor(Math.min(...values) - 0.5)
  const hi = Math.ceil(Math.max(...values) + 0.3)
  const pl = 30
  const pr = 12
  const pt = 8
  const pb = 22
  const X = (x: number) => pl + ((x - x0) / Math.max(1, x1 - x0)) * (width - pl - pr)
  const Y = (y: number) => pt + ((hi - y) / Math.max(0.1, hi - lo)) * (height - pt - pb)
  const clampY = (y: number) => Math.min(hi, Math.max(lo, y))

  const ticks: number[] = []
  for (let v = Math.ceil(lo / 2) * 2; v <= hi; v += 2) if ((goal === null || v - goal >= 1) && (stage === null || Math.abs(v - stage.kg) >= 1)) ticks.push(v)
  const months: { x: number; label: string }[] = []
  const start = addDays(today, x0)
  for (let d = new Date(start.getFullYear(), start.getMonth() + (start.getDate() === 1 ? 0 : 1), 1); ; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const x = Math.round((d.getTime() - Date.parse(`${today}T00:00:00`)) / DAY)
    if (x > x1) break
    months.push({ x, label: MONTHS[d.getMonth()]! })
  }
  const axisY = goal !== null ? Y(goal) : height - pb

  let band = ''
  let trend = ''
  if (forecast && width > 0) {
    const steps = 40
    const xs = Array.from({ length: steps + 1 }, (_, i) => (x1 * i) / steps)
    const upper = xs.map((x) => `${X(x).toFixed(1)},${Y(clampY(forecast.at(x) + forecast.band(x))).toFixed(1)}`)
    const lower = xs.map((x) => `${X(x).toFixed(1)},${Y(clampY(forecast.at(x) - forecast.band(x))).toFixed(1)}`).reverse()
    band = [...upper, ...lower].join(' ')
    const end = goalX !== null ? Math.min(goalX, x1) : x1
    trend = `${X(0).toFixed(1)},${Y(clampY(forecast.at(0))).toFixed(1)} ${X(end).toFixed(1)},${Y(clampY(forecast.at(end))).toFixed(1)}`
  }
  const last = history[history.length - 1]!

  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Body weight, 7-day average, with trend and goal">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={pl} x2={width - pr} y1={Y(v)} y2={Y(v)} stroke="var(--viz-grid)" strokeWidth={0.8} />
              <text x={pl - 6} y={Y(v) + 3.5} fontSize={10} textAnchor="end" fill="var(--viz-muted)">{v}</text>
            </g>
          ))}
          {band && <polygon points={band} fill="var(--viz-muted)" fillOpacity={0.16} />}
          {goal === null && <line x1={pl} x2={width - pr} y1={axisY} y2={axisY} stroke="var(--viz-grid)" />}
          {months.map((m) => (
            <g key={m.x}>
              <line x1={X(m.x)} x2={X(m.x)} y1={axisY} y2={axisY + 5} stroke="var(--viz-muted)" />
              <text x={X(m.x)} y={height - 4} fontSize={10} textAnchor="middle" fill="var(--viz-muted)">{m.label}</text>
            </g>
          ))}
          <polyline fill="none" stroke="var(--viz-s1)" strokeWidth={2.4} strokeLinejoin="round" points={shown.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ')} />
          {trend && <polyline fill="none" stroke="var(--viz-s1)" strokeOpacity={0.5} strokeWidth={2} points={trend} />}
          {marker && marker.x >= x0 && marker.x <= x1 && (
            <g className="text-blue-600 dark:text-blue-400">
              <line x1={X(marker.x)} x2={X(marker.x)} y1={pt} y2={axisY} stroke="currentColor" strokeWidth={1.4} strokeDasharray="4 3" />
              <text x={X(marker.x) + (X(marker.x) > width - pr - 60 ? -4 : 4)} y={pt + 9} fontSize={10} fontWeight={600} fill="currentColor"
                textAnchor={X(marker.x) > width - pr - 60 ? 'end' : 'start'}>{marker.label}</text>
            </g>
          )}
          <circle cx={X(last.x)} cy={Y(last.y)} r={4} fill="var(--viz-s1)" />
          {stage && (
            <g className="text-emerald-700 dark:text-emerald-400" opacity={stage.reachedX !== null ? 0.6 : 1}>
              <line x1={pl} x2={width - pr} y1={Y(stage.kg)} y2={Y(stage.kg)} stroke="currentColor" strokeWidth={1.2} strokeDasharray="4 3" />
              <text x={width - pr} y={Y(stage.kg) - 5} fontSize={11} fontWeight={600} fill="currentColor" textAnchor="end">{stage.kg} kg</text>
              {stage.reachedX === null && stage.inDays !== null && stage.inDays <= x1 && <circle cx={X(stage.inDays)} cy={Y(stage.kg)} r={4} fill="var(--viz-surface)" stroke="currentColor" strokeWidth={2} />}
              {stage.reachedX !== null && stage.reachedX >= x0 && <g transform={`translate(${X(stage.reachedX)},${Y(stage.kg)})`}>
                <circle r={5} fill="currentColor" /><path d="M-2.5 0 l1.8 1.8 l3.4 -3.6" stroke="#fff" strokeWidth={1.4} fill="none" /></g>}
            </g>
          )}
          {goal !== null && (
            <g className="text-emerald-700 dark:text-emerald-400">
              <line x1={pl} x2={width - pr} y1={axisY} y2={axisY} stroke="currentColor" strokeWidth={1.2} />
              <text x={width - pr} y={axisY - 5} fontSize={11} fontWeight={600} fill="currentColor" textAnchor="end">{goal} kg</text>
              {goalX !== null && goalX <= x1 && <circle cx={X(goalX)} cy={axisY} r={4} fill="var(--viz-surface)" stroke="currentColor" strokeWidth={2} />}
            </g>
          )}
        </svg>
      )}
    </div>
  )
}

// --- progression ----------------------------------------------------------------------------

const STATUS: Record<ProgressStatus, { label: string; className: string }> = {
  strong: { label: 'Strong', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  good: { label: 'Good', className: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
  // Plateau, grey (decision 5 November 2026): holding a weight for a while is normal, not a warning
  stalled: { label: 'Plateau', className: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  flat: { label: 'Flat', className: 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400' },
  lower: { label: 'Lower', className: 'bg-orange-50 text-orange-700 dark:bg-orange-950 dark:text-orange-300' },
  new: { label: 'New', className: 'bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300' },
}

const shortDay = { format: (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}` }

function changeText(r: PlanProgressRow): string {
  if (r.status === 'stalled' && r.since) return `since ${shortDay.format(new Date(r.since))}`
  if (!r.latest) return 'first workout'
  if (r.changePct === null) return ''
  return r.changePct === 0 ? '±0 %' : `${r.changePct > 0 ? '+' : '−'}${Math.abs(r.changePct)} %`
}

/** Compact rules behind the table (decision 5 November 2026: info on tap instead of a guide page). */
function ProgressionInfo() {
  return (
    <Popover ariaLabel="How progression works" align="right" label={<span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px]">i</span>}>
      {() => (
        <span className="block w-64 text-left text-xs leading-snug text-zinc-700 dark:text-zinc-200">
          <span className="mb-1 block font-semibold">Next weight</span>
          <span className="block">Top set reaches Max reps → next workout one step heavier. Back-off sets don’t count.</span>
          <span className="block">No top set: every set must reach Max reps.</span>
          <span className="block">Twice below Min reps at the same weight → one step lighter.</span>
          <span className="mt-2 mb-1 block font-semibold">Table</span>
          <span className="block">Change: estimated max (weight and reps) against 4 weeks ago.</span>
          <span className="block">Strong ≥ +10 % · Good up · Flat within ±2.5 % · Lower down</span>
          <span className="block">Plateau: no new best in the last 4 workouts · New: fewer than 3 workouts</span>
        </span>
      )}
    </Popover>
  )
}

function ProgressionCard({ now, className }: { now: Date; className?: string }) {
  const rows = useLiveQuery(() => loadPlanProgress(now), [now])
  // A row opens the progression sheet of the exercise with all variants (decision 5 November 2026)
  const [open, setOpen] = useState<string | null>(null)
  if (rows === undefined) return null
  return (
    <Card title="Progression" aside={<span className="flex items-center gap-1.5"><span className="hidden sm:inline">Top set per workout · current plan · </span>last 4 weeks<ProgressionInfo /></span>} className={className}>
      {rows.length === 0 ? <Empty>No exercise of the active workouts trained yet.</Empty> : (
        <table className="w-full text-[13px] tabular-nums">
          <thead>
            <tr className="border-b border-zinc-100 text-left text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              <th className="py-1.5 pr-2 font-medium">Exercise</th>
              <th className="px-1 py-1.5 font-medium whitespace-nowrap">4 wk ago</th>
              <th className="px-1 py-1.5 font-medium">Today</th>
              <th className="hidden px-1 py-1.5 font-medium sm:table-cell">Trend</th>
              <th className="hidden px-1 py-1.5 text-right font-medium sm:table-cell">Change</th>
              <th className="py-1.5 pl-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.mainId} onClick={() => setOpen(r.mainId)} className="cursor-pointer border-b border-zinc-100 last:border-0 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50">
                <td className="py-2 pr-2">
                  <button onClick={(e) => { e.stopPropagation(); setOpen(r.mainId) }} className="block text-left font-semibold">{r.title}</button>
                  {r.subtitle && <span className="hidden text-xs text-zinc-500 sm:block dark:text-zinc-400">{r.subtitle}</span>}
                </td>
                <td className="px-1 py-2 whitespace-nowrap text-zinc-500 dark:text-zinc-400">{r.first && r.series.length > 1 ? formatTopSet(r.first, r.unilateral) : '–'}</td>
                <td className="px-1 py-2 font-semibold whitespace-nowrap">{r.latest ? formatTopSet(r.latest, r.unilateral) : '–'}</td>
                <td className="hidden px-1 py-2 sm:table-cell">{r.series.length > 1 ? <Sparkline values={r.series} width={110} height={26} /> : <span className="text-zinc-400">–</span>}</td>
                <td className="hidden px-1 py-2 text-right whitespace-nowrap text-zinc-500 sm:table-cell dark:text-zinc-400">{changeText(r)}</td>
                <td className="py-2 pl-2 whitespace-nowrap"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS[r.status].className}`}>{STATUS[r.status].label}</span><span className="ml-1.5 text-zinc-400" aria-hidden="true">›</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <ProgressionSheet exerciseId={open} includeVariants onClose={() => setOpen(null)} />}
    </Card>
  )
}

// --- training ---------------------------------------------------------------------------------

function TrainingCard({ userId, now }: { userId: string; now: Date }) {
  const data = useLiveQuery(loadAnalytics, [])
  const goal = useLiveQuery(getWeeklyGoal, []) ?? DEFAULT_WEEKLY_GOAL
  const [editing, setEditing] = useState(false)
  if (data === undefined) return null
  const strength = data.workouts.filter((w) => w.strength).sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const first = strength[0]
  if (!first) return <Card title="Training"><Empty>No finished workouts yet.</Empty></Card>
  const weeks = Math.max(1, Math.ceil((now.getTime() - Date.parse(first.startedAt)) / (7 * DAY)))
  const summary = weeklyGoal(data.workouts, weeks, now, goal)
  const met = summary.weeks.filter((w) => w.met).length
  const minutes = strength.map((w) => (Date.parse(w.finishedAt) - Date.parse(w.startedAt)) / 60_000).filter((m) => m > 0)
  const avg = minutes.length ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null
  const since = new Date(first.startedAt)
  return (
    <Card title="Training" aside={`since ${shortDay.format(since)}`}>
      <div className="grid grid-cols-2 gap-2.5">
        <Tile label="Training since" value={shortDay.format(since)} sub={`${weeks} ${weeks === 1 ? 'week' : 'weeks'}`} />
        <Tile label="Workouts" value={String(strength.length)} sub="finished" />
        <Tile label="Per week" value={(strength.length / weeks).toFixed(1)} sub={
          <button onClick={() => setEditing(true)} className="text-left underline decoration-dotted underline-offset-2">{met} of {weeks} weeks at goal ({goal.strength})</button>
        } />
        <Tile label="Avg duration" value={avg === null ? '–' : String(avg)} unit={avg === null ? undefined : 'min'} />
      </div>
      {editing && <WeeklyGoalEditor goal={goal} onSave={(g) => void saveWeeklyGoal(userId, g).then(() => setEditing(false))} onCancel={() => setEditing(false)} />}
    </Card>
  )
}

function Stepper({ label, value, min, max, format, onChange }: {
  label: string
  value: number
  min: number
  max: number
  format: (n: number) => string
  onChange: (n: number) => void
}) {
  const btn = 'h-9 w-9 rounded-md bg-zinc-100 text-lg disabled:opacity-30 dark:bg-zinc-800'
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm">{label}</span>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={`${label} minus`} disabled={value <= min} onClick={() => onChange(value - 1)} className={btn}>−</button>
        <span className="w-16 text-center text-sm font-semibold tabular-nums">{format(value)}</span>
        <button type="button" aria-label={`${label} plus`} disabled={value >= max} onClick={() => onChange(value + 1)} className={btn}>+</button>
      </div>
    </div>
  )
}

function WeeklyGoalEditor({ goal, onSave, onCancel }: { goal: WeeklyGoal; onSave: (g: WeeklyGoal) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(goal)
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-xl bg-zinc-100/70 p-3 dark:bg-zinc-800/60">
      <Stepper label="Strength per week" value={draft.strength} min={1} max={7} format={String} onChange={(n) => setDraft({ ...draft, strength: n })} />
      <Stepper label="Runs per week" value={draft.run} min={0} max={7} format={(n) => (n === 0 ? 'optional' : String(n))} onChange={(n) => setDraft({ ...draft, run: n })} />
      <div className="mt-1 flex gap-2">
        <button onClick={onCancel} className="flex-1 rounded-lg py-2 text-sm">Cancel</button>
        <button onClick={() => onSave(draft)} className="flex-1 rounded-lg bg-accent py-2 text-sm font-semibold text-accent-fg">Save</button>
      </div>
    </div>
  )
}

// --- reports ------------------------------------------------------------------------------------

const monthShort = { format: (d: Date) => MONTHS[d.getMonth()]! }

function ReportRow({ report: r, onOpen }: { report: WorkoutReport; onOpen: (id: string) => void }) {
  const t = r.totals
  const d = new Date(r.workout.started_at)
  const pace = paceSeconds(t.runS, t.distanceKm)
  return (
    <button onClick={() => onOpen(r.workout.id)} className="flex w-full items-center gap-3 border-b border-zinc-100 py-2.5 text-left last:border-0 dark:border-zinc-800">
      <span className="w-10 shrink-0 rounded-lg bg-zinc-100 py-1 text-center dark:bg-zinc-800">
        <span className="block text-[15px] leading-tight font-semibold tabular-nums">{d.getDate()}</span>
        <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">{monthShort.format(d)}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{r.name}</span>
        <span className="block text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
          {r.kind === 'run'
            ? `${t.distanceKm.toFixed(1)} km · ${formatDuration(t.runS)}${pace !== null ? ` · ${formatDuration(pace)} /km` : ''}`
            : `${formatMinutes(t.durationS)} · ${t.sets} sets`}
        </span>
      </span>
      {r.kind === 'strength' && <ChangeChips report={r} />}
    </button>
  )
}

function ReportList({ limit, onOpen, onAll, className = '' }: { limit?: number; onOpen: (id: string) => void; onAll?: () => void; className?: string }) {
  const reports = useLiveQuery(workoutReports, [])
  if (reports === undefined) return null
  const shown = limit ? reports.slice(0, limit) : reports
  return (
    <Card title="Workout reports" className={className}
      aside={onAll && reports.length > shown.length ? <button onClick={onAll} className="font-medium">All {reports.length} ›</button> : `${reports.length} workouts`}>
      {shown.length === 0 ? <Empty>No finished workouts yet.</Empty> : shown.map((r) => <ReportRow key={r.workout.id} report={r} onOpen={onOpen} />)}
    </Card>
  )
}

// --- gym crowd ----------------------------------------------------------------------------------

function CrowdCard({ className = '' }: { className?: string }) {
  const data = useLiveQuery(loadAnalytics, [])
  if (data === undefined) return null
  return <CrowdDetails data={data} className={className} />
}

// Range of the ratings (decision Rodrigo, 20 November 2026): 3 months by default, 1 year or all
const CROWD_RANGES = [
  { key: '3m', label: '3 months', months: 3 },
  { key: '1y', label: '1 year', months: 12 },
  { key: 'all', label: 'All', months: null },
] as const
type CrowdRange = (typeof CROWD_RANGES)[number]['key']

function crowdFrom(range: CrowdRange): number {
  const months = CROWD_RANGES.find((r) => r.key === range)!.months
  if (months === null) return 0
  const d = new Date()
  d.setMonth(d.getMonth() - months)
  return d.getTime()
}

function CrowdDetails({ data, className }: { data: AnalyticsData; className: string }) {
  const [range, setRange] = useState<CrowdRange>('3m')
  const grid = crowdGrid(data.workouts, crowdFrom(range))
  const slot = (i: number) => CROWD_SLOTS[i]!.label
  const quietest = grid.best ? `quietest so far: ${WEEKDAYS[grid.best.weekday]} ${slot(grid.best.slot)}` : ''
  return (
    <details className={`card group p-4 ${className}`}>
      <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="text-sm font-semibold">Gym crowd</span>
          <span className="hidden truncate text-xs text-zinc-500 sm:inline dark:text-zinc-400">{quietest}</span>
        </span>
        <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400"><span className="group-open:hidden">Show ›</span><span className="hidden group-open:inline">Hide</span></span>
      </summary>
      <div className="mt-3">
        <span className="mb-3 inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800" role="group" aria-label="Crowd range">
          {CROWD_RANGES.map((r) => (
            <button key={r.key} onClick={() => setRange(r.key)} aria-pressed={range === r.key}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${range === r.key ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-100' : 'text-zinc-500 dark:text-zinc-400'}`}>
              {r.label}
            </button>
          ))}
        </span>
        {grid.ratings === 0 ? <Empty>{range === 'all' ? 'No ratings yet. Rate the crowd at the end of a workout.' : 'No ratings in this range.'}</Empty> : (
          <>
            <Heatmap
              rows={[...WEEKDAYS]}
              cols={CROWD_SLOTS.map((s) => s.label)}
              legend={['Empty', 'Packed']}
              cells={grid.cells.map((row) =>
                row.map((c) => ({
                  key: `${c.weekday}-${c.slot}`,
                  level: c.avg === null ? null : Math.min(5, Math.max(1, Math.ceil(c.avg / 2))),
                  text: c.avg === null ? '' : c.avg.toFixed(1).replace(/\.0$/, ''),
                  tooltip: c.avg === null
                    ? `${WEEKDAYS[c.weekday]} ${slot(c.slot)}: no ratings`
                    : `${WEEKDAYS[c.weekday]} ${slot(c.slot)}: ${c.avg.toFixed(1)} (${CROWD_LABEL[Math.round(c.avg)]}), ${c.count} ${c.count === 1 ? 'rating' : 'ratings'}`,
                })),
              )}
            />
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {grid.ratings} {grid.ratings === 1 ? 'rating' : 'ratings'}, 1 = empty, 10 = packed. A rating counts for the whole workout, from start to end.
            </p>
          </>
        )}
      </div>
    </details>
  )
}
