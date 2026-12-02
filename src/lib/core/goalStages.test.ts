import { describe, expect, it } from 'vitest'
import { weightSeries } from './body'
import { goalStages } from './goalStages'
import { parseGoalPlan } from './settings'
import type { BodyWeight } from './rows'

const row = (day: string, kg: number): BodyWeight => ({ id: day, user_id: 'u', measured_on: day, weight_kg: kg, condition: 'morning_fasted', note: null,
  created_at: `${day}T07:00:00Z`, updated_at: `${day}T07:00:00Z`, deleted_at: null } as BodyWeight)
const days = (start: number, kgs: number[]) => kgs.map((kg, i) => row(`2026-12-${String(start + i).padStart(2, '0')}`, kg))

describe('goal in two stages', () => {
  it('parses the plan and keeps old values as a single goal', () => {
    expect(parseGoalPlan({ kg: 80, stage1: 82 })).toEqual({ goal: 80, stage1: 82 })
    expect(parseGoalPlan({ kg: 82 })).toEqual({ goal: 82, stage1: null })
    expect(parseGoalPlan({ kg: 80, stage1: 80 })).toEqual({ goal: 80, stage1: null })
    expect(parseGoalPlan({ stage1: 82 })).toBeNull()
  })
  it('stays on Stage 1 and shows the first weigh-in below it before the average follows', () => {
    const s = weightSeries([row('2026-09-01', 88.2), ...days(1, [83, 82.6, 82.4, 81.9, 82.3])])
    expect(goalStages(s, { goal: 80, stage1: 82 })).toEqual({ reachedOn: null, firstBeyond: { date: '2026-12-04', kg: 81.9 }, target: 82, stage: 1 })
  })
  it('counts Stage 1 when the rounded 7-day average is below it, and keeps it reached', () => {
    const s = weightSeries([row('2026-09-01', 88.2), ...days(1, [82.2, 81.9, 81.8, 81.7, 81.8, 81.8, 81.9, 82.4])])
    const st = goalStages(s, { goal: 80, stage1: 82 })
    expect(st.reachedOn).toBe('2026-12-04')
    expect(st).toMatchObject({ target: 80, stage: 2 })
  })
  it('works without a stage and for gaining', () => {
    const s = weightSeries(days(1, [70, 71, 72.5]))
    expect(goalStages(s, { goal: 75, stage1: null })).toMatchObject({ stage: null, target: 75 })
    expect(goalStages(s, { goal: 75, stage1: 72 }).firstBeyond).toEqual({ date: '2026-12-03', kg: 72.5 })
  })
})
