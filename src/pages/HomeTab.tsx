import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { ColumnChart, LineChart } from '../components/Charts'
import AppIcon from '../components/AppIcon'
import { loadAnalytics, weeklyGoal } from '../lib/analytics'
import { PROGRESS_RANGES, volumeBars, weightPoints, type ProgressRange } from '../lib/progress'
import { readyToIncrease } from '../lib/progression'
import { bodyWeightSeries, todayLocal, type BodyWeightPoint } from '../lib/body'
import { goalStages } from '../lib/core/goalStages'
import { finishedWorkouts } from '../lib/history'
import { getGoalPlan, getWeeklyGoal, type GoalPlan } from '../lib/settings'
import { formatDuration } from '../lib/workout'
import { homeOrder, suggestWorkout, type StartCard } from '../lib/home'
import CheckinSheet, { CheckinCard } from '../components/CheckinSheet'
import { InjuryHomeCards, InjuryPage } from '../components/Injuries'
import { db } from '../lib/db'
import { addDay, injuryPeriods } from '../lib/core/injury'

export type HomeTarget = 'templates' | 'exercises' | 'history' | 'stats' | 'body' | 'photos' | 'trash' | 'account' | 'info'
interface Props {
  userId: string
  cards: StartCard[] | undefined
  running: boolean
  onStart: (templateId: string) => void
  onResume?: () => void
  onOpen: (target: HomeTarget) => void
}
const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const dateFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

async function loadSummary() {
  const [data, goal, workouts, weights, plan] = await Promise.all([loadAnalytics(), getWeeklyGoal(), finishedWorkouts(), bodyWeightSeries(), getGoalPlan()])
  const now = new Date()
  const goal12 = weeklyGoal(data.workouts, 12, now, goal)
  return {
    now, workouts: workouts.map(w => w.workout),
    sets: data.sets,
    firstSet: data.sets.reduce<number | null>((m, x) => { const t = Date.parse(x.date); return m === null || t < m ? t : m }, null),
    weights,
    ready: await readyToIncrease(), goal, week: goal12.thisWeek, streak: goal12.streak,
    last: workouts[0] ?? null, weight: weights[0] ?? null,
    stageLine: stageLine(weights, plan, now),
    weightWeekAgo: weights.find(w => Date.parse(w.entry.measured_on) <= now.getTime() - 7 * 86_400_000) ?? null,
    injuries: injuryPeriods(await db.injury.toArray(), todayLocal()),
  }
}

/** Stage of the goal on the body weight tile (decision 2 December 2026): kilos to the current stage, «Stage 1 reached» for 7 days. */
function stageLine(weights: BodyWeightPoint[], plan: GoalPlan | null, now: Date): string | null {
  if (!plan || plan.stage1 === null || !weights[0]) return null
  const st = goalStages(weights, plan)
  if (st.reachedOn && now.getTime() - Date.parse(`${st.reachedOn}T12:00:00`) < 7 * 86_400_000) return 'Stage 1 reached'
  const left = Math.abs(weights[0].avg7 - st.target)
  return `${left.toFixed(1)} kg to Stage ${st.stage}`
}

export default function HomeTab({ userId, cards, running, onStart, onResume, onOpen }: Props) {
  const [checkin, setCheckin] = useState(false)
  const [injuryId, setInjuryId] = useState<string | null>(null)
  const openInjury = useLiveQuery(async () => (injuryId ? db.injury.get(injuryId) : undefined), [injuryId])
  const today = todayLocal()
  const s = useLiveQuery(loadSummary, [])
  const [picked, setPicked] = useState<string | null>(null)
  const [visitedAt] = useState(() => new Date())
  const suggestion = cards && s ? suggestWorkout(cards, s.workouts) : null
  const selected = cards?.find(c => c.id === picked) ?? suggestion?.card
  const ready = s?.ready ?? []
  return (
    <div className="home-dashboard">
      <header className="home-intro"><p className="home-muted">{dateFormat.format(s?.now ?? visitedAt)}</p><h1>Your next rep<br />starts here.</h1><p className="home-muted">Your training, at a glance.</p></header>
      <section className="home-hero">
        <p className="home-kicker">{running ? 'Workout in progress' : 'Start a workout'}</p>
        {running ? <>
          <div className="home-hero-title"><h2>Keep going.</h2><AppIcon name="workout" /></div>
          <p className="home-muted">Your sets and rest timer are waiting for you.</p>
          <button onClick={onResume} className="home-primary">Resume workout <AppIcon name="arrow" /></button>
        </> : cards === undefined || (cards.length > 0 && !s) ? <p className="home-muted" role="status">Loading your workouts …</p> : selected ? <>
          <div className="home-hero-title"><h2>{selected.name}</h2><AppIcon name="workout" /></div>
          <p className="home-muted">{selected.exerciseCount !== undefined && `${selected.exerciseCount} ${selected.exerciseCount === 1 ? 'exercise' : 'exercises'} · `}{selected.lastDone ? `last ${dayFormat.format(new Date(selected.lastDone))}` : 'Not trained yet'}</p>
          <button onClick={() => onStart(selected.id)} className="home-primary">Start workout <AppIcon name="arrow" /></button>
          <div className="home-workout-picker" aria-label="Choose a workout">{homeOrder(cards).map(c => <button key={c.id} aria-pressed={selected.id === c.id} onClick={() => setPicked(c.id)}>{c.name}</button>)}</div>
          {selected.id === suggestion?.card.id && suggestion.after && <p className="home-suggestion">Suggested after {suggestion.after}</p>}
        </> : <>
          <div className="home-hero-title"><h2>Your first workout.</h2><AppIcon name="workout" /></div>
          <p className="home-muted">Create or restore a workout to get started.</p>
          <button onClick={() => onOpen('templates')} className="home-primary">Open workouts <AppIcon name="arrow" /></button>
        </>}
      </section>
      {checkin && <CheckinSheet userId={userId} today={today} onClose={() => setCheckin(false)} />}
      <div className="home-side">
      <InjuryHomeCards onOpen={setInjuryId} />
      {openInjury && <InjuryPage injury={openInjury} userId={userId} onClose={() => setInjuryId(null)} />}
      <CheckinCard userId={userId} today={today} onOpen={() => setCheckin(true)} />
      {s && <div className="home-summary-grid">
        <button onClick={() => onOpen('stats')} className="home-summary home-week">
          <span className="home-summary-label">This week <AppIcon name="calendar" /></span>
          <span className="home-metric">{s.week.strength} / {s.goal.strength}<small>strength</small></span>
          <span className="home-muted home-small">{s.goal.run > 0 ? `${s.week.run}/${s.goal.run} runs` : s.week.run ? `${s.week.run} ${s.week.run === 1 ? 'run' : 'runs'}` : 'Running optional'} · {s.week.met ? 'Goal met' : `${s.streak}-week streak`}</span>
          <span className="home-track" role="progressbar" aria-label="Weekly strength goal" aria-valuenow={Math.min(s.week.strength, s.goal.strength)} aria-valuemin={0} aria-valuemax={s.goal.strength}><span style={{ width: `${Math.min(100, s.week.strength / s.goal.strength * 100)}%` }} /></span>
          <span className="home-days">{s.week.days.map((d, i) => <span key={d.date} className={d.strength || d.run ? 'home-day-done' : ''} aria-label={`${d.date}: ${d.strength ? 'strength' : ''} ${d.run ? 'run' : ''}`}>{['M', 'T', 'W', 'T', 'F', 'S', 'S'][i]}</span>)}</span>
        </button>
        <button onClick={() => onOpen('body')} className="home-summary home-weight">
          <span className="home-summary-label">Body weight <AppIcon name="scale" /></span>
          {s.weight ? <><span className="home-metric">{s.weight.entry.weight_kg.toFixed(1)}<small>kg</small></span><span className="home-muted home-small">7-day avg {s.weight.avg7.toFixed(1)} kg</span><span className="home-weight-change">{s.weightWeekAgo ? `${signed(s.weight.avg7 - s.weightWeekAgo.avg7)} in 7 days` : dayFormat.format(new Date(`${s.weight.entry.measured_on}T12:00:00`))}</span>{s.stageLine && <span className="home-small home-weight-stage">{s.stageLine}</span>}<span className="home-small home-weight-link">Log weight <AppIcon name="arrow" /></span></> : <><span className="home-metric home-empty-metric">Log weight</span><span className="home-muted home-small">Track your first measurement</span></>}
        </button>
      </div>}
      {/* Weight steps and, for bodyweight and timed exercises, the next stage of the movement (decision 23 November 2026) */}
      {([['Increase weight next time', ready.filter(r => !r.stage)], ['Next stage next time', ready.filter(r => r.stage)]] as const).map(([title, list]) => list.length > 0 && (
        <section key={title} className="home-progression"><AppIcon name="up" /><div><h2>{title}</h2><ul>{list.map(r => <li key={`${r.templateId}/${r.exerciseId}`}>{r.name}<span className="home-muted home-small">{r.templateName}</span></li>)}</ul></div></section>
      ))}
      {s?.last && <button onClick={() => onOpen('history')} className="home-panel home-last">
        <span className="home-panel-heading"><span className="home-kicker">Last workout</span><AppIcon name="chevron" /></span>
        <span className="home-last-title"><strong>{s.last.workout.template_name_snapshot ?? 'Workout'}</strong><span className="home-muted home-small">{dayFormat.format(new Date(s.last.workout.started_at))}</span></span>
        <span className="home-last-stats"><span><b>{s.last.durationS !== null ? formatDuration(s.last.durationS) : '–'}</b><small>Duration</small></span><span><b>{s.last.volume > 0 ? `${Math.round(s.last.volume).toLocaleString('en-GB')} kg` : '–'}</b><small>Volume</small></span><span><b>{s.last.sets} sets</b><small>{s.last.exercises} {s.last.exercises === 1 ? 'exercise' : 'exercises'}</small></span></span>
      </button>}
      <div className="home-quick-actions"><button onClick={() => onOpen('history')}><AppIcon name="history" />History</button><button onClick={() => onOpen('trash')}><AppIcon name="trash" />Trash</button><button onClick={() => onOpen('account')}><AppIcon name="body" />Account</button></div>
      <button onClick={() => onOpen('info')} className="home-panel home-shortcut"><AppIcon name="guide" /><span><strong>Training guide</strong><small>Rep ranges, warm-up hints &amp; how progression works</small></span><AppIcon name="chevron" /></button>
      </div>
      {s && <TrendCard s={s} />}
    </div>
  )
}

function signed(v: number): string {
  const r = Math.round(v * 10) / 10
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(1)} kg`
}
type Trend = 'weight' | 'training'
function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try { const v = localStorage.getItem(key); return allowed.includes(v as T) ? v as T : fallback } catch { return fallback }
}
function store(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* per-device convenience */ } }
const shortDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const weekdayShort = new Intl.DateTimeFormat('en-GB', { weekday: 'short' })

/** Your progress: tabs Volume and Body weight, range 1w · 1m · 3m · 6m · All (decision 19 October 2026). */
function TrendCard({ s }: { s: Awaited<ReturnType<typeof loadSummary>> }) {
  const [trend, setTrend] = useState<Trend>(() => stored('home-trend', ['training', 'weight'] as const, 'training'))
  const [range, setRange] = useState<ProgressRange>(() => stored('home-range', PROGRESS_RANGES.map(r => r.key), '3m'))
  function pick(t: Trend) { setTrend(t); store('home-trend', t) }
  function pickRange(r: ProgressRange) { setRange(r); store('home-range', r) }
  const day = (d: string) => new Date(`${d}T12:00:00`)
  const bars = trend === 'training' ? volumeBars(s.sets, range, s.now, s.firstSet) : []
  const points = trend === 'weight' ? weightPoints(s.weights, range, s.now) : []
  const perWorkout = range === '1w'
  // Injury periods shaded behind the volume (decision 7 December 2026: rehab sets do not count for the volume)
  const injured = (from: string, to: string) => s.injuries.some(p => p.from <= to && p.to >= from)
  const swatch = 'inline-block h-2.5 w-3.5 rounded-sm align-[-1px] mr-1.5'
  return <section className="home-panel home-trend">
    <div className="home-panel-heading"><h2>Your progress</h2></div>
    <div className="home-trend-switch" role="group" aria-label="Progress chart"><button aria-pressed={trend === 'training'} onClick={() => pick('training')}>Volume · kg</button><button aria-pressed={trend === 'weight'} onClick={() => pick('weight')}>Body weight</button></div>
    <div className="home-range-switch" role="group" aria-label="Time range">{PROGRESS_RANGES.map(r => <button key={r.key} aria-pressed={range === r.key} onClick={() => pickRange(r.key)}>{r.label}</button>)}</div>
    {trend === 'training' ? bars.every(b => b.value === 0) ? <p className="py-6 text-center text-sm text-zinc-500">No workouts in this period.</p> : <ColumnChart
      label={perWorkout ? 'Working-set volume in kg per workout, last 7 days' : 'Working-set volume in kg per week'} height={160} formatY={v => v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(Math.round(v))}
      columns={bars.map(b => ({ key: b.key, shaded: injured(b.date, perWorkout ? b.date : addDay(b.date, 6)), label: perWorkout ? weekdayShort.format(day(b.date)) : shortDay.format(day(b.date)), value: b.value, faded: b.current, tooltip: `${perWorkout ? dayFormat.format(day(b.date)) : `Week of ${shortDay.format(day(b.date))}`}: ${Math.round(b.value).toLocaleString('en-GB')} kg` }))}
    /> : points.length < 2 ? <p className="py-6 text-center text-sm text-zinc-500">Log your weight on a few days to see the trend.</p> : <LineChart
      label={perWorkout ? 'Body weight in kg per day, last 7 days' : '7-day average body weight in kg'} formatY={v => v.toFixed(1)} height={160}
      points={points.map(p => ({ x: day(p.date).getTime(), y: p.kg, tooltip: `${dayFormat.format(day(p.date))}: ${p.measured.toFixed(1)} kg${perWorkout ? '' : ` (avg ${p.kg.toFixed(1)})`}` }))}
    />}
    <p className="home-muted home-small home-legend">{trend === 'training'
      ? <>{perWorkout ? <span><i className={swatch} style={{ background: 'var(--viz-s1)' }} />Volume per workout</span> : <><span><i className={swatch} style={{ background: 'var(--viz-s1)' }} />Volume per week</span><span><i className={swatch} style={{ background: 'var(--viz-s1)', opacity: 0.45 }} />This week</span></>}{bars.some(b => injured(b.date, perWorkout ? b.date : addDay(b.date, 6))) && <span><i className={swatch} style={{ background: 'var(--viz-injury)', outline: '1px solid var(--viz-injury-line)' }} />Injury</span>}</>
      : <span><i className={swatch} style={{ background: 'var(--viz-s1)' }} />{perWorkout ? 'Weight per day · kg' : '7-day average · kg'}</span>}</p>
  </section>
}
