// Punt d'entrada de l'aplicació: sessió, perfil i navegació entre mòduls.
// Cada mòdul viu a src/modules/<mòdul>/ i accedeix a dades via src/data/.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Session } from "@supabase/supabase-js";
import { House, List, X } from "lucide-react";
import { nextTabOrder } from "../lib/tabOrder";
import { recovery, supabase } from "../lib/supabase";
import { currentProfile } from "../data/lookups";
import { LoginScreen, NewPasswordScreen } from "../modules/auth/LoginScreen";
import { MfaChallengeScreen, MfaRequiredScreen, MySecurityDialog } from "../modules/auth/SecurityScreens";
import { logAccess, needsMfaCode, securityStatus } from "../data/security";
import { NAV, Shell } from "../modules/layout/Shell";
import { Dashboard } from "../modules/dashboard/Dashboard";
import { ClientsPage, type ClientView } from "../modules/clients/ClientsPage";
import type { ClientTab } from "../modules/clients/ClientDetail";
import { PropertiesPage } from "../modules/properties/PropertiesPage";
import { AlertsPage, KeysPage } from "../modules/alerts/GlobalPages";
import { ContractsPage, IndustrialsPage, ConfigPage } from "../modules/admin/AdminPages";
import { CasesPage } from "../modules/cases/CasesPage";
import { TaxesPage } from "../modules/taxes/TaxesPage";
import { StatsPage } from "../modules/stats/StatsPage";
import { IncidentsView } from "../modules/incidents/IncidentsView";
import { mainClientOf } from "../data/finques";
import { Notice } from "../components/ui";
import { permissionsFor, type Perms } from "../data/settings";
import type { Profile, Section } from "../types";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState("");
  const [section, setSection] = useState<Section>("Inici");
  // Pestanyes de la barra superior: cada apartat del menú que s'obre queda en una pestanya fins que es tanca.
  // (Les fitxes de client les afegeix ClientsPage a la mateixa barra.) «Inici» és fixa.
  const [openTabs, setOpenTabs] = useState<{ s: Section; order: number }[]>(() => [{ s: "Inici", order: nextTabOrder() }]);
  const [clientListActive, setClientListActive] = useState(true);
  const [tabSlot, setTabSlot] = useState<HTMLElement | null>(null);
  // Ordre en què s'han fet servir els apartats: en tancar una pestanya es torna a l'última que s'estava mirant
  const [visited, setVisited] = useState<Section[]>(["Inici"]);
  const [clientView, setClientView] = useState<ClientView>({ mode: "list" });
  const [query, setQuery] = useState("");
  const [perms, setPerms] = useState<Perms | null>(null);
  // Verificació en dos passos: "code" = cal posar el codi del mòbil; "enroll" = l'empresa l'obliga i l'usuari no la té
  const [mfa, setMfa] = useState<"checking" | "code" | "enroll" | "ok">("checking");
  const [idleMinutes, setIdleMinutes] = useState(30);
  const [mySecurity, setMySecurity] = useState(false);
  // S'ha entrat amb l'enllaç de «He oblidat la contrasenya»: cal posar-ne una de nova
  const [recovering, setRecovering] = useState(recovery.pending);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) { recovery.clear(); setRecovering(false); }
      setSession(data.session); setAuthReady(true);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === "PASSWORD_RECOVERY") { recovery.set(); setRecovering(true); }
      if (e === "SIGNED_OUT") { recovery.clear(); setRecovering(false); }
      setSession(s); setAuthReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setProfile(null); return; }
    currentProfile(session.user.id).then(p => {
      setProfile(p);
      setProfileError(p ? "" : "El teu usuari no té perfil a la taula «admi_users». Demana a un administrador que te'l creï.");
    }).catch(e => setProfileError(String(e?.message || e)));
  }, [session?.user.id]);

  useEffect(() => {
    if (!session) { setMfa("checking"); return; }
    let live = true;
    (async () => {
      if (await needsMfaCode()) { if (live) setMfa("code"); return; }
      const st = await securityStatus().catch(() => null);
      if (!live) return;
      if (st) setIdleMinutes(st.idle_minutes);
      setMfa(st && st.mfa_required && !st.has_factor ? "enroll" : "ok");
    })();
    return () => { live = false; };
  }, [session?.access_token]);

  // Tancar la sessió sola després d'una estona sense fer res (Configuració → Seguretat)
  useEffect(() => {
    if (!session || mfa !== "ok") return;
    let last = Date.now();
    const bump = () => { last = Date.now(); };
    const events = ["mousemove", "mousedown", "keydown", "touchstart", "wheel", "scroll"];
    events.forEach(e => window.addEventListener(e, bump, { passive: true }));
    const timer = window.setInterval(async () => {
      if (Date.now() - last < idleMinutes * 60_000) return;
      window.clearInterval(timer);
      await logAccess("idle_logout");
      try { sessionStorage.setItem("admi_idle_logout", "1"); } catch { /* sense emmagatzematge */ }
      await supabase.auth.signOut();
    }, 20_000);
    return () => { events.forEach(e => window.removeEventListener(e, bump)); window.clearInterval(timer); };
  }, [session?.user.id, mfa, idleMinutes]);

  const logout = async () => { await logAccess("logout"); await supabase.auth.signOut(); setSection("Inici"); setOpenTabs(t => t.filter(x => x.s === "Inici")); };

  // L'apartat que es mostra sempre té la seva pestanya (a Clients, només si es veu la llista i no una fitxa)
  useEffect(() => {
    if (section === "Clients" && !clientListActive) return;
    setOpenTabs(p => (p.some(t => t.s === section) ? p : [...p, { s: section, order: nextTabOrder() }]));
  }, [section, clientListActive]);
  useEffect(() => { setTabSlot(document.getElementById("open-tabs-slot")); });
  useEffect(() => { setVisited(v => [...v.filter(x => x !== section), section]); }, [section]);

  // Permisos per apartat segons el rol (Configuració → Permisos per rol)
  useEffect(() => { if (profile) permissionsFor(profile.role).then(setPerms).catch(() => setPerms(null)); }, [profile?.role]);

  if (!authReady) return <div className="auth-screen"><section className="auth-card"><div className="brand-symbol"><House size={38} /></div><h1>MareMontis</h1><p>Gestió immobiliària</p><span>Comprovant la sessió…</span></section></div>;
  if (!session) return <LoginScreen />;
  if (mfa === "checking") return <div className="auth-screen"><section className="auth-card"><div className="brand-symbol"><House size={38} /></div><h1>MareMontis</h1><span>Comprovant la sessió…</span></section></div>;
  if (mfa === "code") return <MfaChallengeScreen email={session.user.email || ""} onLogout={logout} />;
  if (recovering) return <NewPasswordScreen email={session.user.email || ""} onLogout={logout}
    onDone={() => { recovery.clear(); setRecovering(false); }} />;
  if (mfa === "enroll") return <MfaRequiredScreen email={session.user.email || ""} onLogout={logout} />;

  const roleCanWrite = profile?.role === "admin" || profile?.role === "oficina";
  const allowed = (s: Section) => !perms || perms[s].view;
  const can = (s: Section) => roleCanWrite && (!perms || perms[s].create || perms[s].edit);
  const canDelete = (s: Section) => roleCanWrite && (!perms || perms[s].delete);
  const go = (s: Section) => {
    setSection(s);
    if (s === "Clients") setClientView({ mode: "list" });
  };
  const closeSectionTab = (s: Section) => {
    const closed = openTabs.find(t => t.s === s);
    const rest = openTabs.filter(t => t.s !== s);
    setOpenTabs(rest);
    if (section !== s || (s === "Clients" && !clientListActive)) return;
    // es torna a l'apartat que s'estava mirant abans (si encara té pestanya)
    const back = [...visited].reverse().find(v => v !== s && rest.some(t => t.s === v));
    const prev = back || rest.filter(t => t.order < (closed?.order ?? 0)).pop()?.s || "Inici";
    if (prev === "Clients") setClientView({ mode: "list" });
    setSection(prev);
  };
  const isOpen = (s: Section) => openTabs.some(t => t.s === s);
  const show = (s: Section) => ({ display: section === s ? undefined : "none" });
  const canWriteIn = (s: Section) => can(s === "Inici" ? "Clients" : s);
  // Obrir una fitxa de client no obre la pestanya «Llista de clients»
  const openClient = (id: string, tab?: ClientTab) => { setClientListActive(false); setSection("Clients"); setClientView({ mode: "detail", id, tab }); };
  // Tot gira al voltant del client: una finca s'obre dins la fitxa del seu titular principal
  const openProperty = async (id: string) => {
    const clientId = await mainClientOf(id).catch(() => null);
    if (clientId) { setClientListActive(false); setSection("Clients"); setClientView({ mode: "detail", id: clientId, propertyId: id, tab: "finca" }); }
    else window.alert("Aquesta finca no té cap titular assignat.");
  };

  const crumb = "";

  return (
    <Shell section={section} crumb={crumb} visible={allowed} profile={profile} email={session.user.email || ""} query={query}
      onNavigate={go}
      onSearch={q => { setQuery(q); setSection("Clients"); setClientView({ mode: "list" }); }}
      onPick={h => {
        if (h.kind === "finca") void openProperty(h.id);
        else if (h.client_id) openClient(h.client_id, h.kind === "matricula" ? "matricules" : h.kind === "client" ? undefined : "conjuge");
      }}
      onLogout={logout} onSecurity={() => setMySecurity(true)}>
      {mySecurity && <MySecurityDialog onClose={() => setMySecurity(false)} />}
      {profileError && <div className="work-area"><Notice kind="error">{profileError}</Notice></div>}
      {!allowed(section) && <div className="work-area"><Notice kind="error">El teu rol no té permís per veure l'apartat «{section}».</Notice></div>}
      {tabSlot && createPortal(openTabs.map(({ s, order }) => {
        const Icon = s === "Clients" ? List : NAV.find(n => n[0] === s)?.[1];
        const on = section === s && (s !== "Clients" || clientListActive);
        return (
          <div key={s} className={"open-tab" + (on ? " on" : "")} style={{ order }} title={s}>
            <button className="open-tab-label" onClick={() => go(s)}>{Icon && <Icon size={15} />}{s === "Clients" ? "Llista de clients" : s}</button>
            {s !== "Inici" && <button className="open-tab-x" aria-label={`Tancar ${s}`} title="Tancar" onClick={() => closeSectionTab(s)}><X size={13} /></button>}
          </div>
        );
      }), tabSlot)}
      {/* Les fitxes de client també són pestanyes de la mateixa barra */}
      <ClientsPage view={clientView} setView={setClientView} query={query} setQuery={setQuery} canWrite={can("Clients")} userId={session.user.id}
        shown={section === "Clients"} onShow={list => { setClientListActive(list); setSection("Clients"); }} onListActive={setClientListActive} />
      {/* Cada apartat obert es manté carregat mentre té pestanya (no perd el que s'hi estava fent) */}
      {allowed("Inici") && <div style={show("Inici")}>
        <Dashboard canWrite={canWriteIn("Inici")} userName={profile?.full_name?.split(" ")[0] || ""} onNavigate={go} onOpenClient={openClient} onOpenProperty={openProperty} />
      </div>}
      {isOpen("Immobles") && allowed("Immobles") && <div style={show("Immobles")}>
        <PropertiesPage onOpenProperty={openProperty} canWrite={canWriteIn("Immobles")} />
      </div>}
      {isOpen("Alertes") && allowed("Alertes") && <div style={show("Alertes")}>
        <AlertsPage canWrite={canWriteIn("Alertes")} userId={session.user.id} onOpenClient={openClient} />
      </div>}
      {isOpen("Claus") && allowed("Claus") && <div style={show("Claus")}>
        <KeysPage canWrite={canWriteIn("Claus")} canDelete={canDelete("Claus")} userId={session.user.id} onOpenClient={openClient} />
      </div>}
      {isOpen("Incidències") && allowed("Incidències") && <div style={show("Incidències")}>
        <div className="work-area list-view">
          <div className="page-title"><div><small>SEGUIMENT</small><h1>Incidències</h1></div></div>
          <IncidentsView canWrite={canWriteIn("Incidències")} userId={session.user.id} onOpenClient={openClient} />
        </div>
      </div>}
      {isOpen("Revisions") && allowed("Revisions") && <div style={show("Revisions")}>
        <CasesPage canWrite={canWriteIn("Revisions")} userId={session.user.id} onOpenClient={openClient} />
      </div>}
      {isOpen("Contractes") && allowed("Contractes") && <div style={show("Contractes")}>
        <ContractsPage canWrite={profile?.role === "admin" && can("Contractes")} canDelete={profile?.role === "admin" && canDelete("Contractes")} />
      </div>}
      {isOpen("Industrials") && allowed("Industrials") && <div style={show("Industrials")}>
        <IndustrialsPage canWrite={canWriteIn("Industrials")} canDelete={canDelete("Industrials")} />
      </div>}
      {isOpen("Impostos") && allowed("Impostos") && <div style={show("Impostos")}>
        <TaxesPage canWrite={canWriteIn("Impostos")} onOpenProperty={openProperty} />
      </div>}
      {isOpen("Estadístiques") && allowed("Estadístiques") && <div style={show("Estadístiques")}>
        <StatsPage />
      </div>}
      {isOpen("Configuració") && allowed("Configuració") && <div style={show("Configuració")}>
        <ConfigPage isAdmin={profile?.role === "admin"} />
      </div>}
    </Shell>
  );
}
