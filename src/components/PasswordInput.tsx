import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/** Camp de contrasenya amb l'ull per veure-la o amagar-la */
export function PasswordInput({ value, onChange, autoComplete = "current-password", required, autoFocus, minLength }: {
  value: string; onChange: (v: string) => void; autoComplete?: string; required?: boolean; autoFocus?: boolean; minLength?: number;
}) {
  const [show, setShow] = useState(false);
  return (
    <span className="pw-wrap">
      <input type={show ? "text" : "password"} autoComplete={autoComplete} required={required} autoFocus={autoFocus} minLength={minLength}
        value={value} onChange={e => onChange(e.target.value)} />
      <button type="button" className="pw-eye" tabIndex={-1} aria-label={show ? "Amagar la contrasenya" : "Mostrar la contrasenya"}
        title={show ? "Amagar la contrasenya" : "Mostrar la contrasenya"}
        onClick={e => { e.preventDefault(); setShow(x => !x); }}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </span>
  );
}
