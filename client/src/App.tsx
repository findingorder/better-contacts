import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Contact as ContactIcon, LayoutGrid, List, MoreHorizontal, Plus, Search, Settings, SlidersHorizontal, UserRound } from "lucide-react";
import { AllCommunityModule, ModuleRegistry, themeQuartz, type ColDef } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { Sidebar, StandardLayout, type ActivityItem, type WorkbenchTab } from "@finding-order/standard-layout";
import { AuthGate, AuthProvider, useAuth } from "@finding-order/standard-layout/auth/client";
import "@finding-order/standard-layout/style.css";
import { fetchContacts, fetchSettings, saveSettings, type Contact } from "./api";

ModuleRegistry.registerModules([AllCommunityModule]);

type View = "list" | "cards";
type ContactTab = { id: string; view: View };

const viewDetails: Record<View, { label: string; icon: ReactNode }> = {
  list: { label: "List", icon: <List /> },
  cards: { label: "Cards", icon: <LayoutGrid /> },
};

const macAccentColors = [
  { name: "Blue", value: "#0078d4" }, { name: "Purple", value: "#af52de" }, { name: "Pink", value: "#ff2d55" },
  { name: "Red", value: "#ff3b30" }, { name: "Orange", value: "#ff9500" }, { name: "Yellow", value: "#ffcc00" },
  { name: "Green", value: "#34c759" }, { name: "Graphite", value: "#8e8e93" },
];

const windowsAccentColors = [
  { name: "Blue", value: "#0078d4" }, { name: "Steel blue", value: "#106ebe" }, { name: "Cobalt", value: "#005a9e" },
  { name: "Teal", value: "#00b7c3" }, { name: "Seafoam", value: "#00b294" }, { name: "Green", value: "#107c10" },
  { name: "Lime", value: "#7fba00" }, { name: "Yellow", value: "#ffb900" }, { name: "Gold", value: "#ff8c00" },
  { name: "Orange", value: "#d83b01" }, { name: "Rust", value: "#ca5010" }, { name: "Red", value: "#e81123" },
  { name: "Crimson", value: "#a4262c" }, { name: "Magenta", value: "#c239b3" }, { name: "Purple", value: "#8764b8" },
  { name: "Dark purple", value: "#5c2d91" }, { name: "Slate", value: "#69797e" }, { name: "Charcoal", value: "#4c4a48" },
];

function contactEmail(contact: Contact) { return contact.emailAddresses.find((email) => email.address)?.address ?? "No email address"; }
function contactPhone(contact: Contact) { return contact.mobilePhone ?? contact.businessPhones[0] ?? contact.homePhones[0] ?? "No phone number"; }

const contactColumns: ColDef<Contact>[] = [
  { field: "displayName", headerName: "Name", width: 220, valueFormatter: ({ value }) => value ?? "—" },
  { field: "companyName", headerName: "Company", width: 190, valueFormatter: ({ value }) => value ?? "—" },
  { field: "jobTitle", headerName: "Title", width: 190, valueFormatter: ({ value }) => value ?? "—" },
  { colId: "email", headerName: "Email", width: 260, valueGetter: ({ data }) => data ? contactEmail(data) : "—" },
  { colId: "phone", headerName: "Phone", width: 165, valueGetter: ({ data }) => data ? contactPhone(data) : "—" },
];

function createContactGridTheme(accentColor: string) {
  return themeQuartz.withParams({
    accentColor, backgroundColor: "#0d1117", borderColor: "#3a4049", cellTextColor: "#d5d8dc", fontFamily: "Manrope",
    fontSize: 13, headerBackgroundColor: "#15181d", headerTextColor: "#aeb4bc", headerFontWeight: 500,
    rowBorder: { color: "#2d3036" }, wrapperBorder: false,
  });
}

function ContactsApp() {
  const { markUnauthenticated } = useAuth();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tabs, setTabs] = useState<ContactTab[]>([{ id: "list", view: "list" }]);
  const [activeTabId, setActiveTabId] = useState("list");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accentColor, setAccentColor] = useState("#8f8f8f");
  const [sidebarWidth, setSidebarWidth] = useState(228);
  const [settingsWidth, setSettingsWidth] = useState(280);
  const [settingsReady, setSettingsReady] = useState(false);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const activeView = activeTab.view;
  const contactGridTheme = useMemo(() => createContactGridTheme(accentColor), [accentColor]);

  function openView(view: View) {
    const existing = tabs.find((tab) => tab.view === view);
    if (existing) setActiveTabId(existing.id);
    else {
      const tab = { id: `${view}-${Date.now()}`, view };
      setTabs((current) => [...current, tab]);
      setActiveTabId(tab.id);
    }
  }

  function closeTab(tabId: string) {
    if (tabs.length === 1) return;
    const index = tabs.findIndex((tab) => tab.id === tabId);
    const remaining = tabs.filter((tab) => tab.id !== tabId);
    setTabs(remaining);
    if (activeTabId === tabId) setActiveTabId(remaining[Math.max(0, index - 1)].id);
  }

  useEffect(() => {
    setLoading(true);
    fetchContacts().then(setContacts).catch((caughtError) => {
      if (caughtError.message === "UNAUTHENTICATED") markUnauthenticated();
      else setError(caughtError.message);
    }).finally(() => setLoading(false));
  }, [markUnauthenticated]);

  useEffect(() => {
    fetchSettings().then((settings) => {
      setAccentColor(settings.accentColor); setSidebarWidth(settings.leftSidebarWidth);
      setSettingsWidth(settings.settingsSidebarWidth); setSettingsReady(true);
    }).catch((caughtError) => console.error("Unable to load user settings", caughtError));
  }, []);

  useEffect(() => {
    if (!settingsReady) return;
    const timeout = window.setTimeout(() => {
      saveSettings({ accentColor, leftSidebarWidth: sidebarWidth, settingsSidebarWidth: settingsWidth })
        .catch((caughtError) => console.error("Unable to save user settings", caughtError));
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [accentColor, settingsReady, settingsWidth, sidebarWidth]);

  if (!settingsReady) return <div className="contacts-startup" role="status">Loading contacts…</div>;

  const activities: ActivityItem[] = [
    { id: "list", label: "List view", icon: <List /> }, { id: "cards", label: "Cards view", icon: <LayoutGrid /> },
  ];
  const bottomActivities: ActivityItem[] = [
    { id: "account", label: "Account", icon: <UserRound /> }, { id: "settings", label: "Settings", icon: <Settings /> },
  ];
  const workbenchTabs: WorkbenchTab[] = tabs.map((tab) => ({
    id: tab.id, label: viewDetails[tab.view].label, icon: viewDetails[tab.view].icon, closeable: tabs.length > 1,
    content: <ContactView view={tab.view} contacts={contacts} loading={loading} error={error} gridTheme={contactGridTheme} />,
  }));

  function selectActivity(id: string) {
    if (id === "list" || id === "cards") openView(id);
    else if (id === "settings") setSettingsOpen((open) => !open);
  }

  return (
    <StandardLayout
      className="better-contacts-layout" ariaLabel="Better Contacts" logo={<ContactIcon />} logoLabel="Better Contacts home"
      activities={activities} bottomActivities={bottomActivities} activeActivityId={settingsOpen ? "settings" : activeView}
      onActivityChange={selectActivity} leftSidebar={<ContactsSidebar contactCount={contacts.length} />}
      leftSidebarWidth={sidebarWidth} onLeftSidebarWidthChange={setSidebarWidth} tabs={workbenchTabs} activeTabId={activeTabId}
      onTabChange={setActiveTabId} onTabClose={closeTab}
      tabActions={<><button type="button" aria-label="More actions" title="More actions"><MoreHorizontal size={18} /></button>
        <button type="button" aria-label="Filter contacts" title="Filter contacts"><SlidersHorizontal size={17} /></button>
        <button type="button" aria-label="New contact" title="New contact"><Plus size={18} /></button></>}
      editorToolbar={<div className="contacts-search"><Search size={15} /><span>Search contacts</span></div>}
      rightSidebar={<SettingsSidebar accentColor={accentColor} onAccentColorChange={setAccentColor} />}
      rightSidebarOpen={settingsOpen} rightSidebarWidth={settingsWidth} onRightSidebarWidthChange={setSettingsWidth}
      accentColor={accentColor} theme="dark" minSidebarWidth={180} maxSidebarWidth={440}
      statusLeftAlignment="editor"
      statusLeft={[{ id: "contacts", content: loading ? "Loading contacts…" : `${contacts.length} contacts` }]}
    />
  );
}

function ContactsSidebar({ contactCount }: { contactCount: number }) {
  return <Sidebar title="Contacts"><div className="contacts-sidebar-list">
    <button className="contacts-side-item selected" type="button"><UserRound size={16} /> All contacts <span>{contactCount}</span></button>
    <div className="contacts-side-section">Filters</div>
    <button className="contacts-side-item" type="button">Recently added</button>
    <button className="contacts-side-item" type="button">Has email</button>
    <button className="contacts-side-item" type="button">Has phone</button>
  </div></Sidebar>;
}

function ContactView({ view, contacts, loading, error, gridTheme }: { view: View; contacts: Contact[]; loading: boolean; error: string | null; gridTheme: ReturnType<typeof createContactGridTheme> }) {
  return <section className={`contacts-view${view === "list" ? " contacts-view-list" : ""}`}>
    {loading ? <div className="contacts-notice">Loading contacts…</div> : error ? <div className="contacts-notice error">{error}</div> : view === "list" ?
      <div className="contacts-grid-shell"><AgGridReact className="contact-grid" columnDefs={contactColumns} defaultColDef={{ resizable: true, sortable: true, minWidth: 100 }} rowData={contacts} theme={gridTheme} /></div> :
      <div className="contact-card-grid">{contacts.map((contact) => <article className="contact-card" key={contact.id}>
        <div className="contact-avatar">{contact.displayName?.slice(0, 1) ?? "?"}</div><div className="contact-card-main"><h2>{contact.displayName ?? "Unnamed contact"}</h2>
          <p>{contact.jobTitle ?? "No title"}</p><p className="company">{contact.companyName ?? "No company"}</p><div className="contact-card-details"><span>{contactEmail(contact)}</span><span>{contactPhone(contact)}</span></div></div>
        <button type="button" className="contact-card-menu" aria-label={`More actions for ${contact.displayName ?? "contact"}`}><MoreHorizontal size={18} /></button></article>)}
        {!contacts.length && <div className="contacts-notice">No contacts found.</div>}</div>}
  </section>;
}

function SettingsSidebar({ accentColor, onAccentColorChange }: { accentColor: string; onAccentColorChange: (color: string) => void }) {
  function swatches(colors: typeof macAccentColors, platform: "apple" | "windows") {
    return colors.map((color) => <button className={accentColor.toLowerCase() === color.value ? "accent-swatch selected" : "accent-swatch"} key={color.value} type="button"
      style={{ "--swatch-color": color.value } as CSSProperties} onClick={() => onAccentColorChange(color.value)} aria-label={`${color.name} accent`} aria-pressed={accentColor.toLowerCase() === color.value} title={color.name}>
      <img className="swatch-platform-icon" src={`/${platform}-icon.svg`} alt="" /></button>);
  }
  return <Sidebar title="Settings"><div className="contacts-settings"><div className="contacts-setting-label">Accent color</div>
    <div className="accent-picker" role="group" aria-label="Accent color"><div className="accent-group" aria-label="macOS colors">{swatches(macAccentColors, "apple")}</div>
      <div className="accent-group" aria-label="Windows colors">{swatches(windowsAccentColors, "windows")}</div>
      <label className="accent-swatch custom-swatch" title="Custom accent color" aria-label="Custom accent color"><span style={{ backgroundColor: accentColor }} /><input type="color" value={accentColor} onChange={(event) => onAccentColorChange(event.target.value)} /></label>
    </div></div></Sidebar>;
}

function App() {
  return <AuthProvider><AuthGate appName="Better Contacts" headline="People, organized." loadingLabel="Loading contacts" logo={<ContactIcon size={30} strokeWidth={1.6} />}><ContactsApp /></AuthGate></AuthProvider>;
}

export default App;
