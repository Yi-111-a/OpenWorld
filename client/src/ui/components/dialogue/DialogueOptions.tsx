import type { DialogueOption } from "../../dialogue/dialogue-types";

export interface DialogueOptionsProps {
  options: DialogueOption[];
  focusIndex: number;
  pendingId?: string | null;
  onFocus: (i: number) => void;
  onChoose: (option: DialogueOption) => void;
}

/** Selectable dialogue options. Keyboard navigation (up/down/digits/Enter) is
 * driven by the box via focusIndex; this renders + handles mouse. */
export function DialogueOptions({ options, focusIndex, pendingId, onFocus, onChoose }: DialogueOptionsProps) {
  if (options.length === 0) return null;
  return (
    <ul className="wx-dlg-options" role="listbox" aria-label="dialogue options" data-testid="dialogue-options">
      {options.map((opt, i) => {
        const focused = i === focusIndex;
        const isPending = pendingId === opt.id;
        return (
          <li key={opt.id} role="option" aria-selected={focused} aria-disabled={!opt.enabled}>
            <button
              type="button"
              className={`wx-dlg-option${focused ? " is-focused" : ""}`}
              disabled={!opt.enabled || isPending}
              data-testid={`dialogue-option-${opt.id}`}
              onMouseEnter={() => onFocus(i)}
              onClick={() => opt.enabled && !isPending && onChoose(opt)}
            >
              <span className="wx-dlg-option__frame">
                <span className="wx-dlg-option__num" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="wx-dlg-option__label wx-truncate">{opt.label}</span>
                {isPending && <span className="wx-dlg-option__spinner wx-spin" aria-hidden="true" />}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
