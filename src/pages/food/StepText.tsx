import { stepSentences } from '../../lib/recipe'

/** Step text; several sentences become a numbered list so each action stands on its own line. */
export default function StepText({ text, className }: { text: string; className?: string }) {
  const parts = stepSentences(text)
  if (parts.length < 2) return <p className={className}>{text}</p>
  return (
    <ol className={className}>
      {parts.map((x, k) => (
        <li key={k} className="grid grid-cols-[1.25rem_1fr]"><span className="text-zinc-400 tabular-nums">{k + 1}.</span><span>{x}</span></li>
      ))}
    </ol>
  )
}
