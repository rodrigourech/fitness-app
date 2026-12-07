import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import AppBar from '../components/AppBar'
import ExercisePicker from '../components/ExercisePicker'
import ExerciseSheet from '../components/ExerciseSheet'
import Field from '../components/Field'
import { DragHandle, MoveButtons } from '../components/ReorderParts'
import { affectingInjury } from '../lib/core/injury'
import { db, displayName, type Exercise, type Floor, type TemplateExercise, type TemplateSet } from '../lib/db'
import {
  activeSets,
  addTemplateExercise,
  archiveTemplate,
  removeTemplateExercise,
  renameTemplate,
  setPlannedSetCount,
  setPlannedTargets,
  setTemplateExerciseVariant,
  setTemplateRest,
} from '../lib/template'
import { effective, formatDuration, formatNumber, parseDuration, parseNumber } from '../lib/workout'
import { validRepetitionTargets } from '../lib/training'
import { saveTemplateExerciseOrder } from '../lib/reorderSave'
import { useLongPressReorder } from '../lib/useLongPressReorder'

interface Props {
  templateId: string
  onDone: () => void
}

interface Row {
  te: TemplateExercise
  name: string
  trackingType: string
  /** Default rest of the exercise, shown as placeholder */
  defaultRest: number | null
  targetReps: number
  minReps: number
  sets: TemplateSet[]
  /** Main exercise and its variants, to switch the variant used in this template */
  family: { id: string; label: string }[]
  /** Floor of the machine (variants inherit it), shown in reorder mode */
  floor: Floor | null
  /** Affected by an active injury: skipped at workout start (decision 7 December 2026) */
  injured: boolean
}

async function load(templateId: string) {
  const template = await db.template.get(templateId)
  if (!template || template.deleted_at !== null) return null
  const exercises = await db.exercise.toArray()
  const byId = new Map<string, Exercise>(exercises.map((e) => [e.id, e]))
  const injuries = await db.injury.toArray()
  const tes = (await db.template_exercise.where('template_id').equals(templateId).toArray())
    .filter((te) => te.deleted_at === null)
    .sort((a, b) => a.position - b.position)
  const rows: Row[] = await Promise.all(
    tes.map(async (te) => {
      const ex = byId.get(te.exercise_id)
      const mainId = ex?.parent_id ?? ex?.id
      const family = exercises
        .filter((e) => e.deleted_at === null && (e.id === mainId || e.parent_id === mainId))
        .sort((a, b) => (a.parent_id === null ? -1 : b.parent_id === null ? 1 : a.name.localeCompare(b.name)))
        .map((e) => ({ id: e.id, label: e.parent_id === null ? 'Main' : e.name }))
      return {
        te,
        name: ex ? displayName(ex, byId) : 'Unknown exercise',
        trackingType: ex ? effective(ex, byId).trackingType : 'weight_reps',
        defaultRest: ex ? effective(ex, byId).restS : null,
        targetReps: ex ? effective(ex, byId).targetReps : 10,
        minReps: ex ? effective(ex, byId).minReps : 7,
        sets: (await activeSets(te.id)).filter((s) => s.set_type === 'working'),
        family,
        floor: ex ? effective(ex, byId).floor : null,
        injured: !!affectingInjury(te.exercise_id, injuries, byId),
      }
    }),
  )
  return { template, rows }
}

const iconBtn = 'h-9 w-9 rounded-md bg-zinc-100 text-base disabled:opacity-30 dark:bg-zinc-800'

export default function TemplateEditor({ templateId, onDone }: Props) {
  const data = useLiveQuery(() => load(templateId), [templateId])
  const [picking, setPicking] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [sheet, setSheet] = useState<string | null>(null)
  const ids = useMemo(() => data?.rows.map((r) => r.te.id) ?? [], [data])
  // Long press on an exercise reorders the list (decision 5 November 2026)
  const reorder = useLongPressReorder({
    ids,
    enabled: ids.length > 1,
    label: (id) => data?.rows.find((r) => r.te.id === id)?.name ?? 'Exercise',
    onCommit: (next) => saveTemplateExerciseOrder(templateId, next),
  })

  if (data === undefined) return null
  if (data === null) {
    return (
      <main className="mx-auto max-w-xl px-4">
        <AppBar />
        <p className="mb-4 text-zinc-500">This workout no longer exists.</p>
        <button onClick={onDone} className="rounded-lg bg-accent px-4 py-2 text-accent-fg">
          Back
        </button>
      </main>
    )
  }
  const { template } = data
  const rowById = new Map(data.rows.map((r) => [r.te.id, r]))
  const rows = reorder.order.map((id) => rowById.get(id)).filter((r) => r !== undefined)
  const sorting = reorder.active

  return (
    <main className="mx-auto max-w-xl px-4 pb-16">
      <AppBar>
        {sorting ? (
          <button onClick={() => reorder.setActive(false)} className="rounded-full bg-zinc-900 px-4 py-1.5 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
            Done
          </button>
        ) : (
          <button onClick={onDone} className="rounded-lg bg-accent px-4 py-1.5 text-sm font-semibold text-accent-fg">
            Done
          </button>
        )}
      </AppBar>

      {sorting ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">{template.name}</h1>
          <p className="mt-1 mb-4 text-sm text-zinc-500 dark:text-zinc-400">Drag to reorder · ▼ downstairs · ▲ upstairs</p>
        </>
      ) : (
      <label className="mb-4 flex flex-col gap-1">
        <span className="text-sm font-semibold">Workout name</span>
        <input
          key={template.name}
          defaultValue={template.name}
          onBlur={(e) => void renameTemplate(template, e.target.value)}
          className="rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-lg font-semibold outline-none dark:border-zinc-700"
        />
      </label>
      )}

      <ol {...reorder.listProps} aria-label="Exercises" className={`${reorder.listProps.className} flex flex-col gap-3`}>
        {rows.map((r, i) => {
          const first = r.sets[0]
          if (sorting) {
            const rest = r.te.rest_s ?? r.defaultRest
            return (
              <li key={r.te.id} {...reorder.itemProps(r.te.id, 'card px-3 py-2.5')} aria-label={`${r.name}, position ${i + 1} of ${rows.length}`}>
                <div className="flex min-h-11 items-center gap-3">
                  <DragHandle />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{r.name}</span>
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      {r.sets.length} {r.sets.length === 1 ? 'set' : 'sets'}
                      {rest ? ` · ${rest} s` : ''}
                    </span>
                  </span>
                  {r.floor && (
                    <span className="reorder-floor" role="img" aria-label={r.floor === 'unten' ? 'downstairs' : 'upstairs'}>
                      {r.floor === 'unten' ? '▼' : '▲'}
                    </span>
                  )}
                  <MoveButtons name={r.name} first={i === 0} last={i === rows.length - 1} onMove={(d) => reorder.move(r.te.id, d)} />
                </div>
              </li>
            )
          }
          return (
            <li key={r.te.id} {...reorder.itemProps(r.te.id, 'card p-3')}>
              <div className="mb-2 flex items-start justify-between gap-2">
                <button onClick={() => setSheet(r.te.exercise_id)} className="text-left">
                  <h2 className="font-semibold underline-offset-2 hover:underline">
                    <span className="mr-1 text-zinc-400 tabular-nums">{i + 1}.</span>
                    {r.name} <span className="text-zinc-400">›</span>
                    {r.injured && <span className="ml-1.5 rounded-md bg-red-100 px-1.5 py-0.5 align-[2px] text-[10px] font-bold tracking-wide text-red-800 dark:bg-red-900/50 dark:text-red-200">INJURED</span>}
                  </h2>
                </button>
                <div className="flex shrink-0 gap-1">
                  <button aria-label="Remove exercise" onClick={() => void removeTemplateExercise(r.te)} className={`${iconBtn} text-red-600 dark:text-red-400`}>
                    ✕
                  </button>
                </div>
              </div>

              {r.family.length > 1 && (
                <div className="mb-3 flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs text-zinc-500 dark:text-zinc-400">Variant</span>
                  {r.family.map((f) => (
                    <button
                      key={f.id}
                      aria-pressed={f.id === r.te.exercise_id}
                      onClick={() => void setTemplateExerciseVariant(r.te, f.id)}
                      className={`rounded-full px-3 py-1 text-sm ${
                        f.id === r.te.exercise_id
                          ? 'bg-accent text-accent-fg'
                          : 'bg-zinc-100 dark:bg-zinc-800'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">Sets</span>
                  <div className="flex items-center gap-1">
                    <button aria-label="Fewer sets" disabled={r.sets.length <= 1} onClick={() => void setPlannedSetCount(r.te, r.sets.length - 1)} className={iconBtn}>
                      −
                    </button>
                    <span className="w-6 text-center tabular-nums">{r.sets.length}</span>
                    <button aria-label="More sets" disabled={r.sets.length >= 10} onClick={() => void setPlannedSetCount(r.te, r.sets.length + 1)} className={iconBtn}>
                      +
                    </button>
                  </div>
                </div>

                {r.trackingType === 'weight_reps' && (
                  <>
                    <Target label="Min reps">
                      <Field
                        label="Min reps override"
                        inputMode="numeric"
                        value={formatNumber(first?.target_reps_min ?? null)}
                        placeholder={String(r.minReps)}
                        onCommit={(v) => commitReps(v, first?.target_reps_max ?? r.targetReps, r.minReps, true, (n) => setPlannedTargets(r.te, { target_reps_min: n }))}
                      />
                    </Target>
                    <Target label="Max reps">
                      <Field
                        label="Max reps override"
                        inputMode="numeric"
                        value={formatNumber(first?.target_reps_max ?? null)}
                        placeholder={String(r.targetReps)}
                        onCommit={(v) => commitReps(v, r.targetReps, first?.target_reps_min ?? r.minReps, false, (n) => setPlannedTargets(r.te, { target_reps_max: n }))}
                      />
                    </Target>
                    <Target label="kg">
                      <Field
                        label="Target weight kg"
                        inputMode="decimal"
                        value={formatNumber(first?.target_weight ?? null)}
                        onCommit={(v) => commitNum(v, (n) => setPlannedTargets(r.te, { target_weight: n }))}
                      />
                    </Target>
                  </>
                )}
                {r.trackingType === 'distance_duration' && (
                  <Target label="km">
                    <Field
                      label="Target distance km"
                      inputMode="decimal"
                      value={formatNumber(first?.target_distance_km ?? null)}
                      onCommit={(v) => commitNum(v, (n) => setPlannedTargets(r.te, { target_distance_km: n }))}
                    />
                  </Target>
                )}
                <Target label="Rest" wide>
                  <Field
                    label="Rest in this workout"
                    inputMode="text"
                    placeholder={r.defaultRest ? formatDuration(r.defaultRest) : 'mm:ss'}
                    value={formatDuration(r.te.rest_s)}
                    onCommit={(v) => {
                      if (!v.trim()) {
                        void setTemplateRest(r.te, null)
                        return true
                      }
                      const n = parseDuration(v)
                      if (n === undefined) return false
                      void setTemplateRest(r.te, n)
                      return true
                    }}
                  />
                </Target>
                {r.trackingType !== 'weight_reps' && (
                  <Target label="Time" wide>
                    <Field
                      label="Target time"
                      inputMode="text"
                      placeholder="mm:ss"
                      value={formatDuration(first?.target_duration_s ?? null)}
                      onCommit={(v) => {
                        const n = parseDuration(v)
                        if (n === undefined) return false
                        void setPlannedTargets(r.te, { target_duration_s: n })
                        return true
                      }}
                    />
                  </Target>
                )}
              </div>
            </li>
          )
        })}
        {reorder.placeholder && <li aria-hidden="true" className="reorder-placeholder" style={reorder.placeholder} />}
      </ol>
      <p className="sr-only" aria-live="polite">{reorder.announcement}</p>
      {rows.length === 0 && <p className="text-zinc-500">No exercises yet.</p>}
      {!sorting && (<>

      <button
        onClick={() => setPicking(true)}
        className="mt-4 w-full rounded-xl border border-dashed border-zinc-300 py-3 text-sm font-semibold text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
      >
        + Add exercise
      </button>

      {confirmDelete ? (
        <div className="mt-8 rounded-xl border border-red-300 p-3 dark:border-red-900">
          <p className="mb-3 text-sm">Archive «{template.name}»? It moves to the section Archive and can be restored there. Past workouts stay in the history.</p>
          <div className="flex gap-2">
            <button onClick={() => setConfirmDelete(false)} className="flex-1 rounded-lg py-2 text-sm">
              Cancel
            </button>
            <button
              onClick={() => void archiveTemplate(template).then(onDone)}
              className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white"
            >
              Archive
            </button>
          </div>
        </div>
      ) : (
        <button onClick={() => setConfirmDelete(true)} className="mt-8 w-full py-3 text-sm text-red-600 dark:text-red-400">
          Archive workout
        </button>
      )}
      </>)}

      {sheet && <ExerciseSheet exerciseId={sheet} onClose={() => setSheet(null)} />}
      {picking && (
        <ExercisePicker
          userId={template.user_id}
          title="Add to workout"
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false)
            void addTemplateExercise(template.id, id)
          }}
        />
      )}
    </main>
  )
}

function Target({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`flex flex-col gap-1 ${wide ? 'w-24' : 'w-16'}`}>
      <span className="text-xs text-zinc-500 dark:text-zinc-400">{label}</span>
      {children}
    </div>
  )
}

function commitReps(input: string, target: number, minimum: number, isMinimum: boolean, save: (n: number | null) => Promise<void>): boolean {
  const n = parseNumber(input)
  if (n === undefined || !validRepetitionTargets(isMinimum ? target : n ?? target, isMinimum ? n ?? minimum : minimum)) return false
  void save(n)
  return true
}

function commitNum(input: string, save: (n: number | null) => Promise<void>): boolean {
  const n = parseNumber(input)
  if (n === undefined) return false
  void save(n)
  return true
}
