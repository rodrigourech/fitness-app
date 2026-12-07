// Adapted recipe view (order «Rezepte: Original und angepasste Ansicht», 7 December 2026). The recipe stays as saved;
// the adapted view scales one portion to a target (middle of the range of the chosen use, or a kcal value of Rodrigo's),
// rounds the amounts sensibly and recomputes kcal and protein. A side from the staples is optional: with a side, the
// recipe is scaled so that recipe and side together meet the target. No upper limit for the factor (Rodrigo).
// Shared by the app and the Food connector.
import type { FoodItem, Recipe, RecipeCategory, RecipeItem } from './rows.ts'

export type RecipeUsage = 'breakfast' | 'light' | 'main' | 'snack' | 'dessert'
export const RECIPE_USAGES: RecipeUsage[] = ['breakfast', 'light', 'main', 'snack', 'dessert']
export const USAGE_LABEL: Record<RecipeUsage, string> = { breakfast: 'Breakfast', light: 'Light main', main: 'Main', snack: 'Snack', dessert: 'Dessert' }
export const USAGE_DE: Record<RecipeUsage, string> = { breakfast: 'Frühstück', light: 'Leichter Hauptgang', main: 'Hauptgang', snack: 'Snack', dessert: 'Dessert' }

export type UsageRanges = Record<RecipeUsage, [number, number]>

/** Ranges per portion from the daily target 2 000 kcal (order of 7 December 2026); light main added on Rodrigo's wish. */
export const DEFAULT_USAGE_RANGES: UsageRanges = {
  breakfast: [300, 450],
  light: [400, 550],
  main: [550, 800],
  snack: [150, 300],
  dessert: [150, 300],
}

export function parseUsageRanges(x: unknown): UsageRanges {
  const out = { ...DEFAULT_USAGE_RANGES }
  if (!x || typeof x !== 'object') return out
  for (const u of RECIPE_USAGES) {
    const r = (x as Record<string, unknown>)[u]
    if (Array.isArray(r) && r.length === 2 && r.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 50 && v <= 2500) && r[0]! < r[1]!) out[u] = [Math.round(r[0]!), Math.round(r[1]!)]
  }
  return out
}

export function isUsage(x: unknown): x is RecipeUsage {
  return typeof x === 'string' && (RECIPE_USAGES as string[]).includes(x)
}

/**
 * The two uses that make sense for a kind of recipe (Rodrigo 7 December 2026: fewer options, a sensible compromise):
 * breakfast (folder «Frühstück») breakfast or snack, meal light or main, snack snack or main, dessert dessert or snack.
 * The first is the default.
 */
export function usageOptions(r: { category: RecipeCategory; folder?: string | null }): [RecipeUsage, RecipeUsage] {
  if (r.folder && /frühstück|breakfast/i.test(r.folder)) return ['breakfast', 'snack']
  if (r.category === 'meal') return ['main', 'light']
  if (r.category === 'snack') return ['snack', 'main']
  return ['dessert', 'snack']
}

/** Default use: the stored preference when it fits the kind, else the first option. */
export function defaultUsage(r: { category: RecipeCategory; folder?: string | null; usage?: string | null }): RecipeUsage {
  const options = usageOptions(r)
  return isUsage(r.usage) && options.includes(r.usage) ? r.usage : options[0]
}

export function targetOf(usage: RecipeUsage, ranges: UsageRanges = DEFAULT_USAGE_RANGES): number {
  const [lo, hi] = ranges[usage]
  return Math.round((lo + hi) / 2)
}

const r1 = (n: number) => Math.round(n * 10) / 10

/** Rounded amount (order 7 December 2026): pieces and servings to halves, grams and ml to 5 (from 100 to 10), small to 1. */
export function roundQty(qty: number, unit: RecipeItem['unit']): number {
  if (unit === 'g' || unit === 'ml') return qty < 10 ? Math.max(1, Math.round(qty)) : qty < 100 ? Math.round(qty / 5) * 5 : Math.round(qty / 10) * 10
  return Math.max(0.5, Math.round(qty * 2) / 2)
}

export interface ScaledItem {
  item: RecipeItem
  /** Amount for all chosen portions, rounded; null for «to taste» */
  qty: number | null
  /** Count of the grey hint (cup, pack), rounded to halves */
  hintN: number | null
  kcal: number
  protein: number
}

/** All ingredients for `portions` portions at `factor` per portion, rounded; a pack hint rounds to halves first. */
export function scaleItems(recipe: Pick<Recipe, 'items' | 'portions'>, portions: number, factor: number): ScaledItem[] {
  const base = recipe.portions > 0 ? recipe.portions : 1
  const f = (portions / base) * factor
  return recipe.items.map((item) => {
    if (item.to_taste || item.qty === null || item.unit === null || item.qty <= 0) {
      return { item, qty: null, hintN: null, kcal: Math.round(item.kcal * f), protein: r1(item.protein_g * f) }
    }
    let qty: number
    let hintN: number | null = null
    if (item.hint && item.hint.n > 0) {
      // Packs to half packs; the weight follows the rounded count
      hintN = Math.max(0.5, Math.round(item.hint.n * f * 2) / 2)
      qty = roundQty(item.qty * (hintN / item.hint.n), item.unit)
    } else qty = roundQty(item.qty * f, item.unit)
    const share = qty / item.qty
    return { item, qty, hintN, kcal: Math.round(item.kcal * share), protein: r1(item.protein_g * share) }
  })
}

/** Side from a staple, values for the given grams (or pieces for per-piece staples). */
export interface Side {
  staple: Pick<FoodItem, 'id' | 'name' | 'basis' | 'kcal' | 'protein_g' | 'piece_g'>
  /** Grams per portion (pieces for per-piece staples without piece_g) */
  amount: number
}

export function sideValues(side: Side): { kcal: number; protein: number; unit: 'g' | 'piece' } {
  const s = side.staple
  if (s.basis === '100g') return { kcal: Math.round((s.kcal * side.amount) / 100), protein: r1((s.protein_g * side.amount) / 100), unit: 'g' }
  return { kcal: Math.round(s.kcal * side.amount), protein: r1(s.protein_g * side.amount), unit: 'piece' }
}

/** Usual side portion: rice and pasta raw, potatoes, bread, salad (grams; pieces for per-piece staples). */
const SIDES: [RegExp, number][] = [
  [/reis|rice/i, 70],
  [/pasta|nudel|spaghetti|penne|fusilli/i, 80],
  [/kartoffel|potato/i, 200],
  [/couscous|bulgur|quinoa/i, 70],
  [/brot|bread|baguette|toast/i, 60],
  [/salat|salad/i, 100],
]

/** Staples that make a side, with their usual amount per portion, at most `limit`. */
export function sideOptions(staples: Side['staple'][], limit = 4): Side[] {
  const out: Side[] = []
  for (const [re, g] of SIDES) {
    const s = staples.find((x) => re.test(x.name) && !out.some((o) => o.staple.id === x.id))
    if (s) out.push({ staple: s, amount: s.basis === '100g' ? g : 1 })
    if (out.length >= limit) break
  }
  return out
}

export interface Adapted {
  /** Factor on one original portion (1 = as saved) */
  factor: number
  target: number
  portions: number
  items: ScaledItem[]
  side: (Side & { kcal: number; protein: number }) | null
  /** All sides (the app offers one, the connector accepts several) */
  sides: (Side & { kcal: number; protein: number; unit: 'g' | 'piece' })[]
  /** Per portion after rounding, sides included */
  perPortion: { kcal: number; protein: number }
  /** Per portion of the recipe alone */
  recipePortion: { kcal: number; protein: number }
}

/**
 * Adapted view: one portion (recipe plus optional side) at `target` kcal, for `portions` portions. Without a target
 * (Original) the factor is 1. Recipes without kcal stay at factor 1.
 */
export function adaptRecipe(recipe: Pick<Recipe, 'items' | 'portions'>, opts: { portions: number; target: number | null; side?: Side | null; sides?: Side[] }): Adapted {
  const portions = Math.max(1, opts.portions)
  const base = recipe.portions > 0 ? recipe.portions : 1
  const original = recipe.items.reduce((s, i) => s + i.kcal, 0) / base
  const sides = [...(opts.side ? [opts.side] : []), ...(opts.sides ?? [])].map((x) => ({ ...x, ...sideValues(x) }))
  const side = sides[0] ?? null
  const sideKcal = sides.reduce((s, x) => s + x.kcal, 0)
  const sideProtein = sides.reduce((s, x) => s + x.protein, 0)
  const want = opts.target === null ? null : Math.max(0, opts.target - sideKcal)
  const factor = want === null || original <= 0 ? 1 : Math.max(0.1, want / original)
  const items = scaleItems(recipe, portions, factor)
  const kcal = items.reduce((s, i) => s + i.kcal, 0) / portions
  const protein = items.reduce((s, i) => s + i.protein, 0) / portions
  return {
    factor: Math.round(factor * 100) / 100,
    target: opts.target ?? Math.round(original),
    portions,
    items,
    side,
    sides,
    recipePortion: { kcal: Math.round(kcal), protein: r1(protein) },
    perPortion: { kcal: Math.round(kcal + sideKcal), protein: r1(protein + sideProtein) },
  }
}

/** «× 1.4» for display; «as saved» at 1. */
export function factorText(f: number): string {
  return Math.abs(f - 1) < 0.005 ? 'as saved' : `× ${f.toFixed(f >= 10 ? 0 : f < 1 ? 2 : 1).replace(/\.?0+$/, '')}`
}

/**
 * The adapted recipe as a recipe of `portions` portions (amounts rounded, values recomputed), with the side as an
 * ingredient «Name (Beilage)». The app shows and logs this row unchanged (factor 1); the saved recipe is untouched.
 */
export function adaptedRecipe<R extends Pick<Recipe, 'name' | 'items' | 'portions'>>(recipe: R, a: Adapted): R {
  const items: RecipeItem[] = a.items.map((s) => ({
    ...s.item,
    qty: s.qty ?? s.item.qty,
    hint: s.item.hint && s.hintN !== null ? { n: s.hintN, label: s.item.hint.label } : s.item.hint,
    kcal: s.kcal,
    protein_g: s.protein,
  }))
  a.sides.forEach((x, n) => {
    items.push({
      id: `side${n + 1}`, name: `${x.staple.name} (Beilage)`, food_item_id: x.staple.id, qty: x.amount * a.portions, unit: x.unit, hint: null,
      to_taste: false, kcal: x.kcal * a.portions, protein_g: r1(x.protein * a.portions), source: 'staple',
    })
  })
  const short = a.sides.map((x) => x.staple.name.split(/[,(]/)[0]!.trim()).join(' + ')
  return { ...recipe, name: short ? `${recipe.name} + ${short}` : recipe.name, portions: a.portions, items }
}
