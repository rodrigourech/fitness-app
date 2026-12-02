import type { Workout } from './db'

export interface StartCard {
  id: string
  name: string
  lastDone: string | null
  exerciseCount?: number
}

// IDs from migration 0013 (Main Day A/B, later Full Body A/B until 2 December 2026). Since 2 December 2026 the main
// days are new templates (the old ones are archived as «… (until 2 Dec)»), so the rotation also recognises them by
// name: «Full Body A/B» or «Main Day A/B» (decision 2 December 2026, Rodrigo: Home always suggests A and B in turn).
export const MAIN_DAY_A = '3f38b1e8-3677-5043-9738-2205e2547f79'
export const MAIN_DAY_B = '1986dd1e-bcef-5189-8211-8ec6fc78ccc2'
const RUN = 'a18020c7-1785-5cde-b5e0-385af1addb82'

type History = Pick<Workout, 'template_id' | 'finished_at' | 'deleted_at'> & { template_name_snapshot?: string | null }
type Side = 'A' | 'B'

function sideOfName(name: string | null | undefined): Side | null {
  const m = /^(?:full body|main day) ([ab])\b/i.exec((name ?? '').trim())
  return m ? (m[1]!.toUpperCase() as Side) : null
}

function sideOfCard(c: StartCard): Side | null {
  return c.id === MAIN_DAY_A ? 'A' : c.id === MAIN_DAY_B ? 'B' : sideOfName(c.name)
}

export function isRun(c: StartCard): boolean {
  return c.id === RUN || /^(run|lauf)$/i.test(c.name.trim())
}

/** Home picker order (decision 2 December 2026): the workout order of the app, Run always last. */
export function homeOrder(cards: StartCard[]): StartCard[] {
  return [...cards.filter((c) => !isRun(c)), ...cards.filter(isRun)]
}

/** Only completed, non-deleted main workouts advance the A/B rotation; Run is never suggested while another workout exists. */
export function suggestWorkout(cards: StartCard[], history: History[]): { card: StartCard; after: string | null } | null {
  const a = cards.find((c) => sideOfCard(c) === 'A')
  const b = cards.find((c) => sideOfCard(c) === 'B')
  if (!a || !b) {
    const card = a ?? b ?? homeOrder(cards)[0]
    return card ? { card, after: null } : null
  }
  const side = (w: History): Side | null =>
    w.template_id === a.id || w.template_id === MAIN_DAY_A ? 'A'
      : w.template_id === b.id || w.template_id === MAIN_DAY_B ? 'B'
        : sideOfName(w.template_name_snapshot)
  const last = history
    .filter((w) => w.deleted_at === null && w.finished_at !== null && side(w) !== null)
    .sort((x, y) => Date.parse(y.finished_at!) - Date.parse(x.finished_at!))[0]
  if (!last) return { card: a, after: null }
  return side(last) === 'A' ? { card: b, after: a.name } : { card: a, after: b.name }
}
