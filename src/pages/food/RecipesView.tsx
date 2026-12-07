import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import Sheet from '../../components/Sheet'
import { db, type FoodCategory, type FoodItem, type ProteinType, type Recipe, type RecipeCategory, type RecipeItem, type RecipeSource } from '../../lib/db'
import { CATEGORY_LABEL, addDaysKey, categoryAt, localDay, stapleValues } from '../../lib/food'
import {
  PROTEIN_LABEL,
  PROTEIN_TYPES,
  RECIPE_CATEGORIES,
  RECIPE_CATEGORY_LABEL,
  RECIPE_SOURCES,
  RECIPE_SOURCE_LABEL,
  defaultRecipePlan,
  deleteRecipe,
  filterRecipes,
  ingredientGroups,
  isFridge,
  itemAmount,
  logRecipe,
  newRecipe,
  perPortion,
  planRecipe,
  proteinPer100,
  recipeFolders,
  saveRecipe,
  stepText,
  tableName,
  type PlanSlot,
  type RecipeSort,
} from '../../lib/recipe'
import { offerUndo } from '../../lib/undo'
import { getNutrition } from '../../lib/settings'
import { DEFAULT_USAGE_RANGES, USAGE_LABEL, adaptRecipe, adaptedRecipe, defaultUsage, factorText, sideOptions, targetOf, usageOptions, type RecipeUsage, type Side } from '../../lib/core/recipeScale'
import StepText from './StepText'
import { AddPhotoButton, FoodPhotoImg, RecipePhotos } from '../../components/FoodPhotos'
import { recipeCovers } from '../../lib/foodPhotos'
import type { FoodPhoto } from '../../lib/db'

// Recipes in the Food tab (decision Rodrigo 19 November 2026, spec «Feature Rezepte, Kochmodus und Kitchen», sections
// 3 to 6; release 2 of «Auftrag Rezeptseite», mockup rezepte_release2_mockup.png approved 5 December 2026): list as a
// photo grid with kcal and protein per portion, source chips and sort; detail with three values per portion, the
// ingredients as a table (amount left, name right, grouped by the parts of the recipe), numbered steps with their own
// small table of amounts (no amounts inside the text), planning of the cooked portions with «Fridge». 7 December 2026
// (order «Original und angepasste Ansicht»): «Original | Adapted» with two uses per kind of recipe, portions and side; no cooking mode,
// the steps follow the overview of all amounts as plain text.
// Folders («Auftrag Rezeptordner», 6 December 2026): the page opens on the folders (one per recipe), «All recipes» is a
// slim row above them, the search always covers every recipe. Recipe contents are German, the interface English.

const SORT_KEY = 'recipe-sort'
function loadSort(): RecipeSort {
  try {
    return localStorage.getItem(SORT_KEY) === 'protein' ? 'protein' : 'name'
  } catch {
    return 'name'
  }
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const PLAN_CATEGORIES: (FoodCategory | 'fridge')[] = ['breakfast', 'lunch', 'dinner', 'snack', 'fridge']

function num(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

function dayShort(day: string, today: string): string {
  if (day === today) return 'Today'
  if (day === addDaysKey(today, 1)) return 'Tomorrow'
  const d = new Date(`${day}T12:00:00`)
  return `${WEEKDAY[d.getDay()]} ${d.getDate()}`
}

export default function RecipesView({ userId }: { userId: string }) {
  const recipes = useLiveQuery(() => db.recipe.toArray(), [])
  const staples = useLiveQuery(() => db.food_item.toArray(), [])
  const covers = useLiveQuery(() => recipeCovers(), [])
  // undefined = folder overview, null = all recipes, text = one folder
  const [folder, setFolder] = useState<string | null | undefined>(undefined)
  const [source, setSource] = useState<RecipeSource | 'all'>('all')
  const [query, setQuery] = useState('')
  const [sort, setSortState] = useState<RecipeSort>(loadSort)
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<Recipe | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Recipe | null>(null)
  if (recipes === undefined || staples === undefined) return null

  const live = recipes.filter((r) => r.deleted_at === null)
  const folders = recipeFolders(live)
  const inFolder = folder === undefined ? live : live.filter((r) => folder === null || (r.folder ?? null) === folder)
  const searching = folder === undefined && query.trim() !== ''
  const shown = folder === undefined ? (searching ? filterRecipes(live, null, 'all', query, sort) : []) : filterRecipes(inFolder, null, source, query, sort)
  const setSort = (x: RecipeSort) => {
    setSortState(x)
    try {
      localStorage.setItem(SORT_KEY, x)
    } catch {
      /* private mode */
    }
  }
  const go = (f: string | null | undefined) => {
    setFolder(f)
    setQuery('')
    setSource('all')
  }
  const sources = RECIPE_SOURCES.filter((x) => inFolder.some((r) => r.source === x))
  const current = open ? live.find((r) => r.id === open) : undefined
  const title = folder === null ? 'All recipes' : folder

  const remove = async (r: Recipe) => {
    setConfirmDelete(null)
    setOpen(null)
    const undo = await deleteRecipe(r)
    offerUndo(`Recipe deleted · ${r.name}`, r.id, undo)
  }
  const search = (
    <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search recipes"
      placeholder={folder === undefined ? 'Search all recipes' : `Search in ${title}`}
      className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-base dark:border-zinc-700 dark:bg-zinc-900" />
  )
  const grid = shown.length === 0
    ? <p className="card p-4 text-sm text-zinc-500 dark:text-zinc-400">{query || source !== 'all' ? 'No recipe matches.' : 'No recipes yet.'}</p>
    : (
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((r) => <RecipeCard key={r.id} recipe={r} cover={covers?.get(r.id)} sort={sort} onOpen={() => setOpen(r.id)} />)}
      </ul>
    )

  return (
    <div className="font-recipe flex flex-col gap-3">
      {folder === undefined ? (
        <>
          {search}
          {searching ? grid : (
            <>
              <button onClick={() => go(null)} className="flex items-center justify-between rounded-xl bg-white px-3.5 py-3 text-left shadow-[0_1px_2px_rgb(0_0_0/0.04),0_4px_14px_rgb(0_0_0/0.04)] dark:bg-zinc-900">
                <span className="text-[15px] font-bold">All recipes</span>
                <span className="text-sm font-semibold text-zinc-500 tabular-nums dark:text-zinc-400">{live.length} ›</span>
              </button>
              {folders.length > 0 && (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label="Folders">
                  {folders.map((f) => <FolderCard key={f.name} name={f.name} recipes={f.recipes} covers={covers} onOpen={() => go(f.name)} />)}
                </ul>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="flex items-center gap-2.5">
            <button onClick={() => go(undefined)} aria-label="Back to folders" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-lg shadow-[inset_0_0_0_1px_rgb(228_228_231)] dark:bg-zinc-900 dark:shadow-[inset_0_0_0_1px_rgb(63_63_70)]">‹</button>
            <h2 className="min-w-0 flex-1 truncate text-[22px] font-extrabold tracking-[-0.4px]">{title}</h2>
            <span className="shrink-0 text-sm font-semibold text-zinc-500 dark:text-zinc-400">{inFolder.length} {inFolder.length === 1 ? 'recipe' : 'recipes'}</span>
          </div>
          {search}
          <div className="flex items-center gap-2">
            <div className="-mx-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1 pb-1" aria-label="Source">
              {sources.length > 1 && (['all', ...sources] as const).map((x) => (
                <button key={x} onClick={() => setSource(x)} aria-pressed={source === x}
                  className={`shrink-0 rounded-full border px-3 py-1 text-sm font-medium ${source === x ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900' : 'border-zinc-200 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'}`}>
                  {x === 'all' ? 'All' : RECIPE_SOURCE_LABEL[x]}
                </button>
              ))}
            </div>
            <button onClick={() => setSort(sort === 'name' ? 'protein' : 'name')} aria-label={`Sorted by ${sort === 'name' ? 'name' : 'protein per kcal'}, change`}
              className="shrink-0 pb-1 text-sm font-semibold text-accent-ink">
              {sort === 'name' ? 'A–Z' : 'Protein/kcal'} ⇅
            </button>
          </div>
          {grid}
        </>
      )}

      <button onClick={() => setEdit({ ...newRecipe(userId, 'meal'), folder: folder ?? null })} className="rounded-xl border border-zinc-200 bg-white py-3 text-sm font-semibold dark:border-zinc-700 dark:bg-zinc-900">+ New recipe</button>

      {current && <RecipeDetail userId={userId} recipe={current} onClose={() => setOpen(null)} onEdit={() => setEdit(current)} onDelete={() => setConfirmDelete(current)} />}
      {edit && <RecipeEditor recipe={edit} folders={folders.map((f) => f.name)} staples={staples.filter((s) => s.deleted_at === null)} onClose={() => setEdit(null)} />}
      {confirmDelete && (
        <Sheet title="Delete recipe?" onClose={() => setConfirmDelete(null)}>
          <p className="text-sm text-zinc-600 dark:text-zinc-300">«{confirmDelete.name}» moves to the trash. Meals already logged stay as they are.</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button onClick={() => setConfirmDelete(null)} className="rounded-xl border border-zinc-200 py-3 text-sm font-semibold dark:border-zinc-700">Cancel</button>
            <button onClick={() => void remove(confirmDelete)} className="rounded-xl bg-red-600 py-3 text-sm font-semibold text-white">Delete</button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

/** Folder tile (mockup rezepte_ordner_mockup.png): up to four recipes as a mosaic, name and number of recipes. */
function FolderCard({ name, recipes, covers, onOpen }: { name: string; recipes: Recipe[]; covers?: Map<string, FoodPhoto>; onOpen: () => void }) {
  // Recipes with a photo first, so the tile shows as many photos as there are
  const four = [...recipes].sort((a, b) => Number(!!covers?.get(b.id)) - Number(!!covers?.get(a.id))).slice(0, 4)
  return (
    <li>
      <button onClick={onOpen} className="flex h-full w-full flex-col rounded-[18px] bg-white p-1.5 pb-2.5 text-left shadow-[0_1px_2px_rgb(0_0_0/0.04),0_4px_14px_rgb(0_0_0/0.04)] dark:bg-zinc-900">
        <span className="grid aspect-square w-full grid-cols-2 grid-rows-2 gap-[3px] overflow-hidden rounded-[13px]" aria-hidden="true">
          {[0, 1, 2, 3].map((k) => {
            const r = four[k]
            const cover = r ? covers?.get(r.id) : undefined
            if (cover) return <FoodPhotoImg key={k} photo={cover} alt="" className="h-full w-full" />
            return <span key={k} className={`flex items-center justify-center ${r ? TONE[r.category] : 'bg-zinc-100 dark:bg-zinc-800'}`}>{r && <PlateIcon size={22} />}</span>
          })}
        </span>
        <span className="mt-2 truncate px-1 text-[15px] font-bold tracking-[-0.2px]">{name}</span>
        <span className="px-1 text-xs font-semibold text-zinc-500 dark:text-zinc-400">{recipes.length} {recipes.length === 1 ? 'recipe' : 'recipes'}</span>
      </button>
    </li>
  )
}

/** Soft tone per kind for recipes without a photo (variant C): sand for meals, rose for desserts, sage for snacks. */
const TONE: Record<RecipeCategory, string> = {
  meal: 'bg-[#f4ece3] text-[#c9b8a4] dark:bg-[#2e2924] dark:text-[#7d6c5a]',
  dessert: 'bg-[#f3e6e8] text-[#cfa9b0] dark:bg-[#30252a] dark:text-[#8a6670]',
  snack: 'bg-[#e6efe8] text-[#a3bfa9] dark:bg-[#232b25] dark:text-[#62806a]',
}

/** Plate with knife and fork, a plain symbol for recipes without a photo. */
function PlateIcon({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="24" cy="24" r="15" strokeWidth="1.6" /><circle cx="24" cy="24" r="9.5" strokeWidth="1.2" />
      <path d="M5 9v10a3 3 0 0 0 3 3v17M8 9v9M11 9v10a3 3 0 0 1-3 3M41 9c-3 2-4 6-4 11h4v19" strokeWidth="1.6" />
    </svg>
  )
}

/** Source label; Instagram in the colours of its app (wish Rodrigo 5 December 2026). */
export function SourceTag({ source, small = false }: { source: RecipeSource; small?: boolean }) {
  const size = small ? 'px-2 py-0.5 text-[10.5px]' : 'px-2 py-0.5 text-xs'
  if (source === 'instagram')
    return <span className={`${size} rounded-full bg-[linear-gradient(45deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888)] font-semibold text-white`}>Instagram</span>
  return <span className={`${size} rounded-full bg-zinc-100 font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300`}>{RECIPE_SOURCE_LABEL[source]}</span>
}

/**
 * Grid card (variant C, decision Rodrigo 5 December 2026): white card, square photo or a soft tone per kind with a
 * plate symbol, meal prep and source as small labels on the photo, name in up to two lines, kcal and protein.
 */
function RecipeCard({ recipe: r, cover, sort, onOpen }: { recipe: Recipe; cover?: FoodPhoto; sort: RecipeSort; onOpen: () => void }) {
  const p = perPortion(r)
  return (
    <li>
      <button onClick={onOpen} className="flex h-full w-full flex-col rounded-[18px] bg-white p-1.5 pb-2.5 text-left shadow-[0_1px_2px_rgb(0_0_0/0.04),0_4px_14px_rgb(0_0_0/0.04)] dark:bg-zinc-900">
        <span className={`relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-[13px] ${cover ? 'bg-zinc-100 dark:bg-zinc-800' : TONE[r.category]}`}>
          {cover ? <FoodPhotoImg photo={cover} alt="" className="h-full w-full" /> : <PlateIcon />}
          {r.meal_prep && <span className="absolute top-2 right-2 rounded-full bg-white/90 px-2 py-0.5 text-[10.5px] font-semibold text-zinc-700">Meal prep · {r.portions}</span>}
          {r.source && <span className="absolute bottom-2 left-2"><SourceTag source={r.source} small /></span>}
        </span>
        <span className="mt-2 line-clamp-2 px-1 text-sm leading-tight font-bold tracking-[-0.2px]">{r.name || 'Untitled'}</span>
        <span className="mt-1 px-1 text-xs font-semibold text-zinc-500 tabular-nums dark:text-zinc-400">
          {num(p.kcal)} kcal · {Math.round(p.protein)} g{sort === 'protein' ? ` · ${proteinPer100(r)} g/100 kcal` : ''}
        </span>
      </button>
    </li>
  )
}

export function Stepper({ value, onChange, min = 1, max = 12, label, unit }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string; unit?: [string, string] }) {
  const btn = 'flex h-8 w-9 items-center justify-center text-lg font-semibold disabled:opacity-30'
  return (
    <span className="flex items-center rounded-xl border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900" role="group" aria-label={label}>
      <button aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)} className={btn}>−</button>
      <span className="min-w-[5.5rem] border-x border-zinc-200 px-2 text-center text-sm font-semibold tabular-nums dark:border-zinc-700">
        {value}{unit ? ` ${value === 1 ? unit[0] : unit[1]}` : ''}
      </span>
      <button aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)} className={btn}>+</button>
    </span>
  )
}

/**
 * Amounts as a table (decision Rodrigo 5 December 2026, «tabellarisch»): amount right-aligned in its own column, the
 * ingredient beside it, the grey hint («1 EL») after the name; «to taste» without an amount.
 */
export function AmountTable({ items, factor, grouped = false, small = false }: { items: RecipeItem[]; factor: number; grouped?: boolean; small?: boolean }) {
  return (
    <ul className={small ? 'text-[13px]' : 'text-sm'}>
      {items.map((i) => {
        const a = itemAmount(i, factor)
        return (
          <li key={i.id} className={`grid ${small ? 'grid-cols-[4rem_1fr] py-0.5' : 'grid-cols-[4.5rem_1fr] py-1.5'} gap-3 border-t border-zinc-100 first:border-t-0 dark:border-zinc-800`}>
            <b className={`text-right tabular-nums ${a.amount ? '' : 'font-normal text-zinc-400'}`}>{a.amount ?? '–'}</b>
            <span className="min-w-0">
              {tableName(i, grouped)}
              {a.hint && <span className="text-zinc-500 dark:text-zinc-400"> · {a.hint}</span>}
              {!a.amount && <span className="text-zinc-500 dark:text-zinc-400"> · to taste</span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function RecipeDetail({ userId, recipe: r, onClose, onEdit, onDelete }: { userId: string; recipe: Recipe; onClose: () => void; onEdit: () => void; onDelete: () => void }) {
  const ranges = useLiveQuery(async () => (await getNutrition()).usageRanges, []) ?? DEFAULT_USAGE_RANGES
  const staples = useLiveQuery(() => db.food_item.toArray(), []) ?? []
  // Adapted view (order of 7 December 2026): opens adapted, use and portions from the recipe's stored preference
  const [mode, setMode] = useState<'adapted' | 'original'>('adapted')
  const [usage, setUsage] = useState<RecipeUsage>(() => defaultUsage(r))
  const [portions, setPortions] = useState(Math.max(1, Math.round(r.usage_portions ?? r.portions)))
  const [side, setSide] = useState<Side | null>(null)
  const [plan, setPlan] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const adapted = mode === 'adapted'
  const target = targetOf(usage, ranges)
  const options = usageOptions(r)
  const a = adaptRecipe(r, { portions, target: adapted ? target : null, side: adapted ? side : null })
  // Original: the saved amounts for the chosen portions; adapted: the rounded row incl. side
  const shown: Recipe = adapted ? adaptedRecipe(r, a) : r
  const factor = adapted ? 1 : portions / (r.portions > 0 ? r.portions : 1)
  const per = adapted ? a.perPortion : perPortion(r)
  const groups = ingredientGroups(shown)
  const grouped = groups.length > 1
  const sides = sideOptions(staples.filter((x) => x.deleted_at === null))
  const link = r.source_ref && /^https?:\/\//i.test(r.source_ref) ? r.source_ref : null
  const facts = [
    RECIPE_CATEGORY_LABEL[r.category].replace(/s$/, ''),
    r.prep_min ? `${r.prep_min} min` : null,
    r.meal_prep ? `Meal prep · keeps ${r.keeps_days} d` : null,
    r.source_ref && !link ? r.source_ref : null,
  ].filter(Boolean).join(' · ')

  // The chosen use and portions are remembered on the recipe (its content stays as saved)
  const remember = (patch: Partial<Pick<Recipe, 'usage' | 'usage_kcal' | 'usage_portions'>>) => {
    void db.recipe.get(r.id).then((cur) => cur && saveRecipe({ ...cur, ...patch }))
  }
  const pickUsage = (u: RecipeUsage) => { setUsage(u); remember({ usage: u }) }
  const pickPortions = (n: number) => { setPortions(n); remember({ usage_portions: n }) }

  if (plan) return <PlanSheet userId={userId} recipe={shown} portions={adapted ? a.portions : portions} onClose={() => setPlan(false)} onSaved={(t) => { setPlan(false); setDone(t) }} />

  const h3 = 'text-[15px] font-bold'
  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-xs ${on ? 'border-zinc-900 bg-zinc-900 font-semibold text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900' : 'border-zinc-200 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300'}`
  return (
    <Sheet title={r.name || 'Recipe'} onClose={onClose}>
      <RecipePhotos userId={userId} recipeId={r.id} name={r.name} />
      <p className="-mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-zinc-500 dark:text-zinc-400">
        {r.source && <SourceTag source={r.source} />}
        {facts}
        {link && <> · <a href={link} target="_blank" rel="noreferrer" className="font-semibold text-accent-ink">Open source ›</a></>}
      </p>

      <div role="radiogroup" aria-label="View" className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
        {(['original', 'adapted'] as const).map((m) => (
          <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
            className={`rounded-lg py-1.5 text-sm ${mode === m ? 'bg-white font-semibold shadow-sm dark:bg-zinc-700' : 'text-zinc-500 dark:text-zinc-400'}`}>{m === 'original' ? 'Original' : 'Adapted'}</button>
        ))}
      </div>

      {adapted && (
        <div className="mt-3 flex flex-col gap-2.5">
          <div role="radiogroup" aria-label="Use" className="grid grid-cols-2 gap-1.5">
            {options.map((u) => (
              <button key={u} role="radio" aria-checked={usage === u} onClick={() => pickUsage(u)} className={`${chip(usage === u)} py-1.5 text-sm`}>
                {USAGE_LABEL[u]} <span className="font-normal opacity-70">{ranges[u][0]}–{ranges[u][1]}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Target {num(target)} kcal per portion · recipe {factorText(a.factor)}</p>
          {(usage === 'main' || usage === 'light') && sides.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Side">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">Side</span>
              {sides.map((o) => {
                const on = side?.staple.id === o.staple.id
                return <button key={o.staple.id} aria-pressed={on} onClick={() => setSide(on ? null : o)} className={chip(on)}>{o.staple.name.split(/[,(]/)[0]!.trim()}</button>
              })}
              {side && (
                <span className="flex items-center gap-1 text-xs tabular-nums">
                  <button aria-label="Less side" onClick={() => setSide({ ...side, amount: Math.max(side.staple.basis === '100g' ? 10 : 0.5, side.amount - (side.staple.basis === '100g' ? 10 : 0.5)) })} className="h-6 w-6 rounded-md bg-zinc-100 dark:bg-zinc-800">−</button>
                  {side.amount} {side.staple.basis === '100g' ? 'g' : 'pc'}
                  <button aria-label="More side" onClick={() => setSide({ ...side, amount: side.amount + (side.staple.basis === '100g' ? 10 : 0.5) })} className="h-6 w-6 rounded-md bg-zinc-100 dark:bg-zinc-800">+</button>
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Three values per portion: kcal, protein, protein per 100 kcal */}
      <div className="mt-3 grid grid-cols-3 divide-x divide-zinc-100 rounded-2xl border border-zinc-200 text-center dark:divide-zinc-800 dark:border-zinc-800">
        {[[num(per.kcal), 'kcal'], [`${Math.round(per.protein)} g`, 'protein'], [`${per.kcal > 0 ? Math.round((per.protein / per.kcal) * 1000) / 10 : 0} g`, 'per 100 kcal']].map(([v, l]) => (
          <div key={l} className="px-2 py-2">
            <div className="text-xl font-bold tabular-nums">{v}</div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{l}</div>
          </div>
        ))}
      </div>
      <p className="mt-1 text-center text-[11px] text-zinc-400">per portion{adapted && side ? ' with side' : ''}{adapted ? '' : ' · as saved'}</p>

      <div className="mt-4 flex items-center justify-between">
        <h3 className={h3}>Ingredients</h3>
        <Stepper value={portions} onChange={pickPortions} label="Portions" unit={['portion', 'portions']} />
      </div>
      <div className="mt-2 rounded-2xl border border-zinc-200 px-3 py-1 dark:border-zinc-800">
        {groups.map((g) => (
          <div key={g.label ?? 'rest'}>
            {grouped && <div className="pt-2 pb-0.5 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">{g.label ?? 'Other'}</div>}
            <AmountTable items={g.items} factor={factor} grouped={grouped} />
          </div>
        ))}
      </div>

      {/* Steps as plain text after the overview of all amounts (Rodrigo 7 December 2026: no cooking mode) */}
      {r.steps.length > 0 && (
        <>
          <h3 className={`${h3} mt-5`}>Steps</h3>
          <ol className="mt-1">
            {r.steps.map((st, n) => (
              <li key={n} className="flex gap-3 border-t border-zinc-100 py-2.5 first:border-t-0 dark:border-zinc-800">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-bold text-white dark:bg-zinc-100 dark:text-zinc-900">{n + 1}</span>
                <div className="min-w-0 flex-1">
                  <StepText text={stepText(st, r.items)} className="text-sm leading-snug" />
                  {st.timer_s ? <span className="mt-1.5 inline-block rounded-full border border-blue-200 px-2 py-0.5 text-xs font-semibold text-accent-ink dark:border-blue-900">{Math.round(st.timer_s / 60)} min</span> : null}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
      {r.notes && (
        <details className="mt-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
          <summary className="cursor-pointer text-sm font-semibold">Notes</summary>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">{r.notes}</p>
        </details>
      )}

      {done && <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">{done}</p>}
      <AddPhotoButton userId={userId} target={{ recipeId: r.id }} kind="dish" className="mt-4 flex items-center justify-center rounded-xl border border-zinc-200 py-2.5 text-sm font-semibold dark:border-zinc-700">
        Add a photo of the dish
      </AddPhotoButton>
      <div className="mt-4 flex justify-between text-sm">
        <button onClick={onEdit} className="font-semibold text-accent">Edit</button>
        <button onClick={onDelete} className="font-semibold text-red-600 dark:text-red-400">Delete</button>
      </div>
      {/* «Log» plans the chosen portions (now, a day or the fridge), adapted amounts and side included */}
      <div style={{ bottom: 'calc(-1 * max(env(safe-area-inset-bottom), 1.25rem))' }} className="sticky -mx-5 mt-3 -mb-[max(env(safe-area-inset-bottom),1.25rem)] border-t border-zinc-100 bg-white/95 px-5 pt-3 pb-[max(env(safe-area-inset-bottom),1.25rem)] backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95">
        <button onClick={() => setPlan(true)} className="w-full rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg">Log {portions} · {num(per.kcal)} kcal each</button>
      </div>
    </Sheet>
  )
}

/** «Plan N portions» (spec section 6): per portion a day and a meal, or the fridge. */
export function PlanSheet({ userId, recipe, portions, onClose, onSaved }: { userId: string; recipe: Recipe; portions: number; onClose: () => void; onSaved: (text: string) => void }) {
  const [now] = useState(() => new Date())
  const today = localDay(now)
  const [plan, setPlan] = useState<PlanSlot[]>(() => defaultRecipePlan(today, categoryAt(now), portions))
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(today, i))
  const log = planRecipe(recipe, plan, now)
  const eat = plan.filter((s) => !isFridge(s)).length
  const fridge = plan.length - eat
  const set = (i: number, slot: PlanSlot) => setPlan(plan.map((s, k) => (k === i ? slot : s)))

  const save = async () => {
    await logRecipe(userId, recipe, plan, now)
    onSaved([eat ? `Logged ${eat} ${eat === 1 ? 'portion' : 'portions'}` : null, fridge ? `${fridge} in the fridge` : null].filter(Boolean).join(' · ') + '.')
  }

  return (
    <Sheet title={`Plan ${plan.length} ${plan.length === 1 ? 'portion' : 'portions'}`} onClose={onClose}>
      <p className="-mt-1 text-sm text-zinc-500 dark:text-zinc-400">{recipe.name} · {num(perPortion(recipe).kcal)} kcal per portion. Fridge portions count once you eat them.</p>
      <ol className="mt-3 flex flex-col gap-3">
        {plan.map((slot, i) => (
          <li key={i} className="rounded-2xl bg-zinc-100 p-2.5 dark:bg-zinc-800/70">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Portion {i + 1}</span>
              {!isFridge(slot) && (
                <select aria-label={`Day of portion ${i + 1}`} value={slot.day} onChange={(e) => set(i, { ...slot, day: e.target.value })}
                  className="h-8 rounded-lg border border-zinc-200 bg-white px-2 text-sm dark:border-zinc-700 dark:bg-zinc-900">
                  {days.map((d) => <option key={d} value={d}>{dayShort(d, today)}</option>)}
                </select>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PLAN_CATEGORIES.map((c) => (
                <button key={c} aria-pressed={slot.category === c} onClick={() => set(i, c === 'fridge' ? { day: slot.day, category: 'fridge' } : { day: slot.day, category: c })}
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${slot.category === c ? (c === 'fridge' ? 'bg-sky-600 text-white' : 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900') : 'bg-white text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300'}`}>
                  {c === 'fridge' ? 'Fridge' : CATEGORY_LABEL[c]}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
      <button onClick={() => void save()} className="mt-4 w-full rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg">
        {[eat ? `Log ${eat}` : null, fridge ? `fridge ${fridge}` : null].filter(Boolean).join(' · ')}{log.drafts[0] ? ` · ${num(log.drafts[0].kcal)} kcal each` : ''}
      </button>
    </Sheet>
  )
}

// --- editor -------------------------------------------------------------------------------------------

type DraftItem = RecipeItem & { amountText: string }

function toDraft(i: RecipeItem): DraftItem {
  return { ...i, amountText: i.qty === null ? '' : String(i.qty) }
}

/** New or changed recipe: name, kind, portions, ingredients (staples are computed, others by hand), steps. */
function RecipeEditor({ recipe, folders, staples, onClose }: { recipe: Recipe; folders: string[]; staples: FoodItem[]; onClose: () => void }) {
  const [r, setR] = useState<Recipe>(recipe)
  const [newFolder, setNewFolder] = useState(false)
  const [items, setItems] = useState<DraftItem[]>(() => recipe.items.map(toDraft))
  const [stepsText, setStepsText] = useState(() => recipe.steps.map((s) => s.text).join('\n'))
  const [pick, setPick] = useState('')
  const field = 'h-10 w-full rounded-lg border border-zinc-200 bg-white px-2 text-base dark:border-zinc-700 dark:bg-zinc-900'

  const update = (k: number, patch: Partial<DraftItem>) => setItems(items.map((it, i) => {
    if (i !== k) return it
    const next = { ...it, ...patch }
    // Staples: values follow the amount
    const s = next.food_item_id ? staples.find((x) => x.id === next.food_item_id) : undefined
    const q = Number(next.amountText.replace(',', '.'))
    if (s && q > 0) {
      const v = stapleValues(s, q)
      return { ...next, qty: q, kcal: v.kcal, protein_g: v.protein }
    }
    return { ...next, qty: q > 0 ? q : null }
  }))
  const addStaple = (id: string) => {
    const s = staples.find((x) => x.id === id)
    if (!s) return
    const q = s.basis === '100g' ? 100 : 1
    const v = stapleValues(s, q)
    setItems([...items, { id: '', name: s.name, food_item_id: s.id, qty: q, unit: s.basis === '100g' ? 'g' : s.basis === 'piece' ? 'piece' : 'serving', hint: null, to_taste: false,
      kcal: v.kcal, protein_g: v.protein, source: 'staple', amountText: String(q) }])
    setPick('')
  }
  const addOther = () => setItems([...items, { id: '', name: '', food_item_id: null, qty: null, unit: 'g', hint: null, to_taste: false, kcal: 0, protein_g: 0, source: 'estimate', amountText: '' }])

  const save = async () => {
    // Ingredient ids stay stable (steps refer to them); new ones get the next free number
    const used = new Set(items.map((i) => i.id).filter(Boolean))
    let n = 1
    const next = () => { while (used.has(`i${n}`)) n++; used.add(`i${n}`); return `i${n}` }
    const finalItems: RecipeItem[] = items.filter((i) => i.name.trim()).map(({ amountText: _a, ...i }) => ({ ...i, id: i.id || next(), name: i.name.trim(), to_taste: i.qty === null, unit: i.qty === null ? null : i.unit ?? 'g' }))
    const lines = stepsText.split('\n').map((l) => l.trim()).filter(Boolean)
    const steps = lines.map((text, k) => {
      const old = recipe.steps[k]
      return { text, timer_s: old && old.text === text ? old.timer_s : timerOf(text), items: [...text.matchAll(/\{(i\d+)\}/g)].map((m) => m[1]!) }
    })
    await saveRecipe({ ...r, folder: r.folder?.trim() || null, items: finalItems, steps })
    onClose()
  }

  return (
    <Sheet title={recipe.name ? 'Edit recipe' : 'New recipe'} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <input aria-label="Name" placeholder="Name (Deutsch)" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} className={field} />
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Category" value={r.category} onChange={(e) => setR({ ...r, category: e.target.value as RecipeCategory })} className={field}>
            {RECIPE_CATEGORIES.map((c) => <option key={c} value={c}>{RECIPE_CATEGORY_LABEL[c].replace(/s$/, '')}</option>)}
          </select>
          {r.category === 'meal' && (
            <select aria-label="Protein" value={r.protein_type ?? 'mixed'} onChange={(e) => setR({ ...r, protein_type: e.target.value as ProteinType })} className={field}>
              {PROTEIN_TYPES.map((p) => <option key={p} value={p}>{PROTEIN_LABEL[p]}</option>)}
            </select>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2 text-sm">
          <label className="flex flex-col gap-1">Portions<input inputMode="decimal" value={r.portions} onChange={(e) => setR({ ...r, portions: Math.max(1, Number(e.target.value) || 1) })} className={field} /></label>
          <label className="flex flex-col gap-1">Minutes<input inputMode="numeric" value={r.prep_min ?? ''} onChange={(e) => setR({ ...r, prep_min: Number(e.target.value) > 0 ? Math.round(Number(e.target.value)) : null })} className={field} /></label>
          <label className="flex flex-col gap-1">Keeps days<input inputMode="numeric" value={r.keeps_days} onChange={(e) => setR({ ...r, keeps_days: Math.min(30, Math.max(1, Math.round(Number(e.target.value)) || 3)) })} className={field} /></label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={r.meal_prep} onChange={(e) => setR({ ...r, meal_prep: e.target.checked })} /> Meal prep</label>
        <div className="grid grid-cols-[8rem_1fr] gap-2">
          <select aria-label="Source" value={r.source ?? ''} onChange={(e) => setR({ ...r, source: (e.target.value || null) as RecipeSource | null })} className={field}>
            <option value="">No source</option>
            {RECIPE_SOURCES.map((x) => <option key={x} value={x}>{RECIPE_SOURCE_LABEL[x]}</option>)}
          </select>
          <input aria-label="Account or link" placeholder="@account or link" value={r.source_ref ?? ''} onChange={(e) => setR({ ...r, source_ref: e.target.value || null })} className={field} />
        </div>

        {/* Folder (decision 6 December 2026): exactly one, tap again to remove; «+ New folder» names a new one */}
        <div className="text-sm">
          <div className="mb-1.5 font-semibold">Folder</div>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Folder">
            {[...new Set([...folders, ...(r.folder && !folders.includes(r.folder) && !newFolder ? [r.folder] : [])])].map((f) => (
              <button key={f} role="radio" aria-checked={r.folder === f} onClick={() => { setNewFolder(false); setR({ ...r, folder: r.folder === f ? null : f }) }}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${r.folder === f ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'text-zinc-700 shadow-[inset_0_0_0_1px_rgb(228_228_231)] dark:text-zinc-300 dark:shadow-[inset_0_0_0_1px_rgb(63_63_70)]'}`}>{f}</button>
            ))}
            {!newFolder && <button onClick={() => { setNewFolder(true); setR({ ...r, folder: null }) }} className="rounded-full px-3 py-1.5 text-sm font-semibold text-accent-ink shadow-[inset_0_0_0_1px_rgb(228_228_231)] dark:shadow-[inset_0_0_0_1px_rgb(63_63_70)]">+ New folder</button>}
          </div>
          {newFolder && <input autoFocus aria-label="New folder" placeholder="Folder name" maxLength={40} value={r.folder ?? ''} onChange={(e) => setR({ ...r, folder: e.target.value || null })} className={`${field} mt-2`} />}
        </div>

        <h3 className="mt-1 text-xs font-bold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">Ingredients for {r.portions}</h3>
        <ul className="flex flex-col gap-2">
          {items.map((it, k) => (
            <li key={k} className="rounded-xl bg-zinc-100 p-2 dark:bg-zinc-800/70">
              <div className="flex gap-2">
                <input aria-label="Ingredient" value={it.name} onChange={(e) => update(k, { name: e.target.value })} className={`${field} flex-1`} />
                <button aria-label="Remove ingredient" onClick={() => setItems(items.filter((_, i) => i !== k))} className="px-2 text-zinc-500">✕</button>
              </div>
              <div className="mt-2 grid grid-cols-[1fr_5rem] gap-2">
                <input aria-label="Amount" inputMode="decimal" placeholder="nach Geschmack" value={it.amountText} onChange={(e) => update(k, { amountText: e.target.value })} className={field} />
                <select aria-label="Unit" value={it.unit ?? 'g'} disabled={!!it.food_item_id} onChange={(e) => update(k, { unit: e.target.value as RecipeItem['unit'] })} className={field}>
                  <option value="g">g</option><option value="ml">ml</option><option value="piece">pcs</option><option value="serving">serv.</option>
                </select>
              </div>
              {it.food_item_id ? (
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{num(it.kcal)} kcal · {it.protein_g} g protein (staple)</p>
              ) : (
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <label className="flex flex-col gap-1">kcal<input inputMode="decimal" value={it.kcal} onChange={(e) => update(k, { kcal: Number(e.target.value) || 0 })} className={field} /></label>
                  <label className="flex flex-col gap-1">Protein g<input inputMode="decimal" value={it.protein_g} onChange={(e) => update(k, { protein_g: Number(e.target.value) || 0 })} className={field} /></label>
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <select aria-label="Add staple" value={pick} onChange={(e) => addStaple(e.target.value)} className={field}>
            <option value="">+ Add staple</option>
            {staples.map((s) => <option key={s.id} value={s.id}>{s.name}{s.store ? ` (${s.store})` : ''}</option>)}
          </select>
          <button onClick={addOther} className="rounded-lg border border-zinc-200 px-3 text-sm font-semibold dark:border-zinc-700">+ Other</button>
        </div>

        <h3 className="mt-1 text-xs font-bold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">Instructions, one step per line</h3>
        <textarea aria-label="Instructions" rows={5} value={stepsText} onChange={(e) => setStepsText(e.target.value)}
          className="w-full rounded-lg border border-zinc-200 bg-white p-2 text-base dark:border-zinc-700 dark:bg-zinc-900" />
        <p className="-mt-2 text-xs text-zinc-500 dark:text-zinc-400">Amounts in steps: {items.map((it, k) => `{${it.id || `i${k + 1}`}} ${it.name.split(',')[0]}`).filter((x) => !x.endsWith('} ')).slice(0, 4).join(' · ')}</p>

        <button disabled={!r.name.trim() || items.every((i) => !i.name.trim())} onClick={() => void save()} className="rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg disabled:opacity-40">Save recipe</button>
      </div>
    </Sheet>
  )
}

/** Timer from the step text: «6 min», «35 bis 40 min» (the first number). */
function timerOf(text: string): number | null {
  const m = /(\d+)(?:\s*bis\s*\d+)?\s*(min|Min)/.exec(text)
  return m ? Number(m[1]) * 60 : null
}
