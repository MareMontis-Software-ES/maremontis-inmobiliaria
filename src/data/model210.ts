// Model 210: declaracions per propietari, fitxers per a l'AEAT i el banc (NRC) i comprovació del retorn.
// Els formats són a src/lib/aeat210.ts. Les dades de l'empresa, a Configuració → Model 210 i banc.
import { zipSync } from "fflate";
import { supabase } from "../lib/supabase";
import { s } from "../lib/format";
import { COUNTRIES } from "../lib/constants";
import { CONTRACT_SELECT, contractFeatures } from "./admin";
import {
  build210, buildNrcRequest, emptyM210Config, file210Name, ibanOk, isLegalNif, latin1, nrcFileName, nrcRequestName,
  type Decl210, type M210Config, type NrcLine,
} from "../lib/aeat210";

type Row = Record<string, any>;

// ---------------------------------------------------------------- configuració
export async function getM210Config(): Promise<M210Config> {
  const { data, error } = await supabase.from("admi_settings").select("value").eq("key", "model210").maybeSingle();
  if (error) throw error;
  return { ...emptyM210Config(), ...((data?.value || {}) as Partial<M210Config>) };
}
export async function saveM210Config(c: M210Config) {
  const { error } = await supabase.from("admi_settings").upsert({ key: "model210", value: { ...c }, updated_at: new Date().toISOString() });
  if (error) throw error;
}
/** Què falta a la configuració per poder generar els fitxers */
export function configProblems(c: M210Config): string[] {
  const p: string[] = [];
  if (!c.rep_nif.trim() || !c.rep_name.trim()) p.push("NIF i nom de l'empresa que presenta");
  if (!/^\d{5}$/.test(c.rep_ine.trim())) p.push("codi INE del municipi de l'empresa (5 xifres)");
  if (!c.contact_name.trim()) p.push("persona de contacte");
  if (!ibanOk(c.bank_iban) || !c.bank_iban.replace(/\s/g, "").toUpperCase().startsWith("ES")) p.push("IBAN espanyol del compte de càrrec al banc");
  if (c.iban_210.trim() && !ibanOk(c.iban_210)) p.push("IBAN de la declaració (no és correcte)");
  return p;
}

// ---------------------------------------------------------------- declaracions
export interface M210Row {
  key: string; property_id: string; tax_id: string; admin_number: number; finca: string; zone: number | null; paid: boolean; paid_date: string;
  owner_last_name: string; pct: number; days: number; year_days: number; total_owners: number;
  decl: Decl210; problems: string[];
}

const countryCode = (code: string, name: string) => {
  const c = (code || "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(c)) return c;
  const n = (name || "").trim();
  if (/^[A-Za-z]{2}$/.test(n)) return n.toUpperCase();
  return COUNTRIES.find(x => x.name.toLowerCase() === n.toLowerCase())?.code || "";
};
const primary = (list: Row[] | null | undefined) => (list || []).find(a => a.is_primary) || (list || [])[0] || null;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Dies de l'any que la finca ha estat del propietari (dates «actiu des de / fins a» dels impostos, o la baixa). */
function ownedDays(year: number, from: string, to: string): { days: number; total: number } {
  const total = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
  const d = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  const start = Math.max(Date.UTC(year, 0, 1), from ? d(from) : -Infinity);
  const end = Math.min(Date.UTC(year, 11, 31), to ? d(to) : Infinity);
  return { days: Math.max(0, Math.round((end - start) / 86400000) + 1), total };
}

/**
 * Una declaració per propietari i finca, amb el càlcul confirmat amb els fitxers reals:
 *   Base imposable del propietari = Base imposable de la finca × % propietat × dies / dies de l'any
 *   Quota = Base del propietari × tipus de gravamen (19 % UE/EEE, 24 % resta)   ← el tipus s'aplica UNA sola vegada
 */
export async function listDeclarations(year: number): Promise<M210Row[]> {
  const addr = "client_addresses:admi_client_addresses(street_type, street_name, street_number, extra, postal_code, municipality, province, country, country_code, is_primary)";
  const person = "first_name, last_name, dni, nie, anagram, birth_date, birth_city, birth_country_code";
  const { data, error } = await supabase.from("admi_properties")
    .select(`id, admin_number, street_type, address, zone, municipality, postal_code, ine_code, status, baixa_date,
             aeat_street_type, aeat_name, aeat_number_type, aeat_number, aeat_block, aeat_stair, aeat_floor, aeat_door, ${CONTRACT_SELECT},
             property_taxes:admi_property_taxes(id, tax_year, cadastral_ref, taxable_base, tax_rate, paid, paid_date, active_from, active_to),
             property_owners:admi_property_owners(id, ownership_percentage, is_main,
               clients:admi_clients(${person}, client_type, ${addr}),
               client_related_persons:admi_client_related_persons(${person}, street, postal_code, municipality, province, country, clients:admi_clients(${addr})))`)
    .order("admin_number");
  if (error) throw error;

  const out: M210Row[] = [];
  for (const p of (data || []) as Row[]) {
    if (!(p.status === "active" || (p.baixa_date && Number(String(p.baixa_date).slice(0, 4)) >= year))) continue;
    if (!contractFeatures(p.contract_types).rent_210) continue;
    const t = (p.property_taxes || []).find((x: Row) => x.tax_year === year);
    if (!t) continue;
    const to = [s(t.active_to), p.status === "baixa" ? s(p.baixa_date) : ""].filter(Boolean).sort()[0] || "";
    const { days, total } = ownedDays(year, s(t.active_from), to);
    const owners = ((p.property_owners || []) as Row[]).sort((a, b) => Number(b.is_main) - Number(a.is_main));
    for (const o of owners) {
      const c = o.clients, rp = o.client_related_persons, x = c || rp || {};
      const pct = Number(o.ownership_percentage || 0);
      const base = r2(Number(t.taxable_base || 0) * pct / 100 * days / total);
      const rate = Number(t.tax_rate || 0);
      const quota = r2(base * rate / 100);
      // Adreça a l'estranger: la de la fitxa del client; per als copropietaris, la seva (o la del client si no en tenen)
      const a = primary(c ? c.client_addresses : rp?.clients?.client_addresses);
      const own = rp && (rp.street || rp.municipality);
      const res = own
        ? { address: s(rp.street), extra: "", city: s(rp.municipality), zip: s(rp.postal_code), province: s(rp.province), country: countryCode("", s(rp.country)) }
        : { address: [a?.street_type, a?.street_name, a?.street_number].filter(Boolean).join(" "), extra: s(a?.extra), city: s(a?.municipality),
            zip: s(a?.postal_code), province: s(a?.province), country: countryCode(s(a?.country_code), s(a?.country)) };
      const nif = s(x.nie || x.dni).replace(/[\s-]/g, "").toUpperCase();
      const name = [s(x.last_name).trim(), s(x.first_name).trim()].filter(Boolean).join(", ");
      const decl: Decl210 = {
        year, nif, name, legal_person: c?.client_type === "empresa" || isLegalNif(nif), anagram: s(x.anagram).trim().toUpperCase(),
        birth_date: s(x.birth_date), birth_city: s(x.birth_city), birth_country: s(x.birth_country_code).toUpperCase(),
        res_country: res.country, res_address: res.address, res_extra: res.extra, res_city: res.city, res_zip: res.zip, res_province: res.province,
        prop_street_type: s(p.aeat_street_type || p.street_type), prop_street_name: s(p.aeat_name || p.address), prop_number_type: s(p.aeat_number_type || "NUM"),
        prop_number: s(p.aeat_number), prop_block: s(p.aeat_block), prop_stair: s(p.aeat_stair), prop_floor: s(p.aeat_floor), prop_door: s(p.aeat_door),
        prop_locality: s(p.municipality), prop_zip: s(p.postal_code), prop_ine: s(p.ine_code).replace(/\D/g, ""), cadastral_ref: s(t.cadastral_ref).replace(/\s/g, "").toUpperCase(),
        base, rate, quota,
      };
      const problems: string[] = [];
      if (!nif) problems.push("falta NIF/NIE");
      if (!/^[A-ZÑÇ]{1,4}$/.test(decl.anagram)) problems.push("falta l'anagrama");
      if (!decl.res_country) problems.push("falta el país de residència");
      if (!decl.res_address) problems.push("falta l'adreça a l'estranger");
      if (!decl.birth_date) problems.push("falta la data de naixement");
      if (decl.cadastral_ref.length !== 20) problems.push("ref. cadastral incorrecta");
      if (!/^\d{5}$/.test(decl.prop_ine)) problems.push("falta el codi INE de la finca");
      if (!decl.prop_street_name) problems.push("falta l'adreça AEAT de la finca");
      if (!rate) problems.push("falta el tipus de gravamen");
      if (quota <= 0) problems.push("quota zero");
      out.push({
        key: `${t.id}:${o.id}`, property_id: p.id, tax_id: t.id, admin_number: p.admin_number, finca: [p.street_type, p.address].filter(Boolean).join(" "),
        zone: p.zone, paid: !!t.paid, paid_date: s(t.paid_date), owner_last_name: s(x.last_name), pct, days, year_days: total, total_owners: owners.length,
        decl, problems,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- generar fitxers
/** ZIP amb una declaració per fitxer (01…, 02…) i la sol·licitud de NRC per al banc. */
export function buildBatchZip(rows: M210Row[], c: M210Config, year: number, dateISO: string): { name: string; data: Uint8Array; total: number } {
  const files: Record<string, Uint8Array> = {};
  rows.forEach((r, i) => { files[file210Name(i + 1, r.decl, dateISO)] = latin1(build210(r.decl, c)); });
  files[nrcRequestName(dateISO)] = latin1(buildNrcRequest(rows.map(r => r.decl), c, year, dateISO));
  const total = r2(rows.reduce((a, r) => a + r.decl.quota, 0));
  return { name: `Model210_${dateISO.slice(8, 10)}${dateISO.slice(5, 7)}${dateISO.slice(0, 4)}.zip`, data: zipSync(files), total };
}

export function downloadBytes(name: string, data: Uint8Array, type = "application/octet-stream") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- retorn del banc
export interface NrcMatch { n: NrcLine; rows: M210Row[]; problem: string }

/** Relaciona cada línia del fitxer del banc amb la declaració (NIF + import) de l'exercici. */
export function matchNrc(lines: NrcLine[], rows: M210Row[], year: number): { matches: NrcMatch[]; missing: M210Row[] } {
  const used = new Set<string>();
  const matches = lines.map(n => {
    if (n.problem) return { n, rows: [], problem: n.problem };
    if (n.model !== "210") return { n, rows: [], problem: `És del model ${n.model}` };
    if (n.year2 !== String(year).slice(-2)) return { n, rows: [], problem: `És de l'exercici 20${n.year2}` };
    const cand = rows.filter(r => !used.has(r.key) && r.decl.nif === n.nif && Math.round(r.decl.quota * 100) === Math.round(n.amount * 100));
    if (!cand.length) {
      const sameNif = rows.some(r => r.decl.nif === n.nif);
      return { n, rows: [], problem: sameNif ? "L'import no coincideix amb cap declaració d'aquest NIF" : "No hi ha cap declaració amb aquest NIF" };
    }
    used.add(cand[0].key);
    const warn = cand[0].decl.anagram && n.anagram && cand[0].decl.anagram !== n.anagram ? `Anagrama diferent (${n.anagram} / ${cand[0].decl.anagram})` : "";
    return { n, rows: [cand[0]], problem: warn };
  });
  const missing = rows.filter(r => !used.has(r.key) && !r.paid && r.decl.quota > 0 && r.problems.length === 0);
  return { matches, missing };
}

/** Fitxer validat (només les línies correctes) per pujar a l'AEAT amb les declaracions. */
export function validatedNrcFile(matches: NrcMatch[], dateISO: string): { name: string; data: Uint8Array } {
  const text = matches.filter(m => m.rows.length).map(m => m.n.line).join("\r\n") + "\r\n";
  return { name: nrcFileName(dateISO), data: latin1(text) };
}

/** Marca com a pagades les finques amb NRC de tots els propietaris (data = la del NRC). */
export async function markPaidFromNrc(matches: NrcMatch[], rows: M210Row[]): Promise<number> {
  const paidKeys = new Map<string, string>();
  for (const m of matches) for (const r of m.rows) paidKeys.set(r.key, m.n.date);
  const byTax = new Map<string, M210Row[]>();
  for (const r of rows) if (r.decl.quota > 0) byTax.set(r.tax_id, [...(byTax.get(r.tax_id) || []), r]);
  let n = 0;
  for (const [taxId, list] of byTax) {
    if (!list.every(r => paidKeys.has(r.key)) || list.every(r => r.paid)) continue;
    const date = list.map(r => paidKeys.get(r.key)!).sort().reverse()[0];
    const { error } = await supabase.from("admi_property_taxes").update({ paid: true, paid_date: date }).eq("id", taxId);
    if (error) throw error;
    n++;
  }
  return n;
}

