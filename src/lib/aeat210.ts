// Formats dels fitxers del Model 210 (AEAT) i del pagament amb NRC al banc.
// Sense accés a dades: només construeix i llegeix els textos, per poder-ho provar sol.
//
// Fets a partir dels fitxers reals del programa antic (17/11/2026) i del disseny de registre
// de l'AEAT del Model 210 (pàgines <T21001> de 2700 caràcters i <T21002> de 1400):
//   · 01NIF_0036421_17112026.txt  → una declaració per propietari i finca (4100 caràcters, sense salt de línia)
//   · SOL_NRC_17112026.txt         → sol·licitud de NRC que s'envia al banc (registres 02 / 05 / 08)
//   · NRC_17112026.txt             → el que torna el banc; es presenta a l'AEAT amb les declaracions

/** Dades fixes de l'empresa que presenta (Configuració → Model 210 i banc). */
export interface M210Config {
  rep_nif: string; rep_name: string; rep_kind: string;            // representant: NIF, raó social, V (voluntari) / L (legal)
  rep_street_type: string; rep_street_name: string; rep_number_type: string; rep_number: string;
  rep_locality: string; rep_postal_code: string; rep_municipality: string; rep_ine: string; rep_province_code: string;
  rep_phone: string; rep_mobile: string; rep_fax: string;
  contact_name: string; contact_phone1: string; contact_phone2: string; contact_email: string;
  payment_form: string;   // T21002: 1 = ingrés (pagament amb NRC)
  iban_210: string;       // IBAN que s'escriu a la declaració (T21002)
  bank_iban: string;      // compte on el banc carrega els impostos (fitxer SOL_NRC)
  bank_suffix: string;    // sufix del presentador al banc (p. ex. 001)
  bank_ref: string;       // codi de la capçalera del fitxer del banc (12 xifres)
}
export const emptyM210Config = (): M210Config => ({
  rep_nif: "", rep_name: "", rep_kind: "V", rep_street_type: "", rep_street_name: "", rep_number_type: "NUM", rep_number: "",
  rep_locality: "", rep_postal_code: "", rep_municipality: "", rep_ine: "", rep_province_code: "", rep_phone: "", rep_mobile: "", rep_fax: "",
  contact_name: "", contact_phone1: "", contact_phone2: "", contact_email: "", payment_form: "1", iban_210: "", bank_iban: "", bank_suffix: "001", bank_ref: "",
});

/** Una declaració: un propietari d'una finca en un exercici. Imports en euros. */
export interface Decl210 {
  year: number;
  nif: string; name: string; legal_person: boolean; anagram: string;
  birth_date: string; birth_city: string; birth_country: string;   // birth_date ISO (aaaa-mm-dd)
  res_country: string; res_address: string; res_extra: string; res_city: string; res_zip: string; res_province: string;
  prop_street_type: string; prop_street_name: string; prop_number_type: string; prop_number: string;
  prop_block: string; prop_stair: string; prop_floor: string; prop_door: string;
  prop_locality: string; prop_zip: string; prop_ine: string; cadastral_ref: string;
  base: number; rate: number; quota: number;
}

// ---------------------------------------------------------------- text
/** Majúscules sense accents (es mantenen Ñ i Ç) i només caràcters vàlids per a l'AEAT. */
export function aeatText(v: string): string {
  return (v || "").toUpperCase()
    .replace(/Ñ/g, "\u0001").replace(/Ç/g, "\u0002")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\u0001/g, "Ñ").replace(/\u0002/g, "Ç")
    .replace(/[^A-Z0-9Ñ ,.\-'/&ºª()]/g, " ").replace(/\s+/g, " ").trim();
}
const digits = (v: string) => (v || "").replace(/\D/g, "");
const cents = (euros: number) => Math.round(Math.abs(euros) * 100);

/** Escriptor de registres de posició fixa (posicions 1-indexades com al disseny de l'AEAT). */
class Rec {
  private b: string[];
  constructor(len: number) { this.b = Array(len).fill(" "); }
  /** Alfanumèric: a l'esquerra, omplert amb espais */
  a(pos: number, len: number, v: string) { const t = (v || "").slice(0, len); for (let i = 0; i < t.length; i++) this.b[pos - 1 + i] = t[i]; return this; }
  /** Text tal qual (etiquetes) */
  raw(pos: number, v: string) { return this.a(pos, v.length, v); }
  /** Numèric: a la dreta, omplert amb zeros */
  n(pos: number, len: number, v: string | number) { return this.a(pos, len, String(v).replace(/\D/g, "").slice(-len).padStart(len, "0")); }
  /** Import en cèntims (15 enters + 2 decimals); negatiu amb «N» a la primera posició */
  amt(pos: number, len: number, euros: number) { const t = String(cents(euros)).padStart(len, "0"); return this.a(pos, len, euros < 0 ? "N" + t.slice(1) : t); }
  toString() { return this.b.join(""); }
}

const ddmmyyyy = (iso: string) => { const [y, m, d] = (iso || "").slice(0, 10).split("-"); return y && m && d ? d + m + y : ""; };
/** NIF d'una persona jurídica (comença per lletra d'entitat) */
export const isLegalNif = (nif: string) => /^[ABCDEFGHJNPQRSUVW]/.test((nif || "").toUpperCase());

// ---------------------------------------------------------------- Model 210
/** Text d'una declaració del Model 210 (pàgines T21001 + T21002, 4100 caràcters). */
export function build210(d: Decl210, c: M210Config): string {
  const nif = aeatText(d.nif).replace(/\s/g, ""), name = aeatText(d.name), rep = aeatText(c.rep_nif).replace(/\s/g, "");
  const p1 = new Rec(2700)
    .raw(1, "<T21001>").a(10, 1, "I")                         // I = ingrés
    .a(11, 9, nif).a(20, 125, name)                            // autoliquidador
    .a(145, 1, "X")                                            // condició: contribuent
    .a(152, 2, "0A").n(154, 4, d.year).n(158, 8, "3112" + d.year) // meritació: anual, 31/12
    .a(166, 2, "02")                                           // tipus de renda: imputació d'immobles urbans
    .a(171, 9, nif).a(180, 1, d.legal_person ? "J" : "F").a(181, 125, name)
    .n(321, 8, ddmmyyyy(d.birth_date) || "0").a(329, 30, aeatText(d.birth_city)).a(359, 2, aeatText(d.birth_country)).a(361, 2, aeatText(d.res_country))
    .a(363, 50, aeatText(d.res_address)).a(413, 40, aeatText(d.res_extra)).a(453, 30, aeatText(d.res_city))
    .a(583, 10, aeatText(d.res_zip)).a(593, 30, aeatText(d.res_province)).a(623, 2, aeatText(d.res_country))
    // representant (l'empresa)
    .a(670, 9, rep).a(679, 1, isLegalNif(rep) ? "J" : "F").a(680, 125, aeatText(c.rep_name)).a(805, 1, aeatText(c.rep_kind))
    .a(806, 5, aeatText(c.rep_street_type)).a(811, 50, aeatText(c.rep_street_name)).a(861, 3, aeatText(c.rep_number_type)).n(864, 5, digits(c.rep_number))
    .a(927, 30, aeatText(c.rep_locality)).n(957, 5, digits(c.rep_postal_code)).a(962, 30, aeatText(c.rep_municipality))
    .n(992, 5, digits(c.rep_ine)).n(997, 2, digits(c.rep_province_code))
    .a(999, 9, digits(c.rep_phone)).a(1008, 9, digits(c.rep_mobile)).a(1017, 9, digits(c.rep_fax))
    // situació de l'immoble
    .a(1161, 5, aeatText(d.prop_street_type)).a(1166, 50, aeatText(d.prop_street_name)).a(1216, 3, aeatText(d.prop_number_type)).n(1219, 5, digits(d.prop_number))
    .a(1227, 3, aeatText(d.prop_block)).a(1233, 3, aeatText(d.prop_stair)).a(1236, 3, aeatText(d.prop_floor)).a(1239, 3, aeatText(d.prop_door))
    .a(1282, 30, aeatText(d.prop_locality)).n(1312, 5, digits(d.prop_zip))
    .n(1347, 5, digits(d.prop_ine)).n(1352, 2, digits(d.prop_ine).slice(0, 2)).a(1354, 20, aeatText(d.cadastral_ref).replace(/\s/g, ""))
    .amt(1374, 17, d.base);
  // Camps numèrics sense valor: zeros (com el programa antic)
  for (const pos of [1391, 1408, 1425, 1442]) p1.amt(pos, 17, 0);
  p1.n(1460, 5, 0).n(1465, 5, 0);
  for (let pos = 1519; pos < 1672; pos += 17) p1.amt(pos, 17, 0);
  p1.n(1672, 8, 0).n(1680, 8, 0).amt(1701, 17, 0)
    .n(1720, 5, Math.round(d.rate * 100)).amt(1725, 17, d.quota).amt(1742, 17, 0).amt(1759, 17, d.quota)
    .n(1776, 5, 0).amt(1781, 17, 0).amt(1798, 17, 0).amt(1815, 17, d.quota).amt(1832, 17, 0).amt(1849, 17, 0).amt(1866, 17, d.quota)
    .a(1897, 100, aeatText(c.contact_name)).n(1997, 15, digits(c.contact_phone1)).n(2012, 15, digits(c.contact_phone2))
    .a(2027, 100, (c.contact_email || "").trim().toUpperCase())
    .raw(2692, "</T21001>");
  const p2 = new Rec(1400).raw(1, "<T21002>").a(10, 1, c.payment_form || "1")
    .a(199, 34, (c.iban_210 || "").replace(/\s/g, "").toUpperCase()).raw(1392, "</T21002>");
  return p1.toString() + p2.toString();
}

/** Nom del fitxer: 01Y1234567X_0036421_17112026.txt (ordre, NIF, quota en cèntims, data) */
export function file210Name(seq: number, d: Decl210, dateISO: string): string {
  return String(seq).padStart(2, "0") + aeatText(d.nif).replace(/\s/g, "") + "_" + String(cents(d.quota)).padStart(7, "0") + "_" + ddmmyyyy(dateISO) + ".txt";
}

// ---------------------------------------------------------------- Banc: sol·licitud de NRC
/** IBAN espanyol → { país+dígits de control, CCC de 20 xifres } */
export function splitIban(iban: string): { head: string; ccc: string } {
  const v = (iban || "").replace(/\s/g, "").toUpperCase();
  return /^ES\d{22}$/.test(v) ? { head: v.slice(0, 4), ccc: v.slice(4) } : { head: "", ccc: "" };
}
/** Comprova els dígits de control d'un IBAN */
export function ibanOk(iban: string): boolean {
  const v = (iban || "").replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v)) return false;
  const r = (v.slice(4) + v.slice(0, 4)).replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55));
  let m = 0; for (const ch of r) m = (m * 10 + Number(ch)) % 97;
  return m === 1;
}

/** Fitxer SOL_NRC_ddmmaaaa.txt que s'envia al banc perquè pagui i torni els NRC. */
export function buildNrcRequest(decls: Decl210[], c: M210Config, year: number, dateISO: string): string {
  const { head, ccc } = splitIban(c.bank_iban);
  const ymd = dateISO.slice(0, 10).replace(/-/g, "");
  const h = new Rec(256).raw(1, "021").a(4, 9, aeatText(c.rep_nif).replace(/\s/g, "")).a(13, 4, "-" + digits(c.bank_suffix).padStart(3, "0"))
    .n(34, 1, 0).n(35, 20, ccc).raw(55, "210A").n(59, 4, year).n(63, 12, digits(c.bank_ref)).n(75, 4, ccc.slice(0, 4))
    .n(79, 8, ymd).raw(87, "EI").n(89, 8, ymd).raw(97, "DR02").a(112, 4, head);
  const lines = [h.toString()];
  let total = 0;
  decls.forEach((d, i) => {
    total += cents(d.quota);
    lines.push(new Rec(255).raw(1, "05").n(3, 5, i + 1).raw(8, "210").n(11, 4, year).raw(15, "0AEI")
      .a(19, 9, aeatText(d.nif).replace(/\s/g, "")).a(28, 38, aeatText(d.name)).a(66, 4, aeatText(d.anagram).replace(/\s/g, ""))
      .n(70, 17, cents(d.quota)).n(87, 13, 0).toString());
  });
  lines.push(new Rec(255).raw(1, "08").n(3, 5, decls.length + 2).n(8, 5, decls.length).n(13, 12, total).toString());
  return lines.join("\r\n") + "\r\n";
}
export const nrcRequestName = (dateISO: string) => `SOL_NRC_${ddmmyyyy(dateISO)}.txt`;
export const nrcFileName = (dateISO: string) => `NRC_${ddmmyyyy(dateISO)}.txt`;

// ---------------------------------------------------------------- Banc: retorn amb els NRC
export interface NrcLine { line: string; model: string; year2: string; period: string; nif: string; anagram: string; amount: number; date: string; nrc: string; problem: string }

/** Llegeix el fitxer que torna el banc (una línia per pagament). */
export function parseNrcFile(text: string): NrcLine[] {
  return text.split(/\r?\n/).filter(l => l.trim()).map(line => {
    const model = line.slice(0, 3), nrc = line.slice(92, 114).trim(), dt = line.slice(84, 92);
    const amount = Number(line.slice(22, 39)) / 100;
    let problem = "";
    if (line.length < 114) problem = "Línia massa curta";
    else if (!/^\d{3}$/.test(model)) problem = "No comença amb el model";
    else if (!/^[0-9A-Z]{22}$/.test(nrc)) problem = "NRC incorrecte";
    else if (!nrc.startsWith(model)) problem = "El NRC no és d'aquest model";
    else if (!/^\d{8}$/.test(dt)) problem = "Data incorrecta";
    else if (!Number.isFinite(amount) || /\D/.test(line.slice(22, 39))) problem = "Import incorrecte";
    return { line, model, year2: line.slice(3, 5), period: line.slice(5, 7), nif: line.slice(9, 18).trim(), anagram: line.slice(18, 22).trim(),
      amount: Number.isFinite(amount) ? amount : 0, date: /^\d{8}$/.test(dt) ? `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}` : "", nrc, problem };
  });
}

/** Encoding dels fitxers: Windows-1252 / ISO-8859-1 (un byte per caràcter) */
export function latin1(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[i] = c < 256 ? c : 32; }
  return out;
}
