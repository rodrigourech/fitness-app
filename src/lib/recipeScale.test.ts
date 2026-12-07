import { describe, expect, it } from 'vitest'
import { adaptRecipe, adaptedRecipe, defaultUsage, usageOptions, factorText, parseUsageRanges, roundQty, sideOptions, targetOf, type Side } from './core/recipeScale'
import type { RecipeItem } from './db'

const item = (id: string, name: string, qty: number | null, unit: RecipeItem['unit'], kcal: number, protein: number, extra: Partial<RecipeItem> = {}): RecipeItem => ({
  id, name, food_item_id: null, qty, unit, hint: null, to_taste: qty === null, kcal, protein_g: protein, source: 'estimate', ...extra,
})
// Like «Pizza mit Pouletboden»: 6 portions at 234 kcal
const pizza = { name: 'Pizza mit Pouletboden', portions: 6, items: [
  item('i1', 'Pouletbrust', 600, 'g', 660, 138), item('i2', 'Eier', 2, 'piece', 140, 12), item('i3', 'Mozzarella light', 250, 'g', 404, 45),
  item('i4', 'Salz', null, null, 0, 0),
] }
// Like «Burger mit Ofenkartoffeln»: 2 portions at 1 041 kcal
const burger = { name: 'Burger', portions: 2, items: [item('i1', 'Rindshack', 300, 'g', 750, 60), item('i2', 'Buns', 2, 'piece', 500, 16), item('i3', 'Kartoffeln', 600, 'g', 432, 12, { hint: { n: 1, label: 'Beutel' } })] }
const RICE: Side['staple'] = { id: 'rice', name: 'Reis, roh', basis: '100g', kcal: 350, protein_g: 7, piece_g: null }

describe('adapted recipe view (order 7 December 2026)', () => {
  it('rounds pieces to halves, grams to 5 and from 100 g to 10', () => {
    expect(roundQty(1.3, 'piece')).toBe(1.5)
    expect(roundQty(73, 'g')).toBe(75)
    expect(roundQty(437, 'g')).toBe(440)
    expect(roundQty(4.2, 'g')).toBe(4)
  })

  it('takes the use from the preference, the breakfast folder or the category', () => {
    expect(defaultUsage({ category: 'meal' })).toBe('main')
    expect(defaultUsage({ category: 'meal', folder: 'Frühstück' })).toBe('breakfast')
    expect(defaultUsage({ category: 'meal', usage: 'light' })).toBe('light')
    expect(defaultUsage({ category: 'snack', usage: 'light' })).toBe('snack')
    expect(usageOptions({ category: 'snack' })).toEqual(['snack', 'main'])
    expect(usageOptions({ category: 'dessert', folder: 'Frühstück' })).toEqual(['breakfast', 'snack'])
    expect(targetOf('main')).toBe(675)
  })

  it('scales a light recipe up to the middle of the main range, without an upper limit', () => {
    const a = adaptRecipe(pizza, { portions: 1, target: targetOf('main') })
    expect(a.factor).toBeCloseTo(3.36, 1)
    expect(a.perPortion.kcal).toBeGreaterThanOrEqual(550)
    expect(a.perPortion.kcal).toBeLessThanOrEqual(800)
    expect(factorText(a.factor)).toBe('× 3.4')
  })

  it('scales a heavy recipe down, packs to halves', () => {
    const a = adaptRecipe(burger, { portions: 2, target: 675 })
    expect(a.factor).toBeLessThan(1)
    expect(a.items[2]!.hintN).toBe(1)
    expect(a.perPortion.kcal).toBeGreaterThan(550)
    expect(a.perPortion.kcal).toBeLessThan(800)
  })

  it('with a side, recipe and side together meet the target', () => {
    const side = { staple: RICE, amount: 70 }
    const a = adaptRecipe(pizza, { portions: 2, target: 675, side })
    expect(a.side!.kcal).toBe(245)
    expect(Math.abs(a.perPortion.kcal - 675)).toBeLessThan(60)
    const row = adaptedRecipe(pizza, a)
    expect(row.name).toBe('Pizza mit Pouletboden + Reis')
    expect(row.items.at(-1)).toMatchObject({ name: 'Reis, roh (Beilage)', qty: 140, unit: 'g', kcal: 490 })
    expect(row.portions).toBe(2)
  })

  it('original keeps factor 1', () => {
    expect(adaptRecipe(pizza, { portions: 6, target: null }).factor).toBe(1)
  })

  it('offers sides from the staples and parses stored ranges', () => {
    expect(sideOptions([{ ...RICE }, { id: 'k', name: 'Kartoffeln Primagusto', basis: '100g', kcal: 72, protein_g: 2, piece_g: null }]).map((s) => s.amount)).toEqual([70, 200])
    expect(parseUsageRanges({ main: [600, 850], snack: [300, 100] })).toMatchObject({ main: [600, 850], snack: [150, 300] })
  })
})
