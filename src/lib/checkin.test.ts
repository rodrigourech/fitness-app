import { describe, expect, it } from 'vitest'
import { checkinState, mondayOf } from './checkin'
import type { BodyMeasurement } from './db'

const m = (day: string, waist: number): BodyMeasurement => ({ id: day, user_id: 'u', measured_on: day, waist_cm: waist, body_fat_pct: null, note: null,
  created_at: `${day}T07:00:00Z`, updated_at: `${day}T07:00:00Z`, deleted_at: null })

describe('weekly check-in (decision 2 December 2026)', () => {
  it('finds the Monday of the week', () => {
    expect(mondayOf('2026-12-07')).toBe('2026-12-07')
    expect(mondayOf('2026-12-09')).toBe('2026-12-07')
    expect(mondayOf('2026-12-13')).toBe('2026-12-07')
  })
  it('is due from Monday until saved, snoozed until the next day, with photos on the first Monday', () => {
    const first = checkinState('2026-12-07', [m('2026-12-02', 94.5)], [{ measured_on: '2026-12-07', weight_kg: 83, deleted_at: null }], null)
    expect(first).toMatchObject({ due: true, onMonday: true, photos: true, weightToday: 83, done: null, previous: { measured_on: '2026-12-02' } })
    expect(checkinState('2026-12-07', [], [], '2026-12-08').due).toBe(false)
    expect(checkinState('2026-12-08', [], [], '2026-12-08')).toMatchObject({ due: true, onMonday: false })
    expect(checkinState('2026-12-14', [], [], null).photos).toBe(false)
    const saved = checkinState('2026-12-08', [m('2026-12-08', 94)], [], null)
    expect(saved).toMatchObject({ due: false, done: { measured_on: '2026-12-08' } })
  })
})
