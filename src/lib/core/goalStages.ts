// Goal in two stages (decision 2 December 2026): when Stage 1 counts as reached and the first weigh-in beyond it.
// Pure functions, shared by the app and the Food connector.
import type { BodyWeightPoint } from './body.ts'
import type { GoalPlan } from './settings.ts'

export interface StageStatus {
  /** Day (YYYY-MM-DD) on which the 7-day average, rounded to 0.1 kg, first passed Stage 1; null = not yet */
  reachedOn: string | null
  /** First single weigh-in beyond Stage 1 (shown as its own moment while the average is not there yet) */
  firstBeyond: { date: string; kg: number } | null
  /** Target the card works towards now: Stage 1 until reached, then the final goal */
  target: number
  /** 1 or 2 with a Stage 1, null for a single goal */
  stage: 1 | 2 | null
}

const round1 = (x: number) => Math.round(x * 10) / 10

/** series newest first, as weightSeries returns it. Losing: «beyond» means below; gaining: above. */
export function goalStages(series: BodyWeightPoint[], plan: GoalPlan): StageStatus {
  if (plan.stage1 === null) return { reachedOn: null, firstBeyond: null, target: plan.goal, stage: null }
  const start = series[series.length - 1]
  const down = start ? start.entry.weight_kg >= plan.stage1 : plan.stage1 > plan.goal
  const beyond = (x: number) => (down ? x < plan.stage1! : x > plan.stage1!)
  const oldest = [...series].reverse()
  const reached = oldest.find((p) => beyond(round1(p.avg7)))
  const first = oldest.find((p) => beyond(p.entry.weight_kg))
  return {
    reachedOn: reached?.entry.measured_on ?? null,
    firstBeyond: first ? { date: first.entry.measured_on, kg: first.entry.weight_kg } : null,
    target: reached ? plan.goal : plan.stage1,
    stage: reached ? 2 : 1,
  }
}
