// Simplified stock (decision Rodrigo 7 December 2026): one list without fridge, freezer and shelf, no best-before dates.
// Amounts only for selected categories (for now only meat); everything else is only present and leaves the list when
// Rodrigo says it is used up or deletes it. Shared by the app and the Food connector.

export type StockCategory = 'meat' | 'other'

/** Categories whose amount is tracked and taken off when a meal or recipe is saved. */
export const TRACKED_CATEGORIES: readonly StockCategory[] = ['meat']

const MEAT = /hack|poulet|huhn|hähnchen|hühnchen|chicken|rind|beef|schwein|pork|geschnetzel|steak|speck|bacon|lamm|kalb|truthahn|trute|turkey|wurst|sucuk|salami|schinken|fleisch|meat|chorizo|cervelat|entrecôte|filet mignon/i

export function stockCategory(name: string): StockCategory {
  return MEAT.test(name) ? 'meat' : 'other'
}

/** True when the amount of a product with this name is tracked. */
export function tracksAmount(name: string): boolean {
  return TRACKED_CATEGORIES.includes(stockCategory(name))
}
