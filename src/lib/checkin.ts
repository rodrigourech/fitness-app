// Weekly check-in (Änderungsauftrag 2 December 2026, claude/auftrag-weekly-checkin.md). Every Monday the app asks for
// waist and body fat; the weight comes from that morning's weigh-in. «Remind me tomorrow» hides the card until the next
// day, as often as needed, until the week is saved; the snooze is a setting, so it holds on every device. Photos on the
// first Monday of the month. Saved with the actual day of the measurement.
import { db, type BodyMeasurement, type BodyWeight, type UserSetting } from './db'
import { addDaysKey } from './food'
import { saveRows } from './sync'

const CHECKIN_ID = '5d2e8a41-7c3b-4f69-9a1e-0b6c4d8f2e37'

/** Monday of the week of a day (YYYY-MM-DD). */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`)
  return addDaysKey(day, -((d.getUTCDay() + 6) % 7))
}

export interface CheckinState {
  /** The week still needs a check-in and it is not snoozed for today */
  due: boolean
  monday: string
  /** Today is the Monday itself */
  onMonday: boolean
  /** First Monday of the month: photos too */
  photos: boolean
  /** This morning's weigh-in, taken over automatically */
  weightToday: number | null
  /** Already saved this week */
  done: BodyMeasurement | null
  previous: BodyMeasurement | null
}

/** Pure: state of the check-in for a day. */
export function checkinState(today: string, measurements: BodyMeasurement[], weights: Pick<BodyWeight, 'measured_on' | 'weight_kg' | 'deleted_at'>[], snoozedUntil: string | null): CheckinState {
  const monday = mondayOf(today)
  const live = measurements.filter((m) => m.deleted_at === null).sort((a, b) => b.measured_on.localeCompare(a.measured_on))
  const done = live.find((m) => m.measured_on >= monday && m.measured_on <= today) ?? null
  const previous = live.find((m) => m.measured_on < monday) ?? null
  const w = weights.find((x) => x.deleted_at === null && x.measured_on === today)
  return {
    due: !done && (snoozedUntil === null || snoozedUntil <= today),
    monday,
    onMonday: today === monday,
    photos: Number(monday.slice(8)) <= 7,
    weightToday: w ? w.weight_kg : null,
    done,
    previous,
  }
}

export async function getCheckinSnooze(): Promise<string | null> {
  const row = await db.user_setting.get(CHECKIN_ID)
  const v = row && row.deleted_at === null ? (row.value as { snoozed_until?: unknown } | null) : null
  return typeof v?.snoozed_until === 'string' ? v.snoozed_until : null
}

/** «Remind me tomorrow» / «Do it tomorrow»: hidden until the next day. */
export async function snoozeCheckin(userId: string, today: string): Promise<void> {
  const existing = await db.user_setting.get(CHECKIN_ID)
  const ts = new Date().toISOString()
  const value = { snoozed_until: addDaysKey(today, 1) }
  const row: UserSetting = existing
    ? { ...existing, value, deleted_at: null }
    : { id: CHECKIN_ID, user_id: userId, key: 'weekly_checkin', value, created_at: ts, updated_at: ts, deleted_at: null }
  await saveRows('user_setting', [row])
}

/** Saves the measurements of a day; a second save on the same day updates the row. */
export async function saveMeasurement(userId: string, day: string, waist: number | null, fat: number | null): Promise<void> {
  const existing = (await db.body_measurement.where('measured_on').equals(day).toArray()).find((m) => m.deleted_at === null)
  const ts = new Date().toISOString()
  const values = { waist_cm: waist === null ? null : Math.round(waist * 2) / 2, body_fat_pct: fat === null ? null : Math.round(fat * 10) / 10 }
  const row: BodyMeasurement = existing
    ? { ...existing, ...values }
    : { id: crypto.randomUUID(), user_id: userId, measured_on: day, ...values, note: null, created_at: ts, updated_at: ts, deleted_at: null }
  await saveRows('body_measurement', [row])
}

export async function measurements(): Promise<BodyMeasurement[]> {
  return (await db.body_measurement.toArray()).filter((m) => m.deleted_at === null).sort((a, b) => b.measured_on.localeCompare(a.measured_on))
}

export async function loadCheckin(today: string): Promise<CheckinState> {
  const [ms, ws, snooze] = await Promise.all([db.body_measurement.toArray(), db.body_weight.where('measured_on').equals(today).toArray(), getCheckinSnooze()])
  return checkinState(today, ms, ws, snooze)
}
