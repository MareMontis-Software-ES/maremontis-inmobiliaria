// Seguretat: verificació en dos passos (codi de l'app del mòbil), opcions de seguretat i registre d'accessos.
// La protecció de veritat és a la base de dades (app_role() només dona permisos a qui ha entrat amb el codi
// si el té activat). Aquí només hi ha les pantalles que ho fan possible.
import { supabase } from "../lib/supabase";

export interface SecurityStatus { mfa_required: boolean; idle_minutes: number; has_factor: boolean; aal: string }

export async function securityStatus(): Promise<SecurityStatus> {
  const { data, error } = await supabase.rpc("admi_security_status");
  if (error) throw error;
  const d = (data || {}) as Partial<SecurityStatus>;
  return { mfa_required: !!d.mfa_required, idle_minutes: Number(d.idle_minutes) || 30, has_factor: !!d.has_factor, aal: String(d.aal || "aal1") };
}

export async function saveSecurity(mfaRequired: boolean, idleMinutes: number) {
  const { error } = await supabase.rpc("admi_set_security", { p_mfa_required: mfaRequired, p_idle_minutes: idleMinutes });
  if (error) throw error;
}

export type AccessEvent = "login" | "logout" | "idle_logout" | "mfa_verified" | "mfa_failed" | "mfa_enrolled" | "mfa_removed";

/** Apunta un accés al registre. Mai fa fallar l'acció de l'usuari. */
export async function logAccess(event: AccessEvent, detail?: string) {
  try { await supabase.rpc("admi_log_access", { p_event: event, p_detail: detail ?? null }); } catch { /* sense registre */ }
}

export const ACCESS_LABEL: Record<string, string> = {
  login: "Entrada", logout: "Sortida", idle_logout: "Sortida per inactivitat", mfa_verified: "Codi correcte",
  mfa_failed: "Codi incorrecte", mfa_enrolled: "Activa la verificació", mfa_removed: "Treu la verificació", security_changed: "Canvia la seguretat",
};

export interface AccessRow { id: number; email: string | null; event: string; detail: string | null; ip: string | null; user_agent: string | null; created_at: string }

export async function listAccessLog(limit = 300): Promise<AccessRow[]> {
  const { data, error } = await supabase.from("admi_access_log").select("id, email, event, detail, ip, user_agent, created_at")
    .order("created_at", { ascending: false }).limit(limit);
  if (error) throw error;
  return (data || []) as AccessRow[];
}

// ---------------------------------------------------------------------
// Verificació en dos passos (TOTP)
// ---------------------------------------------------------------------
/** Cal demanar el codi? (l'usuari té verificació activada però encara no l'ha posat en aquesta sessió) */
export async function needsMfaCode(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) return false;
  return data.currentLevel === "aal1" && data.nextLevel === "aal2";
}

async function verifiedTotp() {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return data.totp.find(f => f.status === "verified") || null;
}

export async function verifyMfaCode(code: string) {
  const f = await verifiedTotp();
  if (!f) throw new Error("No tens cap verificació activada.");
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: f.id, code: code.replace(/\s/g, "") });
  if (error) { await logAccess("mfa_failed"); throw new Error("Codi incorrecte o caducat. Torna-ho a provar amb el codi que surt ara a l'app."); }
  await logAccess("mfa_verified");
}

export interface Enrollment { factorId: string; qr: string; secret: string }

/** Comença l'alta: dona el codi QR per escanejar amb l'app (Google Authenticator, Microsoft Authenticator…) */
export async function startEnroll(): Promise<Enrollment> {
  // Les altes a mitges (sense verificar) es descarten
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of list?.all || []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "MareMontis INMO " + new Date().toISOString().slice(0, 10) });
  if (error) throw error;
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

export async function finishEnroll(factorId: string, code: string) {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, "") });
  if (error) throw new Error("Codi incorrecte. Comprova que l'hora del mòbil és correcta i posa el codi que surt ara.");
  await logAccess("mfa_enrolled");
}

/** Treu la verificació de l'usuari (cal haver entrat amb el codi) */
export async function removeMfa() {
  const f = await verifiedTotp();
  if (!f) return;
  const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
  if (error) throw error;
  await logAccess("mfa_removed");
  await supabase.auth.refreshSession();
}
