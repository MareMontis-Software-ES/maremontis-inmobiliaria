// Configuració → Model 210 i banc: dades de l'empresa que presenta les declaracions i paga amb NRC.
// Cada empresa que faci servir el programa hi posa les seves (no hi ha res fix al codi).
import { useEffect, useState } from "react";
import { Landmark, Save } from "lucide-react";
import { Empty, Notice, Panel, SelectInput, TextInput } from "../../components/ui";
import { errorText } from "../../lib/supabase";
import { ibanOk, type M210Config } from "../../lib/aeat210";
import { configProblems, getM210Config, saveM210Config } from "../../data/model210";

type K = keyof M210Config;
const SECTIONS: { title: string; hint?: string; fields: [K, string, string?][] }[] = [
  { title: "Empresa que presenta (representant)", fields: [
    ["rep_nif", "NIF de l'empresa"], ["rep_name", "Raó social"], ["rep_street_type", "Tipus de via (p. ex. PASEO, CALLE)"], ["rep_street_name", "Nom de la via"],
    ["rep_number_type", "Tipus de numeració (NUM)"], ["rep_number", "Número"], ["rep_locality", "Localitat"], ["rep_postal_code", "Codi postal"],
    ["rep_municipality", "Municipi (si és diferent de la localitat)"], ["rep_ine", "Codi INE del municipi (5 xifres)"], ["rep_province_code", "Codi de província (2 xifres)"],
    ["rep_phone", "Telèfon"], ["rep_mobile", "Mòbil"], ["rep_fax", "Fax / 2n telèfon"]] },
  { title: "Persona de contacte (surt a cada declaració)", fields: [
    ["contact_name", "Nom i cognoms"], ["contact_phone1", "Telèfon 1"], ["contact_phone2", "Telèfon 2"], ["contact_email", "Correu electrònic"]] },
  { title: "Banc i pagament", hint: "Les dades de la capçalera del fitxer del banc s'han posat igual que al fitxer d'exemple del programa antic. Canvia-les només si el banc t'ho demana.", fields: [
    ["bank_iban", "IBAN del compte de càrrec (fitxer SOL_NRC)"], ["iban_210", "IBAN que va a la declaració"], ["bank_suffix", "Sufix del presentador al banc (3 xifres)"],
    ["bank_ref", "Codi de la capçalera del banc (12 xifres)"]] },
];

export function Model210ConfigTab({ isAdmin }: { isAdmin: boolean }) {
  const [c, setC] = useState<M210Config | null>(null);
  const [error, setError] = useState(""); const [ok, setOk] = useState("");
  useEffect(() => { getM210Config().then(setC).catch(e => setError(errorText(e))); }, []);
  if (!c) return <Panel title="Model 210 i banc" icon={Landmark}>{error ? <Notice kind="error">{error}</Notice> : <Empty>Carregant…</Empty>}</Panel>;
  const set = (k: K, v: string) => setC({ ...c, [k]: v });
  const problems = configProblems(c);
  async function save() {
    try { await saveM210Config(c!); setError(""); setOk("Dades del Model 210 desades."); } catch (e) { setError(errorText(e)); setOk(""); }
  }
  return (
    <Panel title="Model 210 i banc (fitxers per a l'AEAT i NRC)" icon={Landmark}>
      {error && <Notice kind="error">{error}</Notice>}{ok && <Notice kind="ok">{ok}</Notice>}
      {problems.length > 0 && <Notice kind="warn">Falta: {problems.join(", ")}.</Notice>}
      {SECTIONS.map(sec => (
        <div key={sec.title}>
          <h3 className="sub-title">{sec.title}</h3>
          {sec.hint && <p className="hint">{sec.hint}</p>}
          <div className="form-grid">
            {sec.fields.map(([k, l]) => (
              <TextInput key={k} label={l} value={String(c[k] || "")} readOnly={!isAdmin} onChange={v => set(k, v)}
                error={(k === "bank_iban" || k === "iban_210") && c[k].trim() && !ibanOk(c[k]) ? "IBAN incorrecte" : null} />))}
            {sec.title.startsWith("Empresa") && (isAdmin
              ? <SelectInput label="Tipus de representació" value={c.rep_kind} onChange={v => set("rep_kind", v)} options={[["V", "Voluntària"], ["L", "Legal"]]} />
              : <TextInput label="Tipus de representació" value={c.rep_kind === "L" ? "Legal" : "Voluntària"} readOnly />)}
          </div>
        </div>
      ))}
      {isAdmin ? <div className="tab-actions inline"><button className="save-btn" onClick={save}><Save size={16} /> Guardar</button></div>
        : <p className="hint">Només els administradors poden canviar aquestes dades.</p>}
    </Panel>
  );
}
