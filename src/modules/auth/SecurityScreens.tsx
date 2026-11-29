// Pantalles de seguretat: codi de verificació en entrar, alta de la verificació en dos passos,
// diàleg «La meva seguretat» del menú d'usuari i pestanya Configuració → Seguretat.
import { useEffect, useState } from "react";
import { House, KeyRound, LogOut, Save, ShieldCheck, Smartphone } from "lucide-react";
import { Empty, Notice, Panel, TextInput, CheckInput } from "../../components/ui";
import { errorText } from "../../lib/supabase";
import {
  ACCESS_LABEL, finishEnroll, listAccessLog, removeMfa, saveSecurity, securityStatus, startEnroll, verifyMfaCode,
  type AccessRow, type Enrollment, type SecurityStatus,
} from "../../data/security";

const dateTime = (iso: string) => new Date(iso).toLocaleString("ca-ES", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const codeOk = (c: string) => /^\d{6}$/.test(c.replace(/\s/g, ""));

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="field"><span>Codi de 6 xifres de l'app del mòbil</span>
      <input className="mfa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus required
        value={value} onChange={e => onChange(e.target.value.replace(/[^\d ]/g, ""))} />
    </label>
  );
}

/** En entrar: l'usuari té verificació activada i ha de posar el codi */
export function MfaChallengeScreen({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { await verifyMfaCode(code); } catch (err) { setError(errorText(err)); setCode(""); }
    setBusy(false);
  }
  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand-symbol"><Smartphone size={38} /></div>
        <h1>Verificació</h1>
        <p>{email}</p>
        <span className="hint">Obre l'app de verificació del mòbil (Google Authenticator, Microsoft Authenticator…) i escriu el codi de «MareMontis INMO».</span>
        <CodeInput value={code} onChange={setCode} />
        {error && <div className="data-error">{error}</div>}
        <button className="save-btn auth-submit" disabled={busy || !codeOk(code)}>{busy ? "Comprovant…" : "Entrar"}</button>
        <button type="button" className="cancel-btn auth-submit" onClick={onLogout}><LogOut size={15} /> Sortir</button>
        <small>Si has perdut el mòbil, demana a un administrador que et tregui la verificació.</small>
      </form>
    </div>
  );
}

/** Passos per activar la verificació: escanejar el QR i confirmar amb un codi */
function EnrollSteps({ onDone }: { onDone: () => void }) {
  const [en, setEn] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { startEnroll().then(setEn).catch(e => setError(errorText(e))); }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!en) return;
    setBusy(true); setError("");
    try { await finishEnroll(en.factorId, code); onDone(); } catch (err) { setError(errorText(err)); setCode(""); }
    setBusy(false);
  }
  return (
    <form className="mfa-steps" onSubmit={submit}>
      <ol>
        <li>Instal·la al mòbil una app de verificació: <strong>Google Authenticator</strong> o <strong>Microsoft Authenticator</strong> (gratuïtes).</li>
        <li>A l'app, tria «Afegir compte» → «Escanejar codi QR» i enfoca aquest codi:</li>
      </ol>
      {en ? <div className="mfa-qr"><img src={en.qr} alt="Codi QR per a l'app de verificació" width={190} height={190} />
        <small>Si no pots escanejar-lo, escriu aquesta clau a l'app: <code>{en.secret}</code></small></div>
        : !error && <span className="hint">Preparant el codi…</span>}
      <ol start={3}><li>Escriu el codi de 6 xifres que surt a l'app:</li></ol>
      <CodeInput value={code} onChange={setCode} />
      {error && <div className="data-error">{error}</div>}
      <button className="save-btn auth-submit" disabled={busy || !en || !codeOk(code)}><ShieldCheck size={16} /> {busy ? "Comprovant…" : "Activar la verificació"}</button>
    </form>
  );
}

/** En entrar: l'empresa obliga a tenir verificació i l'usuari encara no en té */
export function MfaRequiredScreen({ email, onLogout }: { email: string; onLogout: () => void }) {
  return (
    <div className="auth-screen">
      <div className="auth-card wide">
        <div className="brand-symbol"><House size={38} /></div>
        <h1>Verificació en dos passos</h1>
        <p>{email}</p>
        <Notice kind="info">Per protegir les dades dels clients, cal que activis la verificació amb el mòbil abans d'entrar. Només ho has de fer una vegada.</Notice>
        <EnrollSteps onDone={() => { /* la sessió canvia i l'app continua sola */ }} />
        <button type="button" className="cancel-btn auth-submit" onClick={onLogout}><LogOut size={15} /> Sortir</button>
      </div>
    </div>
  );
}

/** Estat i botons de la verificació de l'usuari que ha entrat */
function MyMfa({ onChanged }: { onChanged?: () => void }) {
  const [st, setSt] = useState<SecurityStatus | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState(""); const [ok, setOk] = useState("");
  const load = () => securityStatus().then(setSt).catch(e => setError(errorText(e)));
  useEffect(() => { void load(); }, []);
  async function remove() {
    if (!window.confirm("Treure la verificació en dos passos? Només caldrà la contrasenya per entrar.")) return;
    setError(""); setOk("");
    try { await removeMfa(); setOk("Verificació treta."); await load(); onChanged?.(); } catch (e) { setError(errorText(e)); }
  }
  if (!st) return error ? <Notice kind="error">{error}</Notice> : <span className="hint">Carregant…</span>;
  return (
    <div className="mfa-mine">
      {error && <Notice kind="error">{error}</Notice>}{ok && <Notice kind="ok">{ok}</Notice>}
      {st.has_factor ? <>
        <Notice kind="ok">La verificació en dos passos està <strong>activada</strong>: per entrar caldrà la contrasenya i el codi del mòbil.</Notice>
        {!st.mfa_required && <button className="cancel-btn" onClick={remove}>Treure la verificació</button>}
      </> : enrolling ? <EnrollSteps onDone={() => { setEnrolling(false); setOk("Verificació activada. La pròxima vegada que entris et demanarà el codi."); void load(); onChanged?.(); }} />
        : <>
          <Notice kind="warn">La verificació en dos passos <strong>no està activada</strong>. Si algú aconseguís la teva contrasenya, podria entrar.</Notice>
          <button className="save-btn" onClick={() => setEnrolling(true)}><Smartphone size={16} /> Activar amb el mòbil</button>
        </>}
    </div>
  );
}

/** Diàleg del menú d'usuari «La meva seguretat» (per a tots els usuaris) */
export function MySecurityDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-card mfa-dialog" role="dialog" aria-label="La meva seguretat">
        <div className="modal-title"><ShieldCheck size={18} /> La meva seguretat</div>
        <MyMfa />
        <div className="tab-actions inline"><button className="cancel-btn" onClick={onClose}>Tancar</button></div>
      </div>
    </div>
  );
}

/** Configuració → Seguretat */
export function SecurityTab({ isAdmin }: { isAdmin: boolean }) {
  const [st, setSt] = useState<SecurityStatus | null>(null);
  const [required, setRequired] = useState(false);
  const [idle, setIdle] = useState("30");
  const [log, setLog] = useState<AccessRow[] | null>(null);
  const [error, setError] = useState(""); const [ok, setOk] = useState("");
  const load = () => securityStatus().then(s => { setSt(s); setRequired(s.mfa_required); setIdle(String(s.idle_minutes)); }).catch(e => setError(errorText(e)));
  useEffect(() => { void load(); if (isAdmin) listAccessLog().then(setLog).catch(e => setError(errorText(e))); }, [isAdmin]);

  async function save() {
    setError(""); setOk("");
    try { await saveSecurity(required, Number(idle)); setOk("Opcions de seguretat desades. S'aplicaran a cada usuari la pròxima vegada que entri."); await load(); }
    catch (e) { setError(errorText(e)); }
  }

  // Una IP que un usuari no havia fet servir mai abans es marca, per detectar accessos estranys
  const seen = new Map<string, Set<string>>();
  const fresh = new Set<number>();
  if (log) for (const r of [...log].reverse()) {
    if (r.event !== "login" || !r.ip) continue;
    const k = r.email || "";
    if (!seen.has(k)) seen.set(k, new Set());
    const s = seen.get(k)!;
    if (s.size && !s.has(r.ip)) fresh.add(r.id);
    s.add(r.ip);
  }

  return <>
    <Panel title="El meu usuari: verificació en dos passos" icon={Smartphone}>
      <p className="hint">A més de la contrasenya, en entrar es demana un codi que canvia cada 30 segons i només surt al teu mòbil. És la protecció més eficaç contra contrasenyes robades.</p>
      <MyMfa onChanged={load} />
    </Panel>
    {isAdmin && <Panel title="Opcions de seguretat de l'empresa" icon={ShieldCheck}>
      {error && <Notice kind="error">{error}</Notice>}{ok && <Notice kind="ok">{ok}</Notice>}
      <CheckInput label="Verificació en dos passos obligatòria per a tots els usuaris" checked={required} onChange={setRequired} />
      <p className="hint">Qui no la tingui, en entrar haurà d'activar-la abans de poder treballar. Per marcar-la, primer l'has de tenir activada tu i haver entrat amb el codi.</p>
      <TextInput label="Tancar la sessió després de (minuts sense fer res)" type="number" value={idle} onChange={setIdle} />
      <div className="tab-actions inline"><button className="save-btn" onClick={save} disabled={!st}><Save size={16} /> Desar</button></div>
    </Panel>}
    {isAdmin && <Panel title="Registre d'accessos" icon={KeyRound}>
      <p className="hint">Entrades i sortides dels últims 300 moviments. Les marcades en groc són entrades des d'una adreça (IP) que aquell usuari no havia fet servir mai: si no les reconeixes, canvia-li la contrasenya.</p>
      {!log ? <span className="hint">Carregant…</span> : !log.length ? <Empty>Encara no hi ha cap accés registrat.</Empty> :
        <div className="table-scroll"><table className="mini-table">
          <thead><tr><th>Data i hora</th><th>Usuari</th><th>Què</th><th>IP</th><th>Navegador</th></tr></thead>
          <tbody>{log.map(r => (
            <tr key={r.id} className={fresh.has(r.id) || r.event === "mfa_failed" ? "row-warn" : ""}>
              <td>{dateTime(r.created_at)}</td><td>{r.email}</td><td>{ACCESS_LABEL[r.event] || r.event}{r.detail ? ` · ${r.detail}` : ""}{fresh.has(r.id) ? " · IP nova" : ""}</td>
              <td>{r.ip}</td><td title={r.user_agent || ""}>{(r.user_agent || "").slice(0, 60)}</td>
            </tr>))}</tbody>
        </table></div>}
    </Panel>}
  </>;
}
