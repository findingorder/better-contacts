import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import {
  Contact as ContactIcon,
  LayoutGrid,
  List,
  MoreHorizontal,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import { AllCommunityModule, ModuleRegistry, themeQuartz, type ColDef } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { fetchAuthStatus, fetchContacts, fetchSettings, loginUrl, saveSettings, type Contact } from "./api";

ModuleRegistry.registerModules([AllCommunityModule]);

type View = "list" | "cards";
type Tab = { id: string; view: View };

const viewDetails: Record<View, { label: string; description: string }> = {
  list: { label: "List", description: "Browse every contact" },
  cards: { label: "Cards", description: "Scan people at a glance" },
};

const macAccentColors = [
  { name: "Blue", value: "#0078d4" },
  { name: "Purple", value: "#af52de" },
  { name: "Pink", value: "#ff2d55" },
  { name: "Red", value: "#ff3b30" },
  { name: "Orange", value: "#ff9500" },
  { name: "Yellow", value: "#ffcc00" },
  { name: "Green", value: "#34c759" },
  { name: "Graphite", value: "#8e8e93" },
];

const windowsAccentColors = [
  { name: "Blue", value: "#0078d4" },
  { name: "Steel blue", value: "#106ebe" },
  { name: "Cobalt", value: "#005a9e" },
  { name: "Teal", value: "#00b7c3" },
  { name: "Seafoam", value: "#00b294" },
  { name: "Green", value: "#107c10" },
  { name: "Lime", value: "#7fba00" },
  { name: "Yellow", value: "#ffb900" },
  { name: "Gold", value: "#ff8c00" },
  { name: "Orange", value: "#d83b01" },
  { name: "Rust", value: "#ca5010" },
  { name: "Red", value: "#e81123" },
  { name: "Crimson", value: "#a4262c" },
  { name: "Magenta", value: "#c239b3" },
  { name: "Purple", value: "#8764b8" },
  { name: "Dark purple", value: "#5c2d91" },
  { name: "Slate", value: "#69797e" },
  { name: "Charcoal", value: "#4c4a48" },
];

function contactEmail(contact: Contact) {
  return contact.emailAddresses.find((email) => email.address)?.address ?? "No email address";
}

function contactPhone(contact: Contact) {
  return contact.mobilePhone ?? contact.businessPhones[0] ?? contact.homePhones[0] ?? "No phone number";
}

const contactColumns: ColDef<Contact>[] = [
  { field: "displayName", headerName: "Name", width: 220, valueFormatter: ({ value }) => value ?? "—" },
  { field: "companyName", headerName: "Company", width: 190, valueFormatter: ({ value }) => value ?? "—" },
  { field: "jobTitle", headerName: "Title", width: 190, valueFormatter: ({ value }) => value ?? "—" },
  { colId: "email", headerName: "Email", width: 260, valueGetter: ({ data }) => data ? contactEmail(data) : "—" },
  { colId: "phone", headerName: "Phone", width: 165, valueGetter: ({ data }) => data ? contactPhone(data) : "—" },
];

function createContactGridTheme(accentColor: string) {
  return themeQuartz.withParams({
  accentColor,
  backgroundColor: "#1f2126",
  borderColor: "#30333a",
  cellTextColor: "#d5d8dc",
  fontFamily: "Manrope",
  fontSize: 13,
  headerBackgroundColor: "#25272d",
  headerTextColor: "#aeb4bc",
  headerFontWeight: 500,
  rowBorder: { color: "#2d3036" },
  wrapperBorder: false,
  });
}

function App() {
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>([{ id: "list", view: "list" }]);
  const [activeTabId, setActiveTabId] = useState("list");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accentColor, setAccentColor] = useState("#dfc269");
  const [sidebarWidth, setSidebarWidth] = useState(228);
  const [settingsWidth, setSettingsWidth] = useState(280);
  const [settingsReady, setSettingsReady] = useState(false);
  const sidebarResizeStart = useRef<{ startX: number; startWidth: number } | null>(null);

  function beginSidebarResize(event: ReactMouseEvent<HTMLDivElement>, side: "left" | "right") {
    event.preventDefault();
    const startWidth = side === "left" ? sidebarWidth : settingsWidth;
    sidebarResizeStart.current = { startX: event.clientX, startWidth };

    const resizeSidebar = (moveEvent: MouseEvent) => {
      const resize = sidebarResizeStart.current;
      if (!resize) return;
      const width = Math.min(440, Math.max(180, resize.startWidth + (side === "left" ? moveEvent.clientX - resize.startX : resize.startX - moveEvent.clientX)));
      if (side === "left") setSidebarWidth(width);
      else setSettingsWidth(width);
    };
    const stopResizing = () => {
      sidebarResizeStart.current = null;
      document.removeEventListener("mousemove", resizeSidebar);
      document.removeEventListener("mouseup", stopResizing);
    };

    document.addEventListener("mousemove", resizeSidebar);
    document.addEventListener("mouseup", stopResizing);
  }

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const activeView = activeTab.view;
  const contactGridTheme = useMemo(() => createContactGridTheme(accentColor), [accentColor]);

  function openView(view: View) {
    const existingTab = tabs.find((tab) => tab.view === view);
    if (existingTab) {
      setActiveTabId(existingTab.id);
    } else {
      const newTab = { id: `${view}-${Date.now()}`, view };
      setTabs((currentTabs) => [...currentTabs, newTab]);
      setActiveTabId(newTab.id);
    }
  }

  function closeTab(tabId: string) {
    if (tabs.length === 1) return;
    const closingIndex = tabs.findIndex((tab) => tab.id === tabId);
    const remainingTabs = tabs.filter((tab) => tab.id !== tabId);
    setTabs(remainingTabs);
    if (tabId === activeTabId) setActiveTabId(remainingTabs[Math.max(0, closingIndex - 1)].id);
  }

  useEffect(() => {
    fetchAuthStatus()
      .then((status) => setLoggedIn(status.loggedIn))
      .catch(() => setLoggedIn(false));
  }, []);

  useEffect(() => {
    if (!loggedIn) return;
    setLoading(true);
    fetchContacts()
      .then(setContacts)
      .catch((err) => {
        if (err.message === "UNAUTHENTICATED") setLoggedIn(false);
        else setError(err.message);
      })
      .finally(() => setLoading(false));
  }, [loggedIn]);

  useEffect(() => {
    if (!loggedIn) return;
    fetchSettings()
      .then((settings) => {
        setAccentColor(settings.accentColor);
        setSidebarWidth(settings.leftSidebarWidth);
        setSettingsWidth(settings.settingsSidebarWidth);
        setSettingsReady(true);
      })
      .catch((err) => console.error("Unable to load user settings", err));
  }, [loggedIn]);

  useEffect(() => {
    if (!settingsReady) return;
    const timeout = window.setTimeout(() => {
      saveSettings({
        accentColor,
        leftSidebarWidth: sidebarWidth,
        settingsSidebarWidth: settingsWidth,
      }).catch((err) => console.error("Unable to save user settings", err));
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [accentColor, settingsReady, settingsWidth, sidebarWidth]);

  if (loggedIn === null) {
    return (
      <div className="auth-screen">
        <div className="auth-loading">Loading contacts</div>
      </div>
    );
  }

  if (!loggedIn) {
    return (
      <div className="auth-screen">
        <main className="sign-in-panel">
          <ContactIcon size={30} strokeWidth={1.6} />
          <div>
            <p className="eyebrow">Better Contacts</p>
            <h1>People, organized.</h1>
          </div>
          <a href={loginUrl()} className="sign-in-button">
            Sign in with Microsoft
          </a>
        </main>
      </div>
    );
  }

  return (
    <div className={settingsOpen ? "workbench settings-open" : "workbench"} style={{ "--accent": accentColor } as CSSProperties}>
      <aside className="activity-bar" aria-label="Primary navigation">
        <button className="activity-logo" type="button" aria-label="Contacts home"><ContactIcon size={23} /></button>
        <nav>
          <button type="button" className={activeView === "list" ? "active" : ""} onClick={() => openView("list")} aria-label="List view" title="List">
            <List size={24} />
          </button>
          <button type="button" className={activeView === "cards" ? "active" : ""} onClick={() => openView("cards")} aria-label="Cards view" title="Cards">
            <LayoutGrid size={23} />
          </button>
        </nav>
        <button className={settingsOpen ? "activity-settings active" : "activity-settings"} type="button" onClick={() => setSettingsOpen((open) => !open)} aria-label="Settings" title="Settings"><Settings size={21} /></button>
        <button className="activity-user" type="button" aria-label="Account" title="Account"><UserRound size={21} /></button>
      </aside>

      <aside className="side-panel" style={{ width: sidebarWidth }}>
        <button className="side-item selected" type="button"><UserRound size={17} /> All contacts <span>{contacts.length}</span></button>
        <div className="side-section">FILTERS</div>
        <button className="side-item" type="button">Recently added</button>
        <button className="side-item" type="button">Has email</button>
        <button className="side-item" type="button">Has phone</button>
        <div className="sidebar-resizer" onMouseDown={(event) => beginSidebarResize(event, "left")} role="separator" aria-label="Resize sidebar" aria-orientation="vertical" />
      </aside>

      <main className="main-area">
        <div className="editor-tabs">
          {tabs.map((tab) => (
            <div className={tab.id === activeTabId ? "editor-tab active" : "editor-tab"} key={tab.id} onClick={() => setActiveTabId(tab.id)}>
              <span>{viewDetails[tab.view].label}</span>
              {tabs.length > 1 && <button type="button" onClick={(event) => { event.stopPropagation(); closeTab(tab.id); }} aria-label={`Close ${viewDetails[tab.view].label} view`}>×</button>}
            </div>
          ))}
        </div>
        <div className="tab-panel">
          <section className={`content ${activeView === "list" ? "content-list" : ""}`}>
            <div className="content-toolbar">
              <div className="toolbar-search"><Search size={15} /><span>Search contacts</span></div>
              <div className="toolbar-actions">
                <button type="button" className="icon-button" aria-label="Filter contacts" title="Filter contacts"><SlidersHorizontal size={17} /></button>
                <button type="button" className="icon-button" aria-label="More actions" title="More actions"><MoreHorizontal size={18} /></button>
                <button type="button" className="new-contact"><Plus size={17} /> New contact</button>
              </div>
            </div>

          {loading ? (
            <div className="notice">Loading contacts...</div>
          ) : error ? (
            <div className="notice error">{error}</div>
          ) : activeView === "list" ? (
            <div className="list-shell">
              <AgGridReact
                className="contact-grid"
                columnDefs={contactColumns}
                defaultColDef={{ resizable: true, sortable: true, minWidth: 100 }}
                rowData={contacts}
                theme={contactGridTheme}
              />
              <div className="list-footer"><span>{contacts.length} contacts</span><span><PanelLeftClose size={14} /> Sidebar visible</span></div>
            </div>
          ) : (
            <div className="card-grid">
              {contacts.map((contact) => (
                <article className="contact-card" key={contact.id}>
                  <div className="card-avatar">{contact.displayName?.slice(0, 1) ?? "?"}</div>
                  <div className="card-main">
                    <h2>{contact.displayName ?? "Unnamed contact"}</h2>
                    <p className="card-title">{contact.jobTitle ?? "No title"}</p>
                    <p className="card-company">{contact.companyName ?? "No company"}</p>
                    <div className="card-details"><span>{contactEmail(contact)}</span><span>{contactPhone(contact)}</span></div>
                  </div>
                  <button type="button" className="card-menu" aria-label={`More actions for ${contact.displayName ?? "contact"}`}><MoreHorizontal size={18} /></button>
                </article>
              ))}
              {!contacts.length && <div className="notice">No contacts found.</div>}
            </div>
          )}
          </section>
        </div>
      </main>

      {settingsOpen && <aside className="settings-sidebar" style={{ width: settingsWidth }}>
        <div className="settings-resizer" onMouseDown={(event) => beginSidebarResize(event, "right")} role="separator" aria-label="Resize settings sidebar" aria-orientation="vertical" />
        <div className="settings-heading">Settings</div>
        <div className="setting-row">
          <span>Accent color</span>
          <div className="accent-picker" role="group" aria-label="Accent color">
            <div className="accent-group" aria-label="macOS colors">
            {macAccentColors.map((color) => (
              <button
                className={accentColor.toLowerCase() === color.value ? "accent-swatch selected" : "accent-swatch"}
                key={color.value}
                type="button"
                style={{ "--swatch-color": color.value } as CSSProperties}
                onClick={() => setAccentColor(color.value)}
                aria-label={`${color.name} accent`}
                aria-pressed={accentColor.toLowerCase() === color.value}
                title={color.name}
              ><img className="swatch-platform-icon" src="/apple-icon.svg" alt="" /></button>
            ))}
            </div>
            <div className="accent-group" aria-label="Windows colors">
            {windowsAccentColors.map((color) => (
              <button
                className={accentColor.toLowerCase() === color.value ? "accent-swatch selected" : "accent-swatch"}
                key={color.value}
                type="button"
                style={{ "--swatch-color": color.value } as CSSProperties}
                onClick={() => setAccentColor(color.value)}
                aria-label={`${color.name} accent`}
                aria-pressed={accentColor.toLowerCase() === color.value}
                title={color.name}
              ><img className="swatch-platform-icon" src="/windows-icon.svg" alt="" /></button>
            ))}
            </div>
            <label className="accent-swatch custom-swatch" title="Custom accent color" aria-label="Custom accent color">
              <span style={{ backgroundColor: accentColor }} />
              <input id="accent-color" type="color" value={accentColor} onChange={(event) => setAccentColor(event.target.value)} />
            </label>
          </div>
        </div>
      </aside>}
    </div>
  );
}

export default App;
