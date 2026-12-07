import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import Sheet from '../../components/Sheet'
import { useSwipeX } from '../../hooks/useSwipeX'
import { db, type FoodCategory, type FoodItem, type FridgeItem, type InventoryItem } from '../../lib/db'
import { CATEGORIES, CATEGORY_LABEL, categoryAt, localDay } from '../../lib/food'
import { addStock, closeStock, setStockLeft, stockAmount, tracksAmount, visibleStock } from '../../lib/kitchen'
import { offerUndo } from '../../lib/undo'
import { saveRows } from '../../lib/sync'
import { discardFridge, eatFromFridge, freshState } from '../../lib/recipe'

// Kitchen (spec section 7, simplified 7 December 2026) and the meal prep section in the Day view (section 6). Cooked
// portions stay on top as «Meal prep» with their eat-by day. Below one list «Stock» without places or dates: meat with
// the amount left, everything else only present. Swipe right: used up (with Undo); swipe left: delete.

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function weekday(day: string): string {
  return WEEKDAY[new Date(`${day}T12:00:00`).getDay()]!
}


const STATE_TEXT = { ok: 'text-zinc-500 dark:text-zinc-400', today: 'font-semibold text-orange-600 dark:text-orange-400', expired: 'font-semibold text-red-600 dark:text-red-400' }

function SwipeRow({ children, left, onLeft, right, onRight }: { children: React.ReactNode; left?: string; onLeft?: () => void; right?: string; onRight?: () => void }) {
  const swipe = useSwipeX((dir) => (dir === 'left' ? onLeft?.() : onRight?.()), { left: !!onLeft, right: !!onRight })
  return (
    <li className="relative touch-pan-y" {...swipe.handlers}>
      {swipe.dx !== 0 && (
        <div aria-hidden="true" className={`absolute inset-0 flex items-center rounded-2xl px-5 text-sm font-semibold text-white ${swipe.dx < 0 ? 'justify-end bg-red-600' : 'justify-start bg-emerald-600'}`}>
          {swipe.dx < 0 ? left : right}
        </div>
      )}
      <div className="relative" style={swipe.dx ? { transform: `translateX(${swipe.dx}px)` } : { transition: 'transform 150ms ease-out' }}>{children}</div>
    </li>
  )
}

function Confirm({ title, text, action, danger = true, onCancel, onConfirm }: { title: string; text: string; action: string; danger?: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Sheet title={title} onClose={onCancel}>
      <p className="text-sm text-zinc-600 dark:text-zinc-300">{text}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onCancel} className="rounded-xl border border-zinc-200 py-3 text-sm font-semibold dark:border-zinc-700">Cancel</button>
        <button onClick={onConfirm} className={`rounded-xl py-3 text-sm font-semibold text-white ${danger ? 'bg-red-600' : 'bg-emerald-600'}`}>{action}</button>
      </div>
    </Sheet>
  )
}

// --- fridge portions (Day view and Kitchen) --------------------------------------------------------------

export function FridgeSection({ userId, today, compact = false }: { userId: string; today: string; compact?: boolean }) {
  const items = useLiveQuery(() => db.fridge_item.toArray(), [])
  const [eat, setEat] = useState<FridgeItem | null>(null)
  const [discard, setDiscard] = useState<FridgeItem | null>(null)
  const live = (items ?? []).filter((f) => f.deleted_at === null && f.portions > 0).sort((a, b) => a.eat_by.localeCompare(b.eat_by))
  if (live.length === 0) return null
  return (
    <section aria-label="Meal prep" className="flex flex-col gap-2">
      <h3 className={compact ? 'flex items-baseline gap-2 text-sm font-bold' : 'text-xs font-bold tracking-wide text-zinc-500 uppercase dark:text-zinc-400'}>Meal prep</h3>
      <ul className="flex flex-col gap-2">
        {live.map((f) => {
          const state = freshState(f.eat_by, today)
          return (
            <SwipeRow key={f.id} left="Discard" onLeft={() => setDiscard(f)}>
              <div className="card flex items-center gap-3 p-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{f.title}</span>
                  <span className={`block text-sm ${STATE_TEXT[state]}`}>
                    {f.portions} {f.portions === 1 ? 'portion' : 'portions'} · {state === 'today' ? 'eat today' : state === 'expired' ? 'expired' : `cooked ${weekday(localDay(f.cooked_at))} · eat by ${weekday(f.eat_by)}`}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm text-zinc-500 tabular-nums dark:text-zinc-400">{Math.round(f.kcal)} kcal<br />{Math.round(f.protein_g)} g</span>
                <button onClick={() => setEat(f)} className="shrink-0 rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">Eat</button>
              </div>
            </SwipeRow>
          )
        })}
      </ul>
      {eat && <EatSheet userId={userId} item={eat} onClose={() => setEat(null)} />}
      {discard && (
        <Confirm title="Discard portions?" text={`${discard.portions} ${discard.portions === 1 ? 'portion' : 'portions'} of «${discard.title}» are discarded without an entry.`} action="Discard"
          onCancel={() => setDiscard(null)} onConfirm={() => { void discardFridge(discard); setDiscard(null) }} />
      )}
    </section>
  )
}

function EatSheet({ userId, item, onClose }: { userId: string; item: FridgeItem; onClose: () => void }) {
  const [now] = useState(() => new Date())
  const [category, setCategory] = useState<FoodCategory>(categoryAt(now))
  const [timeText, setTimeText] = useState(() => `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`)
  const save = async () => {
    const [h, m] = timeText.split(':').map(Number)
    const at = new Date(now)
    at.setHours(h ?? now.getHours(), m ?? now.getMinutes(), 0, 0)
    await eatFromFridge(userId, item, category, at.toISOString())
    onClose()
  }
  return (
    <Sheet title={`Eat ${item.title}`} onClose={onClose}>
      <p className="-mt-1 text-sm text-zinc-500 dark:text-zinc-400">1 portion · {Math.round(item.kcal)} kcal · {Math.round(item.protein_g)} g protein. Stock was taken when cooking.</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {CATEGORIES.filter((c) => c !== 'drinks').map((c) => (
          <button key={c} aria-pressed={category === c} onClick={() => setCategory(c)}
            className={`rounded-full px-3 py-1 text-sm font-semibold ${category === c ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'}`}>
            {CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>
      <label className="mt-3 flex items-center justify-between text-sm font-semibold">
        Time
        <input type="time" value={timeText} onChange={(e) => setTimeText(e.target.value)} className="h-10 w-32 rounded-lg border border-zinc-200 bg-white px-2 text-base dark:border-zinc-700 dark:bg-zinc-900" />
      </label>
      <button onClick={() => void save()} className="mt-4 w-full rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg">Log as {CATEGORY_LABEL[category].toLowerCase()}</button>
    </Sheet>
  )
}

// --- kitchen stock (simplified 7 December 2026) ------------------------------------------------------------

export default function KitchenView({ userId, today, onStaples }: { userId: string; today: string; onStaples: () => void }) {
  const stock = useLiveQuery(() => db.inventory_item.toArray(), [])
  const staples = useLiveQuery(() => db.food_item.toArray(), [])
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<InventoryItem | null>(null)
  const [remove, setRemove] = useState<InventoryItem | null>(null)
  if (stock === undefined || staples === undefined) return null
  // Tracked items (meat) first, then the rest, each by name
  const items = visibleStock(stock, today).sort((a, b) => Number(b.tracked) - Number(a.tracked) || a.name.localeCompare(b.name))

  async function usedUp(item: InventoryItem) {
    await closeStock(userId, item, 'used_up')
    offerUndo(`${item.name} used up`, item.id, async () => {
      const current = await db.inventory_item.get(item.id)
      if (current) await saveRows('inventory_item', [{ ...current, deleted_at: null, qty_left: item.qty_left }])
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <FridgeSection userId={userId} today={today} compact />
      <section aria-label="Stock" className="flex flex-col gap-2">
        <h3 className="flex items-baseline gap-2 text-sm font-bold">Stock <span className="text-xs font-normal text-zinc-400">{items.length}</span></h3>
        {items.length === 0 ? <p className="text-sm text-zinc-500 dark:text-zinc-400">Nothing in stock.</p> : (
          <ul className="card divide-y divide-zinc-100 overflow-hidden dark:divide-zinc-800">
            {items.map((i) => (
              <SwipeRow key={i.id} left="Delete" onLeft={() => setRemove(i)} right="Used up" onRight={() => void usedUp(i)}>
                <StockRow item={i} onOpen={() => setEditing(i)} />
              </SwipeRow>
            ))}
          </ul>
        )}
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Swipe right when used up, left to delete. Only meat keeps an amount; meals take it off.</p>
      </section>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => setAdding(true)} className="rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg">+ Add</button>
        <button onClick={onStaples} className="rounded-xl border border-zinc-200 bg-white py-3 text-sm font-semibold dark:border-zinc-700 dark:bg-zinc-900">Staples ›</button>
      </div>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">Tip: send Claude a receipt or a photo of what you bought, it books it in after you confirm.</p>

      {adding && <AddStockSheet userId={userId} staples={staples.filter((s) => s.deleted_at === null)} onClose={() => setAdding(false)} />}
      {editing && <EditStockSheet userId={userId} item={editing} onClose={() => setEditing(null)} onUsedUp={() => { void usedUp(editing); setEditing(null) }} />}
      {remove && (
        <Confirm title="Delete item?" text={`«${remove.name}» leaves the stock.`} action="Delete"
          onCancel={() => setRemove(null)} onConfirm={() => { void closeStock(userId, remove, 'discard'); setRemove(null) }} />
      )}
    </div>
  )
}

function StockRow({ item: i, onOpen }: { item: InventoryItem; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="flex w-full items-baseline justify-between gap-3 bg-[var(--card)] px-3 py-2.5 text-left">
      <span className="min-w-0 truncate">{i.name}</span>
      {i.tracked && <span className="shrink-0 text-sm tabular-nums"><b>{stockAmount(i.qty_left, i.unit)}</b><span className="text-zinc-500 dark:text-zinc-400"> of {stockAmount(i.qty_initial, i.unit)}</span></span>}
    </button>
  )
}

function AddStockSheet({ userId, staples, onClose }: { userId: string; staples: FoodItem[]; onClose: () => void }) {
  const [stapleId, setStapleId] = useState('')
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')
  const [unit, setUnit] = useState<'g' | 'ml' | 'piece'>('g')
  const field = 'h-10 w-full rounded-lg border border-zinc-200 bg-white px-2 text-base dark:border-zinc-700 dark:bg-zinc-900'
  const staple = staples.find((s) => s.id === stapleId)
  const label = staple?.name ?? name
  // Amount only for meat (decision 7 December 2026)
  const tracked = tracksAmount(label)
  const q = Number(qty.replace(',', '.'))
  const valid = label.trim() && (!tracked || q > 0)
  const save = async () => {
    await addStock(userId, { name: label, food_item_id: staple?.id ?? null, unit: tracked ? unit : null, qty: tracked ? q : null })
    onClose()
  }
  return (
    <Sheet title="Add to stock" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <select aria-label="Staple" value={stapleId} onChange={(e) => { setStapleId(e.target.value); const s = staples.find((x) => x.id === e.target.value); if (s) setUnit(s.basis === '100g' ? 'g' : 'piece') }} className={field}>
          <option value="">Other product</option>
          {staples.map((s) => <option key={s.id} value={s.id}>{s.name}{s.store ? ` (${s.store})` : ''}</option>)}
        </select>
        {!staple && <input aria-label="Name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className={field} />}
        {tracked && (
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <input aria-label="Amount" inputMode="decimal" placeholder={staple?.package_g ? `Pack ${staple.package_g}` : 'Amount'} value={qty} onChange={(e) => setQty(e.target.value)} className={field} />
            <select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as 'g' | 'ml' | 'piece')} className={field}>
              <option value="g">g</option><option value="ml">ml</option><option value="piece">pieces</option>
            </select>
          </div>
        )}
        <p className="-mt-1 text-xs text-zinc-500 dark:text-zinc-400">{tracked ? 'Meat keeps an amount; meals take it off.' : 'Only in stock, no amount. Swipe it away when used up.'}</p>
        <button disabled={!valid} onClick={() => void save()} className="rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg disabled:opacity-40">Add</button>
      </div>
    </Sheet>
  )
}

function EditStockSheet({ userId, item, onClose, onUsedUp }: { userId: string; item: InventoryItem; onClose: () => void; onUsedUp: () => void }) {
  const [left, setLeft] = useState(item.qty_left === null ? '' : String(item.qty_left))
  const [confirm, setConfirm] = useState(false)
  const save = async () => {
    const v = Number(left.replace(',', '.'))
    if (item.tracked && Number.isFinite(v) && v !== item.qty_left) await setStockLeft(userId, item, v)
    onClose()
  }
  if (confirm) {
    return <Confirm title="Delete item?" text={`«${item.name}» leaves the stock.`} action="Delete"
      onCancel={() => setConfirm(false)} onConfirm={() => { void closeStock(userId, item, 'discard'); onClose() }} />
  }
  return (
    <Sheet title={item.name} onClose={onClose}>
      {item.tracked && (
        <label className="flex items-center justify-between text-sm font-semibold">Left ({item.unit === 'piece' ? 'pieces' : item.unit})
          <input inputMode="decimal" value={left} onChange={(e) => setLeft(e.target.value)} className="h-10 w-28 rounded-lg border border-zinc-200 bg-white px-2 text-right text-base tabular-nums dark:border-zinc-700 dark:bg-zinc-900" />
        </label>
      )}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onUsedUp} className="rounded-xl border border-zinc-200 py-3 text-sm font-semibold dark:border-zinc-700">Used up</button>
        <button onClick={() => setConfirm(true)} className="rounded-xl border border-zinc-200 py-3 text-sm font-semibold text-red-600 dark:border-zinc-700 dark:text-red-400">Delete</button>
      </div>
      {item.tracked && <button onClick={() => void save()} className="mt-2 w-full rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg">Save</button>}
    </Sheet>
  )
}
