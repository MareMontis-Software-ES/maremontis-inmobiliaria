import { useState } from "react";
import { ArrowLeft, House, KeyRound, LogOut, MailCheck } from "lucide-react";
import { errorText, passwordResetRedirect, supabase, supabaseMissingConfig } from "../../lib/supabase";
import { logAccess } from "../../data/security";
import { MIN_PASSWORD } from "../../data/admin";
import { PasswordInput } from "../../components/PasswordInput";

/** S'ha tancat la sessió per inactivitat? (es mostra un avís un sol cop) */
function idleNotice(): boolean {
  try { const v = sessionStorage.getItem("admi_idle_logout") === "1"; sessionStorage.removeItem("admi_idle_logout"); return v; } catch { return false; }
}

/** S'ha obert un enllaç de recuperació caducat o ja fet servir? */
function expiredNotice(): boolean {
  try { const v = sessionStorage.getItem("admi_link_expired") === "1"; sessionStorage.removeItem("admi_link_expired"); return v; } catch { return false; }
}

export function LoginScreen() {
  const [mode, setMode] = useState<"login" | "forgot" | "sent">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idle] = useState(idleNotice);
  const [expired] = useState(expiredNotice);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) setError(error.message === "Invalid login credentials" ? "Usuari o contrasenya incorrectes." : error.message);
    else await logAccess("login");
    setBusy(false);
  }

  async function sendReset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: passwordResetRedirect() });
    // Per seguretat no es diu si el correu existeix o no: sempre el mateix missatge
    if (error && /rate|too many|seconds/i.test(error.message)) setError("S'han demanat massa correus seguits. Espera uns minuts i torna-ho a provar.");
    else if (error && !/not found|invalid/i.test(error.message)) setError(error.message);
    else setMode("sent");
    setBusy(false);
  }

  const back = () => { setMode("login"); setError(""); };

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={mode === "login" ? submit : mode === "forgot" ? sendReset : e => { e.preventDefault(); back(); }}>
        <div className="brand-symbol"><House size={38} /></div>
        <h1>MareMontis</h1>
        <p>Administració immobiliària</p>
        {supabaseMissingConfig && <div className="data-error">Falta configurar el fitxer <code>.env</code> amb VITE_SUPABASE_URL i VITE_SUPABASE_PUBLISHABLE_KEY.</div>}

        {mode === "login" && <>
          <label className="field"><span>Correu electrònic</span><input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
          <label className="field"><span>Contrasenya</span><PasswordInput required value={password} onChange={setPassword} /></label>
          {expired && !error && <div className="data-error">L'enllaç per canviar la contrasenya ha caducat o ja s'ha fet servir. Demana'n un de nou amb «He oblidat la contrasenya».</div>}
          {idle && !error && <div className="notice notice-info">La sessió s'ha tancat perquè feia estona que no s'utilitzava el programa.</div>}
          {error && <div className="data-error">{error}</div>}
          <button className="save-btn auth-submit" disabled={busy}>{busy ? "Accedint…" : "Iniciar sessió"}</button>
          <button type="button" className="auth-link" onClick={() => { setMode("forgot"); setError(""); }}>He oblidat la contrasenya</button>
          <small>Accés restringit a usuaris autoritzats.</small>
        </>}

        {mode === "forgot" && <>
          <span className="hint auth-hint">Escriu el teu correu i t'enviarem un enllaç per posar una contrasenya nova.</span>
          <label className="field"><span>Correu electrònic</span><input type="email" autoComplete="username" required autoFocus value={email} onChange={e => setEmail(e.target.value)} /></label>
          {error && <div className="data-error">{error}</div>}
          <button className="save-btn auth-submit" disabled={busy}><KeyRound size={16} /> {busy ? "Enviant…" : "Enviar l'enllaç"}</button>
          <button type="button" className="auth-link" onClick={back}><ArrowLeft size={14} /> Tornar a l'inici de sessió</button>
        </>}

        {mode === "sent" && <>
          <div className="notice notice-info auth-sent"><MailCheck size={18} />
            <span>Si <strong>{email.trim()}</strong> és un usuari del programa, rebrà en uns minuts un correu amb un enllaç per canviar la contrasenya. Mira també la carpeta de correu brossa.</span>
          </div>
          <button className="save-btn auth-submit"><ArrowLeft size={16} /> Tornar a l'inici de sessió</button>
        </>}
      </form>
    </div>
  );
}

/** S'ha obert l'enllaç del correu de recuperació: posar la contrasenya nova */
export function NewPasswordScreen({ email, onDone, onLogout }: { email: string; onDone: () => void; onLogout: () => void }) {
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) { setError(`La contrasenya ha de tenir com a mínim ${MIN_PASSWORD} caràcters.`); return; }
    if (password !== repeat) { setError("Les dues contrasenyes no són iguals."); return; }
    setBusy(true); setError("");
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setError(/different from the old|same/i.test(error.message) ? "La contrasenya nova ha de ser diferent de l'anterior."
        : /weak|pwned|leaked/i.test(error.message) ? "Aquesta contrasenya és massa fàcil o ha aparegut en filtracions. Tria'n una altra."
        : errorText(error));
      return;
    }
    await logAccess("login", "Contrasenya canviada amb l'enllaç de recuperació");
    onDone();
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand-symbol"><KeyRound size={38} /></div>
        <h1>Contrasenya nova</h1>
        <p>{email}</p>
        <label className="field"><span>Contrasenya nova (mínim {MIN_PASSWORD} caràcters)</span><PasswordInput autoComplete="new-password" required autoFocus value={password} onChange={setPassword} /></label>
        <label className="field"><span>Repeteix la contrasenya nova</span><PasswordInput autoComplete="new-password" required value={repeat} onChange={setRepeat} /></label>
        {error && <div className="data-error">{error}</div>}
        <button className="save-btn auth-submit" disabled={busy}>{busy ? "Desant…" : "Desar i entrar"}</button>
        <button type="button" className="cancel-btn auth-submit" onClick={onLogout}><LogOut size={15} /> Cancel·lar</button>
      </form>
    </div>
  );
}
