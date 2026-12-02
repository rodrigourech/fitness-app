import { describe, expect, it } from 'vitest'
import { homeOrder, MAIN_DAY_A, MAIN_DAY_B, suggestWorkout, type StartCard } from './home'

const cards: StartCard[] = [
  { id: 'run', name: 'Run', lastDone: null },
  { id: MAIN_DAY_B, name: 'Main Day B', lastDone: null },
  { id: MAIN_DAY_A, name: 'Main Day A', lastDone: null },
  { id: 'bonus', name: 'Bonus Day', lastDone: null },
]
const finished = (id: string, day: number) => ({ template_id: id, finished_at: `2026-10-${String(day).padStart(2, '0')}T12:00:00Z`, deleted_at: null })

describe('home workout suggestion', () => {
  it('starts with A independently of the manual workout order', () => {
    expect(suggestWorkout(cards, [])?.card.id).toBe(MAIN_DAY_A)
  })
  it('alternates after the latest completed main workout', () => {
    expect(suggestWorkout(cards, [finished(MAIN_DAY_A, 10), finished(MAIN_DAY_B, 9)])).toMatchObject({ card: { id: MAIN_DAY_B }, after: 'Main Day A' })
    expect(suggestWorkout(cards, [finished(MAIN_DAY_A, 10), finished(MAIN_DAY_B, 11)])?.card.id).toBe(MAIN_DAY_A)
  })
  it('ignores more recent bonus, run, unfinished and deleted workouts', () => {
    const history = [finished(MAIN_DAY_A, 8), finished('bonus', 9), finished('run', 10),
      { ...finished(MAIN_DAY_B, 11), deleted_at: '2026-10-12T12:00:00Z' },
      { ...finished(MAIN_DAY_B, 12), finished_at: null }]
    expect(suggestWorkout(cards, history)?.card.id).toBe(MAIN_DAY_B)
  })
  it('uses stable IDs after renaming a main template', () => {
    const renamed = cards.map(c => c.id === MAIN_DAY_A ? { ...c, name: 'Strength A' } : c)
    expect(suggestWorkout(renamed, [finished(MAIN_DAY_A, 10)])).toMatchObject({ card: { id: MAIN_DAY_B }, after: 'Strength A' })
  })
  it('never suggests an archived or deleted template absent from the active cards', () => {
    expect(suggestWorkout(cards.filter(c => c.id !== MAIN_DAY_B), [finished(MAIN_DAY_A, 10)])?.card.id).toBe(MAIN_DAY_A)
  })
  it('handles custom plans and an empty active list', () => {
    expect(suggestWorkout([cards[0]!], [])?.card.id).toBe('run')
    expect(suggestWorkout([cards[0]!, cards[3]!], [])?.card.id).toBe('bonus')
    expect(suggestWorkout([], [])).toBeNull()
  })
  it('recognises new Full Body A/B templates and continues after the archived ones (2 December 2026)', () => {
    const now: StartCard[] = [
      { id: 'run', name: 'Run', lastDone: null },
      { id: 'newA', name: 'Full Body A', lastDone: null },
      { id: 'newB', name: 'Full Body B', lastDone: null },
      { id: 'home', name: 'Home Workout', lastDone: null },
    ]
    expect(suggestWorkout(now, [])?.card.id).toBe('newA')
    // Last main workout on the old (archived) A: B is next
    expect(suggestWorkout(now, [finished(MAIN_DAY_B, 26), finished(MAIN_DAY_A, 30), finished('run', 31)])).toMatchObject({ card: { id: 'newB' }, after: 'Full Body A' })
    // Recognised by the name snapshot when the template is neither the new nor a known old one
    expect(suggestWorkout(now, [{ template_id: 'x', template_name_snapshot: 'Full Body B', finished_at: '2026-12-01T10:00:00Z', deleted_at: null }])?.card.id).toBe('newA')
    expect(suggestWorkout(now, [finished('newA', 1), { ...finished('newB', 2), finished_at: '2026-12-02T10:00:00Z' }])?.card.id).toBe('newA')
  })
  it('puts Run last in the Home picker', () => {
    expect(homeOrder(cards).map((c) => c.id)).toEqual([MAIN_DAY_B, MAIN_DAY_A, 'bonus', 'run'])
  })
})
