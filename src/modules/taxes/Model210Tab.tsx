// Llistat M-210 Renda: una declaració per propietari i finca, generar els fitxers per a l'AEAT
// i la sol·licitud de NRC per al banc, i comprovar el fitxer que torna el banc.
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Download, FileCheck2, FileDown, Upload } from "lucide-react";
import { Empty, Notice } from "../../components/ui";
import { ExportButtons } from "../../components/ExportButtons";
import { errorText } from "../../lib/supabase";
import { fmtDate, todayISO } from "../../lib/format";
import { parseNrcFile } from "../../lib/aeat210";
import {
  buildBatchZip, configProblems, downloadBytes, getM210Config, listDeclarations, markPaidFromNrc, matchNrc, validatedNrcFile,
  type M210Row, type NrcMatch,
} from "../../data/model210";
import type { M210Config } from "../../lib/aeat210";

const eur = (n: number) => n.toLocaleString("ca-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function Model210Tab({ year, canWrite, filter, subtitle, onChanged }: {
  year: number; canWrite: boolean; filter: (r: { zone: number | null; paid: boolean; last_name: string }) => boolean; subtitle: string; onChanged: () => void;
}) {
  const [rows, setRows] = useState<M210Row[] | null>(null);
  const [cfg, setCfg] = useState<M210Config | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [date, setDate] = useState(todayISO());
  const [nrc, setNrc] = useState<{ matches: NrcMatch[]; missing: M210Row[] } | null>(null);
  const [error, setError] = useState(""); const [ok, setOk] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const load = () => listDeclarations(year).then(r => { setRows(r); setSel(new Set(r.filter(x => !x.paid && !x.problems.length).map(x => x.key))); })
    .catch(e => setError(errorText(e)));
  useEffect(() => { setRows(null); setNrc(null); void load(); getM210Config().then(setCfg).catch(() => setCfg(null)); }, [year]);

  const list = useMemo(() => (rows || []).filter(r => filter({ zone: r.zone, paid: r.paid, last_name: r.owner_last_name })), [rows, filter]);
  const chosen = list.filter(r => sel.has(r.key) && !r.problems.length);
  const chosenTotal = chosen.reduce((a, r) => a + r.decl.quota, 0);
  const cfgProblems = cfg ? configProblems(cfg) : ["no s'ha pogut llegir"];
  const toggle = (k: string) => setSel(s0 => { const s = new Set(s0); s.has(k) ? s.delete(k) : s.add(k); return s; });
  const allOn = list.length > 0 && list.filter(r => !r.problems.length).every(r => sel.has(r.key));
  const toggleAll = () => setSel(s0 => { const s = new Set(s0); list.filter(r => !r.problems.length).forEach(r => allOn ? s.delete(r.key) : s.add(r.key)); return s; });

  function generate() {
    if (!cfg || !chosen.length) return;
    setError(""); setOk("");
    try {
      const z = buildBatchZip(chosen, cfg, year, date);
      downloadBytes(z.name, z.data, "application/zip");
      setOk(`S'ha descarregat ${z.name}: ${chosen.length} declaracions (${eur(z.total)} €) i la sol·licitud de NRC per al banc. Descomprimeix-lo a la carpeta d'enviament (C:\\aeat\\lotes\\enviar).`);
    } catch (e) { setError(errorText(e)); }
  }

  async function onNrcFile(f: File | undefined) {
    if (!f || !rows) return;
    setError(""); setOk("");
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      const text = Array.from(buf, b => String.fromCharCode(b)).join("");
      const lines = parseNrcFile(text);
      if (!lines.length) throw new Error("El fitxer és buit.");
      setNrc(matchNrc(lines, rows, year));
    } catch (e) { setError("No s'ha pogut llegir el fitxer del banc: " + errorText(e)); }
    finally { if (file.current) file.current.value = ""; }
  }

  async function markPaid() {
    if (!nrc || !rows) return;
    try { const n = await markPaidFromNrc(nrc.matches, rows); setOk(`${n} finques marcades com a pagades amb la data del NRC.`); await load(); onChanged(); }
    catch (e) { setError(errorText(e)); }
  }
  function saveValidated() {
    if (!nrc) return;
    const v = validatedNrcFile(nrc.matches, date);
    downloadBytes(v.name, v.data, "text/plain");
  }

  const nrcOk = nrc ? nrc.matches.filter(m => m.rows.length).length : 0;

  return (
    <section className="data-panel">
      {error && <Notice kind="error">{error}</Notice>}{ok && <Notice kind="ok">{ok}</Notice>}
      <p className="hint pad">Una declaració per propietari i finca. <strong>Base</strong> = base imposable de la finca × % de propietat (× dies, si no ha estat tot l'any).
        <strong> Quota</strong> = base × tipus de gravamen (una sola vegada, com als fitxers reals que es presenten).</p>

      <div className="filter-bar">
        <ExportButtons disabled={!list.length} table={() => ({ fileName: `model210-${year}`, title: `Llistat Model 210 · ${year}`, subtitle,
          head: ["Núm. adm.", "Finca", "Titular", "NIF/NIE", "Anagrama", "% propietat", "Dies", "Ref. cadastral", "Base imposable", "Tipus %", "Quota a pagar", "Pagat", "Falta"],
          rows: list.map(r => [r.admin_number, r.finca, r.decl.name, r.decl.nif, r.decl.anagram, r.pct, r.days < r.year_days ? r.days : "", r.decl.cadastral_ref,
            eur(r.decl.base), r.decl.rate, eur(r.decl.quota), r.paid ? fmtDate(r.paid_date) : "N", r.problems.join(", ")]) })} />
      </div>

      {!rows ? <Empty>Carregant…</Empty> : (
        <table className="mini-table">
          <thead><tr>
            <th><input type="checkbox" checked={allOn} onChange={toggleAll} title="Marcar-les totes" /></th>
            <th>Adm.</th><th>Finca</th><th>Titular</th><th>NIF/NIE</th><th>Anag.</th><th className="num">%</th><th className="num">Base</th><th className="num">Tipus</th><th className="num">Quota</th><th>Pagat</th><th>Falta</th>
          </tr></thead>
          <tbody>
            {list.map(r => (
              <tr key={r.key} className={"no-hover" + (r.problems.length ? " row-off" : "")}>
                <td><input type="checkbox" disabled={!!r.problems.length} checked={sel.has(r.key) && !r.problems.length} onChange={() => toggle(r.key)} /></td>
                <td>{r.admin_number}</td><td className="wrap">{r.finca}</td><td>{r.decl.name}</td><td>{r.decl.nif}</td><td>{r.decl.anagram}</td>
                <td className="num">{r.pct}{r.days < r.year_days && <small className="block muted">{r.days} dies</small>}</td>
                <td className="num">{eur(r.decl.base)}</td><td className="num">{r.decl.rate}</td><td className="num"><strong>{eur(r.decl.quota)}</strong></td>
                <td>{r.paid ? fmtDate(r.paid_date) || "Sí" : "No"}</td>
                <td className="wrap">{r.problems.length ? <span className="txt-warn">{r.problems.join(", ")}</span> : ""}</td>
              </tr>))}
            {!list.length && <tr className="no-hover"><td colSpan={12} className="table-empty">No hi ha impostos de {year} amb aquest filtre.</td></tr>}
          </tbody>
        </table>
      )}

      <div className="m210-steps">
        <div className="m210-step">
          <h3><FileDown size={17} /> 1. Generar els fitxers</h3>
          <p className="hint">Es descarrega un ZIP amb un fitxer per declaració (<code>01NIE_quota_data.txt</code>) per pujar a l'AEAT i el fitxer <code>SOL_NRC_data.txt</code> per enviar al banc.</p>
          {cfgProblems.length > 0 && <Notice kind="warn">Abans cal completar a Configuració → Model 210 i banc: {cfgProblems.join(", ")}.</Notice>}
          <div className="tab-actions inline">
            <label className="year-select">Data <input type="date" className="filter-input small" value={date} onChange={e => setDate(e.target.value || todayISO())} /></label>
            <button className="save-btn" disabled={!canWrite || !chosen.length || cfgProblems.length > 0} onClick={generate}>
              <Download size={16} /> Generar {chosen.length} declaracions ({eur(chosenTotal)} €)</button>
          </div>
        </div>

        <div className="m210-step">
          <h3><FileCheck2 size={17} /> 2. Comprovar el que torna el banc</h3>
          <p className="hint">Puja el fitxer amb els NRC que t'ha tornat el banc. Es comprova cada pagament amb la seva declaració (NIF i import).</p>
          {canWrite ? <label className="save-btn file-btn"><Upload size={16} /> Triar el fitxer del banc…<input ref={file} type="file" accept=".txt,text/plain" hidden onChange={e => onNrcFile(e.target.files?.[0])} /></label>
            : <Notice>Només els usuaris d'oficina o administradors poden fer-ho.</Notice>}
        </div>
      </div>

      {nrc && (
        <div className="pad">
          <Notice kind={nrc.matches.every(m => m.rows.length && !m.problem) ? "ok" : "warn"}>
            {nrcOk} de {nrc.matches.length} pagaments del banc coincideixen amb una declaració de {year}.
            {nrc.missing.length > 0 && ` ${nrc.missing.length} declaracions pendents no tenen NRC en aquest fitxer.`}
          </Notice>
          <table className="mini-table">
            <thead><tr><th>NIF</th><th>Anag.</th><th className="num">Import</th><th>Data</th><th>NRC</th><th>Declaració</th><th>Comprovació</th></tr></thead>
            <tbody>
              {nrc.matches.map((m, i) => (
                <tr key={i} className="no-hover">
                  <td>{m.n.nif}</td><td>{m.n.anagram}</td><td className="num">{eur(m.n.amount)}</td><td>{fmtDate(m.n.date)}</td><td><code>{m.n.nrc}</code></td>
                  <td className="wrap">{m.rows[0] ? `${m.rows[0].admin_number} · ${m.rows[0].finca} · ${m.rows[0].decl.name}` : ""}</td>
                  <td className="wrap">{m.rows.length && !m.problem ? <span className="txt-ok"><CheckCircle2 size={14} /> Correcte</span> : <span className="txt-warn">{m.problem}</span>}</td>
                </tr>))}
            </tbody>
          </table>
          {nrc.missing.length > 0 && <p className="hint">Sense NRC: {nrc.missing.map(r => `${r.decl.name} (${r.admin_number}, ${eur(r.decl.quota)} €)`).join(" · ")}</p>}
          <div className="tab-actions inline">
            <button className="save-btn" disabled={!nrcOk} onClick={saveValidated}><Download size={16} /> Desar el fitxer NRC per a l'AEAT</button>
            <button className="save-btn" disabled={!nrcOk || !canWrite} onClick={markPaid}><CheckCircle2 size={16} /> Marcar com a pagades</button>
          </div>
          <p className="hint">El fitxer desat només porta els pagaments correctes. A la web de l'AEAT (presentació per lots, model 210) puja les declaracions a «Seleccione las declaraciones» i aquest fitxer a «Seleccione fichero con NRCs».</p>
        </div>
      )}
    </section>
  );
}
