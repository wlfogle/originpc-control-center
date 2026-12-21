import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { KEY_LABELS, KEY_ROWS } from "../lib/keyboardData";
import { scaleHex } from "../lib/uiModel";

interface Props {
  selected: string[];
  onSelect: (key: string) => void;
  colors?: Record<string, string>;
  brightness?: number;
}
export function Keyboard({ selected, onSelect, colors = {}, brightness = 100 }: Props) {
  const [focusKey, setFocusKey] = useState("esc");
  function move(e: KeyboardEvent<HTMLButtonElement>, row: number, column: number) {
    let r = row, c = column;
    switch (e.key) {
      case "ArrowLeft": c = Math.max(0, c - 1); break;
      case "ArrowRight": c = Math.min(KEY_ROWS[r].length - 1, c + 1); break;
      case "ArrowUp": r = Math.max(0, r - 1); break;
      case "ArrowDown": r = Math.min(KEY_ROWS.length - 1, r + 1); break;
      case "Home": c = 0; break;
      case "End": c = KEY_ROWS[r].length - 1; break;
      default: return;
    }
    e.preventDefault();
    const key = KEY_ROWS[r][Math.min(c, KEY_ROWS[r].length - 1)];
    setFocusKey(key);
    e.currentTarget.closest(".keyboard")?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
  }
  return <div className="keyboard-scroll">
    <div className="keyboard" role="group" aria-label="Mapped keyboard keys">
      {[KEY_ROWS.slice(0, 6), KEY_ROWS.slice(6)].map((rows, zone) => <div className={zone === 0 ? "keyboard-main" : "keyboard-pad"} key={zone}>
      {rows.map((row, index) => { const r = index + (zone === 0 ? 0 : 6); return <div className="keyboard-row" key={r}>
        {row.map((key, c) => <button type="button" key={key} data-key={key}
          className={`keyboard-key ${selected.includes(key) ? "key-selected" : ""}`}
          style={{ "--key-color": scaleHex(colors[key] ?? "#000000", brightness) } as CSSProperties}
          aria-label={`${KEY_LABELS[key] ?? key.toUpperCase()} (${key})`}
          aria-pressed={selected.includes(key)} tabIndex={focusKey === key ? 0 : -1}
          onFocus={() => setFocusKey(key)} onKeyDown={e => move(e, r, c)} onClick={() => onSelect(key)}>
          {KEY_LABELS[key] ?? (key.startsWith("kp_") ? `Num ${key.slice(3)}` : key.toUpperCase())}
        </button>)}
      </div>; })}
      </div>)}
    </div>
  </div>;
}
