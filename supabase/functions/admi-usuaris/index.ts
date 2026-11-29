// Funció del servidor (Supabase Edge Function) per gestionar els usuaris des de Configuració → Usuaris.
// Crear un usuari o canviar-li la contrasenya o l'e-mail necessita la clau de servei, que només
// existeix aquí al servidor (mai a l'app). Només la pot fer servir un administrador actiu.
//   action "create":   e-mail, contrasenya, nom, permís i responsable → usuari nou, ja confirmat
//   action "password": id + contrasenya nova
//   action "email":    id + e-mail nou (canvia l'accés i la fitxa)
//   action "active":   id + actiu (si no és actiu, el servidor li bloqueja l'entrada)
//   action "mfa_reset": id → treu la verificació en dos passos (si ha perdut el mòbil); l'haurà de tornar a activar
import { createClient } from "jsr:@supabase/supabase-js@2";

type Row = Record<string, any>;
const ROLES = ["admin", "oficina", "consulta"];
const MIN_PASSWORD = 10;
// Només s'accepten crides des de les adreces del programa (web publicada, proves de Vercel, ordinador local
// i app d'escriptori). Per a una altra empresa amb un altre domini: secret ADMI_ALLOWED_ORIGINS
// (adreces separades per comes). Les crides sense «Origin» (planificador del servidor) no es veuen afectades.
const ORIGINS = (Deno.env.get("ADMI_ALLOWED_ORIGINS") || "https://maremontis-inmobiliaria.vercel.app")
  .split(",").map(s => s.trim()).filter(Boolean);
function originOk(o: string | null): boolean {
  if (!o) return true;
  return ORIGINS.includes(o) || o === "null" || o === "file://"
    || /^https:\/\/maremontis-inmobiliaria(-[a-z0-9-]+)?\.vercel\.app$/.test(o)
    || /^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(o);
}
let cors: Record<string, string> = {};
function setCors(req: Request) {
  const o = req.headers.get("Origin");
  cors = {
    "Access-Control-Allow-Origin": o && originOk(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const reply = (status: number, body: Row) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

/** Id de l'usuari que fa la petició, si és un administrador actiu */
async function callerAdminId(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization");
  if (!auth) return null;
  const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const [{ data: who }, { data: isAdmin }] = await Promise.all([user.auth.getUser(), user.rpc("app_is_admin")]);
  return isAdmin === true && who?.user ? who.user.id : null;
}

const validEmail = (e: unknown): e is string => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());
const validPassword = (p: unknown): p is string => typeof p === "string" && p.length >= MIN_PASSWORD;

/** Tradueix els errors més habituals de Supabase Auth */
function authError(e: { message?: string } | null): string {
  const m = String(e?.message || e || "");
  if (/already (been )?registered|already exists/i.test(m)) return "Ja hi ha un usuari amb aquest e-mail.";
  if (/password/i.test(m)) return "La contrasenya no és vàlida: " + m;
  return m || "Error desconegut";
}

async function create(p: Row) {
  if (!validEmail(p.email)) return { ok: false, message: "L'e-mail no és vàlid." };
  if (!validPassword(p.password)) return { ok: false, message: `La contrasenya ha de tenir com a mínim ${MIN_PASSWORD} caràcters.` };
  const email = p.email.trim().toLowerCase();
  const fullName = String(p.full_name || "").trim() || email.split("@")[0];
  const role = ROLES.includes(p.role) ? p.role : "consulta";
  const { data, error } = await admin.auth.admin.createUser({ email, password: p.password, email_confirm: true, user_metadata: { full_name: fullName } });
  if (error || !data.user) return { ok: false, message: authError(error) };
  // El disparador de la base de dades ja ha creat la fitxa a admi_users (amb «Només consulta»): s'hi posa el permís triat
  const { error: pErr } = await admin.from("admi_users")
    .upsert({ id: data.user.id, email, full_name: fullName, role, is_responsible: !!p.is_responsible, active: true });
  if (pErr) return { ok: false, message: "L'usuari s'ha creat però no s'ha pogut desar el permís: " + pErr.message };
  return { ok: true, id: data.user.id, message: `Usuari creat: ${email}. Ja pot entrar amb aquesta contrasenya.` };
}

async function setPassword(p: Row) {
  if (!validPassword(p.password)) return { ok: false, message: `La contrasenya ha de tenir com a mínim ${MIN_PASSWORD} caràcters.` };
  const { error } = await admin.auth.admin.updateUserById(p.id, { password: p.password });
  return error ? { ok: false, message: authError(error) } : { ok: true, message: "Contrasenya canviada." };
}

async function setEmail(p: Row) {
  if (!validEmail(p.email)) return { ok: false, message: "L'e-mail no és vàlid." };
  const email = p.email.trim().toLowerCase();
  const { error } = await admin.auth.admin.updateUserById(p.id, { email, email_confirm: true });
  if (error) return { ok: false, message: authError(error) };
  await admin.from("admi_users").update({ email }).eq("id", p.id);
  return { ok: true, message: `E-mail canviat: ara entra amb ${email}.` };
}

async function setActive(p: Row, me: string) {
  if (p.id === me && !p.active) return { ok: false, message: "No et pots donar de baixa a tu mateix." };
  // «876000h» = 100 anys: l'usuari no pot entrar fins que es torni a marcar com a actiu
  const { error } = await admin.auth.admin.updateUserById(p.id, { ban_duration: p.active ? "none" : "876000h" });
  if (error) return { ok: false, message: authError(error) };
  await admin.from("admi_users").update({ active: !!p.active }).eq("id", p.id);
  return { ok: true, message: p.active ? "Usuari actiu: ja pot tornar a entrar." : "Usuari donat de baixa: ja no pot entrar." };
}

async function resetMfa(p: Row, me: string) {
  if (p.id === me) return { ok: false, message: "La teva pròpia verificació es treu des de «La meva seguretat»." };
  const { data, error } = await admin.auth.admin.mfa.listFactors({ userId: p.id });
  if (error) return { ok: false, message: authError(error) };
  const factors = data?.factors || [];
  for (const f of factors) {
    const { error: dErr } = await admin.auth.admin.mfa.deleteFactor({ userId: p.id, id: f.id });
    if (dErr) return { ok: false, message: authError(dErr) };
  }
  const [{ data: who }, { data: target }] = await Promise.all([
    admin.from("admi_users").select("email").eq("id", me).maybeSingle(),
    admin.from("admi_users").select("email").eq("id", p.id).maybeSingle(),
  ]);
  await admin.from("admi_access_log").insert({ user_id: p.id, email: target?.email || null, event: "mfa_removed", detail: `Treta per l'administrador ${who?.email || ""}`.trim() });
  return { ok: true, message: factors.length ? "Verificació treta. En entrar, l'haurà de tornar a activar si és obligatòria." : "Aquest usuari no tenia la verificació activada." };
}

Deno.serve(async req => {
  setCors(req);
  if (!originOk(req.headers.get("Origin"))) return reply(403, { message: "Origen no permès" });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { message: "Mètode no permès" });
  try {
    const me = await callerAdminId(req);
    if (!me) return reply(403, { message: "Només un administrador pot gestionar els usuaris." });
    const p: Row = await req.json().catch(() => ({}));
    if (p.action === "create") return reply(200, await create(p));
    if (typeof p.id !== "string" || !p.id) return reply(400, { message: "Falta l'usuari." });
    if (p.action === "password") return reply(200, await setPassword(p));
    if (p.action === "email") return reply(200, await setEmail(p));
    if (p.action === "active") return reply(200, await setActive(p, me));
    if (p.action === "mfa_reset") return reply(200, await resetMfa(p, me));
    return reply(400, { message: "Acció desconeguda" });
  } catch (e) {
    console.error(e);
    return reply(500, { message: "Error intern del servidor. Torna-ho a provar; si continua, avisa l'administrador." });
  }
});
