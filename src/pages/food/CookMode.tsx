import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Recipe } from '../../lib/db'
import { itemAmount, stepItems, stepText, tableName } from '../../lib/recipe'
import StepText from './StepText'

// Cooking mode (spec section 5, redesigned in release 2 of «Auftrag Rezeptseite», 5 December 2026): one step per
// screen in large type without amounts, below it «You need» with the step's ingredients as a table to tick off, an
// optional timer that keeps running while paging, Back and Next at the thumb, swipe works too. The overview of all
// steps is the recipe detail. The screen stays on (Wake Lock) while cooking. «Done» leads to logging or planning.

function clock(s: number): string {
  const m = Math.floor(Math.max(0, s) / 60)
  return `${m}:${String(Math.max(0, s) % 60).padStart(2, '0')}`
}

interface Timer {
  step: number
  total: number
  /** Remaining seconds when paused, else null */
  paused: number | null
  endsAt: number
}

// On the last step (and below the list) a button adds a photo of the dish (decision 22 November 2026).
export default function CookMode({ recipe: r, portions, photo, onClose, onDone }: { recipe: Recipe; portions: number; photo?: ReactNode; onClose: () => void; onDone: () => void }) {
  const factor = portions / (r.portions > 0 ? r.portions : 1)
  const [index, setIndex] = useState(0)
  const [have, setHave] = useState<Set<string>>(new Set())
  const [timer, setTimer] = useState<Timer | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const rang = useRef(false)
  const touch = useRef<number | null>(null)
  const total = r.steps.length
  const step = r.steps[index]

  // Keep the screen on while cooking
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    const take = async () => {
      try {
        lock = (await navigator.wakeLock?.request('screen')) ?? null
      } catch {
        lock = null
      }
    }
    void take()
    const again = () => { if (document.visibilityState === 'visible') void take() }
    document.addEventListener('visibilitychange', again)
    return () => {
      document.removeEventListener('visibilitychange', again)
      void lock?.release().catch(() => {})
    }
  }, [])

  // Timer tick, sound and vibration at zero
  useEffect(() => {
    if (!timer || timer.paused !== null) return
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [timer])
  const left = timer ? (timer.paused ?? Math.ceil((timer.endsAt - now) / 1000)) : 0
  useEffect(() => {
    if (!timer || timer.paused !== null || left > 0 || rang.current) return
    rang.current = true
    try {
      navigator.vibrate?.([300, 150, 300])
      const ctx = new AudioContext()
      const o = ctx.createOscillator()
      o.frequency.value = 880
      o.connect(ctx.destination)
      o.start()
      o.stop(ctx.currentTime + 0.6)
    } catch {
      /* no audio */
    }
  }, [timer, left])

  const startTimer = (n: number) => {
    const s = r.steps[n]?.timer_s
    if (!s) return
    rang.current = false
    setNow(Date.now())
    setTimer({ step: n, total: s, paused: null, endsAt: Date.now() + s * 1000 })
  }
  const toggleTimer = () => {
    if (!timer) return
    if (timer.paused !== null) setTimer({ ...timer, paused: null, endsAt: Date.now() + timer.paused * 1000 })
    else setTimer({ ...timer, paused: Math.max(0, left) })
  }
  const go = (n: number) => setIndex(Math.min(total - 1, Math.max(0, n)))
  const tick = (key: string) => {
    const next = new Set(have)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setHave(next)
  }
  const used = step ? stepItems(step, r.items) : []

  return (
    <div role="dialog" aria-label={`Cooking ${r.name}`} className="font-recipe fixed inset-0 z-40 flex flex-col bg-white pt-[env(safe-area-inset-top)] pb-[max(env(safe-area-inset-bottom),0.75rem)] dark:bg-zinc-950">
      <header className="grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-2 px-4 py-3 text-sm">
        <button onClick={onClose} aria-label="Close cooking mode" className="text-left font-semibold text-accent-ink">Close</button>
        <b className="truncate text-center">{r.name}</b>
        <span className="text-right text-zinc-500 dark:text-zinc-400">{portions} {portions === 1 ? 'portion' : 'portions'}</span>
      </header>
      {step && (
        <div className="flex min-h-0 flex-1 flex-col px-4"
          onTouchStart={(e) => { touch.current = e.touches[0]?.clientX ?? null }}
          onTouchEnd={(e) => {
            const start = touch.current
            const end = e.changedTouches[0]?.clientX
            touch.current = null
            if (start === null || end === undefined || Math.abs(end - start) < 60) return
            go(index + (end < start ? 1 : -1))
          }}>
          <div className="flex gap-1" aria-hidden="true">
            {r.steps.map((_, n) => <span key={n} className={`h-1 flex-1 rounded-full ${n < index ? 'bg-emerald-600' : n === index ? 'bg-accent' : 'bg-zinc-200 dark:bg-zinc-800'}`} />)}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <p className="mt-5 text-xs font-semibold tracking-widest text-zinc-500 uppercase dark:text-zinc-400">Step {index + 1} of {total}</p>
            <StepText text={stepText(step, r.items)} className="mt-2 flex flex-col gap-1 text-base leading-snug font-medium" />
            {used.length > 0 && (
              <div className="mt-5 rounded-2xl border border-zinc-200 px-3.5 py-1 dark:border-zinc-800">
                <div className="pt-2 pb-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">You need</div>
                <ul>
                  {used.map((i) => {
                    const a = itemAmount(i, factor)
                    const key = `${index}:${i.id}`
                    const ok = have.has(key)
                    return (
                      <li key={i.id} className="border-t border-zinc-100 first:border-t-0 dark:border-zinc-800">
                        <button onClick={() => tick(key)} aria-pressed={ok} className={`grid w-full grid-cols-[1.5rem_4.5rem_1fr] items-baseline gap-2 py-2 text-left text-[15px] ${ok ? 'text-zinc-400 line-through' : ''}`}>
                          <span className={`flex h-5 w-5 items-center justify-center self-center rounded-md border-[1.5px] text-xs font-bold ${ok ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-zinc-300 dark:border-zinc-600'}`}>{ok ? '✓' : ''}</span>
                          <b className="text-right tabular-nums">{a.amount ?? '–'}</b>
                          <span>{tableName(i, true)}{a.hint && <span className="text-zinc-500"> · {a.hint}</span>}{!a.amount && <span className="text-zinc-500"> · to taste</span>}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {step.timer_s && (
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-blue-50 p-3 dark:bg-blue-950/50">
                <span className="text-3xl font-bold text-blue-900 tabular-nums dark:text-blue-200">{timer?.step === index ? clock(left) : clock(step.timer_s)}</span>
                {timer?.step === index ? (
                  <span className="flex gap-2">
                    <button onClick={toggleTimer} className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">{timer.paused !== null ? 'Resume' : left <= 0 ? 'Done' : 'Pause'}</button>
                    <button onClick={() => setTimer(null)} className="rounded-xl border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700">Reset</button>
                  </span>
                ) : (
                  <button onClick={() => startTimer(index)} className="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-fg">Start timer</button>
                )}
              </div>
            )}
          </div>
          {index === total - 1 && photo && <div className="flex flex-col pt-3">{photo}</div>}
          <div className="flex gap-2 pt-3">
            <button disabled={index === 0} onClick={() => go(index - 1)} className="flex-[0.6] rounded-2xl bg-zinc-100 py-4 text-base font-semibold text-zinc-700 disabled:opacity-40 dark:bg-zinc-800 dark:text-zinc-200">‹ Back</button>
            {index < total - 1
              ? <button onClick={() => go(index + 1)} className="flex-1 rounded-2xl bg-accent py-4 text-base font-semibold text-accent-fg">Next step ›</button>
              : <button onClick={onDone} className="flex-1 rounded-2xl bg-emerald-600 py-4 text-base font-semibold text-white">Done · log {portions}</button>}
          </div>
        </div>
      )}
      {timer && timer.step !== index && (
        <button onClick={() => go(timer.step)} className="fixed right-4 bottom-28 rounded-full bg-zinc-900 px-3 py-1.5 text-sm font-semibold text-white tabular-nums shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
          Step {timer.step + 1} · {clock(left)}
        </button>
      )}
    </div>
  )
}
