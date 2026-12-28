import { Fragment, type ReactNode } from "react";
import { VARIABLE_CHIPS } from "../lib/variables";

const LABEL = new Map(VARIABLE_CHIPS.map((v) => [v.key, v.label]));

export function VariableChips({ onPick }: { onPick: (code: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="كلمات تتبدّل لحالها">
      {VARIABLE_CHIPS.map((v) => (
        <button key={v.key} type="button" className="min-h-10 rounded-xl bg-violet-500/10 px-3.5 text-[13.5px] font-bold text-violet-800 hover:bg-violet-500/20 dark:text-violet-200" onClick={() => onPick(v.code)}>
          + {v.label}
        </button>
      ))}
    </div>
  );
}

/** A template's text with every known code shown as its plain name. */
export function TemplateText({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(/\{\{\s*([a-z_]+)\s*(?:\|([^}]*))?\}\}/g)) {
    const label = LABEL.get(m[1]);
    if (!label) continue;
    out.push(<Fragment key={at}>{text.slice(at, m.index)}</Fragment>);
    out.push(
      <span key={`v${m.index}`} className="rounded-lg bg-violet-500/10 px-2 py-0.5 text-[13px] font-bold text-violet-800 dark:text-violet-200" title={m[2]?.trim() ? `إذا ما توفر: ${m[2].trim()}` : undefined}>
        {label}
      </span>,
    );
    at = m.index! + m[0].length;
  }
  out.push(<Fragment key="end">{text.slice(at)}</Fragment>);
  return <>{out}</>;
}
