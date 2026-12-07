// Kitchen stock (decision Rodrigo 19 November 2026, spec section 7, migration 0052; simplified 7 December 2026).
// One list without places or dates. Bought food is booked in (by chat from a receipt or photo, or by hand). Only meat
// keeps an amount, taken off automatically when an entry with that staple is saved, oldest first, never below zero;
// everything else is only present and leaves the list when it is used up (Rodrigo says so, or swipes it away). A
// tracked item at zero disappears after the end of that day.
import { db, type FoodEntryItem, type InventoryItem, type InventoryMove, type StockReason } from './db'
import { localDay } from './food'
import { saveRows } from './sync'
import { tracksAmount } from './core/stock'

export { stockCategory, tracksAmount, TRACKED_CATEGORIES } from './core/stock'


export interface Need {
  food_item_id: string
  qty: number
  unit: 'g' | 'ml' | 'piece'
}

/** Amount of an entry item in stock units: «250 g», «2 pieces», «2 ×», «1.5 Stück». Servings are not stock units. */
export function needOf(item: Pick<FoodEntryItem, 'food_item_id' | 'amount'>): Need | null {
  if (!item.food_item_id) return null
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(g|ml|pieces?|Stück|×|x)?(?=\s|$)/i.exec(item.amount ?? '')
  if (!m) return null
  const qty = Number(m[1]!.replace(',', '.'))
  if (!(qty > 0)) return null
  const u = (m[2] ?? '').toLowerCase()
  const unit = u === 'g' ? 'g' : u === 'ml' ? 'ml' : u ? 'piece' : null
  return unit ? { food_item_id: item.food_item_id, qty, unit } : null
}

export interface Deduction {
  items: InventoryItem[]
  moves: Omit<InventoryMove, 'id' | 'user_id' | 'created_at' | 'updated_at' | 'deleted_at'>[]
}

/** Oldest stock first: best-before date, then booking time. */
function fifo(a: InventoryItem, b: InventoryItem): number {
  const da = a.best_before ?? '9999-12-31'
  const dbb = b.best_before ?? '9999-12-31'
  return da !== dbb ? da.localeCompare(dbb) : a.created_at.localeCompare(b.created_at)
}

export type Sizes = Map<string, { piece_g: number | null; package_g: number | null }>

/**
 * Need in the unit of a stock item (fix 5 December 2026, as in the connector): g and ml 1:1, g and pieces via the piece
 * or package size of the staple; null when it cannot be converted.
 */
export function inStockUnit(need: Need, unit: InventoryItem['unit'], sizes?: Sizes): number | null {
  if (!unit) return null
  if (need.unit === unit) return need.qty
  const mass = (u: string) => u === 'g' || u === 'ml'
  if (mass(need.unit) && mass(unit)) return need.qty
  const s = sizes?.get(need.food_item_id)
  const size = s?.piece_g ?? s?.package_g ?? null
  if (!size) return null
  const v = mass(need.unit) && unit === 'piece' ? need.qty / size : need.unit === 'piece' && mass(unit) ? need.qty * size : null
  return v === null ? null : Math.round(v * 10) / 10
}

/** Takes the needs off the stock (pure): FIFO, never below zero, untracked items untouched, missing items skipped. */
export function deduct(stock: InventoryItem[], needs: Need[], reason: StockReason, entryId: string | null, now: Date, sizes?: Sizes): Deduction {
  const changed = new Map<string, InventoryItem>()
  const moves: Deduction['moves'] = []
  const ts = now.toISOString()
  for (const need of needs) {
    const live = stock
      .map((s) => changed.get(s.id) ?? s)
      .filter((s) => s.deleted_at === null && s.tracked && s.food_item_id === need.food_item_id && (s.qty_left ?? 0) > 0)
    // Same unit first, otherwise the first unit the need converts to
    const unit = live.some((s) => s.unit === need.unit) ? need.unit : live.map((s) => s.unit).find((u) => inStockUnit(need, u, sizes) !== null) ?? null
    const candidates = live.filter((s) => unit !== null && s.unit === unit).sort(fifo)
    let rest = unit ? inStockUnit(need, unit, sizes) ?? 0 : 0
    for (const s of candidates) {
      if (rest <= 0) break
      const take = Math.min(rest, s.qty_left ?? 0)
      const next = { ...s, qty_left: Math.round(((s.qty_left ?? 0) - take) * 10) / 10, last_used_at: ts }
      changed.set(s.id, next)
      moves.push({ item_id: s.id, delta: -take, reason, food_entry_id: entryId })
      rest -= take
    }
    // Presence-only items are marked as used, not counted
    for (const s of stock.filter((x) => x.deleted_at === null && !x.tracked && x.food_item_id === need.food_item_id)) {
      changed.set(s.id, { ...(changed.get(s.id) ?? s), last_used_at: ts })
    }
  }
  return { items: [...changed.values()], moves }
}

async function apply(userId: string, d: Deduction, now: Date): Promise<void> {
  if (d.items.length) await saveRows('inventory_item', d.items)
  if (d.moves.length) {
    const ts = now.toISOString()
    await saveRows('inventory_move', d.moves.map((m) => ({ ...m, id: crypto.randomUUID(), user_id: userId, created_at: ts, updated_at: ts, deleted_at: null })))
  }
}

/** Takes the staples of entry items off the stock. Returns the changed items (for a «… left» note). */
export async function consumeItems(userId: string, items: Pick<FoodEntryItem, 'food_item_id' | 'amount'>[], reason: StockReason, entryId: string | null, now = new Date()): Promise<InventoryItem[]> {
  const needs = items.map(needOf).filter((n): n is Need => n !== null)
  if (needs.length === 0) return []
  const [stock, staples] = await Promise.all([db.inventory_item.toArray(), db.food_item.bulkGet([...new Set(needs.map((n) => n.food_item_id))])])
  const sizes: Sizes = new Map(staples.filter((x) => x !== undefined).map((x) => [x!.id, { piece_g: x!.piece_g, package_g: x!.package_g }]))
  const d = deduct(stock, needs, reason, entryId, now, sizes)
  await apply(userId, d, now)
  return d.items
}




/** Items shown: not deleted, and items at zero only until the end of the day they ran out. */
export function visibleStock(items: InventoryItem[], today: string): InventoryItem[] {
  return items.filter((i) => i.deleted_at === null && !(i.tracked && (i.qty_left ?? 0) <= 0 && localDay(i.last_used_at ?? i.updated_at) < today))
}

/** Removes items that ran out before today (spec: «bei 0 nach Tagesende entfernen»). */
export async function cleanUpStock(now = new Date()): Promise<number> {
  const today = localDay(now)
  const gone = (await db.inventory_item.toArray()).filter((i) => i.deleted_at === null && i.tracked && (i.qty_left ?? 0) <= 0 && localDay(i.last_used_at ?? i.updated_at) < today)
  if (gone.length) await saveRows('inventory_item', gone.map((i) => ({ ...i, deleted_at: now.toISOString() })))
  return gone.length
}

export interface StockDraft {
  name: string
  food_item_id: string | null
  unit: InventoryItem['unit']
  qty: number | null
}

/**
 * Books an item in (purchase). Simplified stock (decision 7 December 2026): one list (location shelf), no date; the
 * amount only for tracked categories (meat), everything else is only present.
 */
export async function addStock(userId: string, d: StockDraft, now = new Date()): Promise<InventoryItem> {
  const ts = now.toISOString()
  const tracked = tracksAmount(d.name) && d.qty !== null && d.qty > 0 && d.unit !== null
  const item: InventoryItem = {
    id: crypto.randomUUID(), user_id: userId, created_at: ts, updated_at: ts, deleted_at: null,
    food_item_id: d.food_item_id, name: d.name.trim(), location: 'shelf',
    unit: tracked ? d.unit : null, qty_initial: tracked ? d.qty : null, qty_left: tracked ? d.qty : null, tracked,
    best_before: null, opened_at: null, last_used_at: ts, note: null,
  }
  await saveRows('inventory_item', [item])
  if (tracked) await apply(userId, { items: [], moves: [{ item_id: item.id, delta: d.qty!, reason: 'purchase', food_entry_id: null }] }, now)
  return item
}

/** Correction of the amount left (never below zero). */
export async function setStockLeft(userId: string, item: InventoryItem, left: number, now = new Date()): Promise<void> {
  const value = Math.max(0, Math.round(left * 10) / 10)
  const delta = value - (item.qty_left ?? 0)
  await saveRows('inventory_item', [{ ...item, qty_left: value, last_used_at: now.toISOString() }])
  if (delta !== 0) await apply(userId, { items: [], moves: [{ item_id: item.id, delta, reason: 'correction', food_entry_id: null }] }, now)
}


/** «Used up» or «Discard»: the item leaves the stock with a move for the rest. */
export async function closeStock(userId: string, item: InventoryItem, reason: 'used_up' | 'discard', now = new Date()): Promise<void> {
  await saveRows('inventory_item', [{ ...item, qty_left: item.tracked ? 0 : null, deleted_at: now.toISOString(), last_used_at: now.toISOString() }])
  const rest = item.qty_left ?? 0
  if (item.tracked && rest > 0) await apply(userId, { items: [], moves: [{ item_id: item.id, delta: -rest, reason, food_entry_id: null }] }, now)
}


/** Amount text of a stock item: «250 g», «3 pieces»; presence-only items «in stock». */
export function stockAmount(qty: number | null, unit: InventoryItem['unit']): string {
  if (qty === null || unit === null) return 'in stock'
  const v = Math.round(qty * 10) / 10
  return unit === 'piece' ? `${v} ${v === 1 ? 'piece' : 'pieces'}` : `${v} ${unit}`
}
