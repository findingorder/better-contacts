import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronDown, Contact as ContactIcon, EllipsisVertical, LayoutGrid, Link2, List, MoreHorizontal, Palette, Plus, RotateCcw, Search, Settings, SlidersHorizontal, UserRound } from "lucide-react";
import { AllCommunityModule, ModuleRegistry, type ColDef, type GridApi } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { Sidebar, StandardLayout, ThemeToggle, themeForMode, useThemeFamilyPreference, useThemePreference, type ActivityItem, type ThemeFamily, type ThemeMode, type WorkbenchTab } from "@finding-order/standard-layout";
import { AuthGate, AuthProvider, useAuth } from "@finding-order/standard-layout/auth/client";
import "@finding-order/standard-layout/style.css";
import { fetchContacts, fetchSettings, saveSettings, type Contact } from "./api";
import { betterContactsThemeFamilies, createTableLinkedThemeFamily, isTableLinkedTheme, tableLinkedThemeIds } from "./themes";
import { defaultTablePreferences, resolveTablePalette, resolveTableTheme, tableThemeFamilies, type FOTableOverrides, type FOTablePreferences } from "./tableThemes";

ModuleRegistry.registerModules([AllCommunityModule]);

type View = "list" | "cards";
type AppTab = { id: string; kind: "contacts"; view: View } | { id: "settings"; kind: "settings" };
type ContactIndexField = "firstName" | "lastName" | "company";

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

function displayValue(value: unknown) { return typeof value === "string" ? value.trim() : value == null ? "" : String(value); }
function contactEmail(contact: Contact) { return displayValue(contact.emailAddresses.find((email) => email.address?.trim())?.address); }
function contactPhone(contact: Contact) { return displayValue([contact.mobilePhone, ...contact.businessPhones, ...contact.homePhones].find((phone) => phone?.trim())); }
function contactIndexValue(contact: Contact, field: ContactIndexField) {
  const displayNameParts = displayValue(contact.displayName).split(/\s+/).filter(Boolean);
  return displayValue(field === "firstName" ? contact.givenName || displayNameParts[0]
    : field === "lastName" ? contact.surname || displayNameParts.at(-1)
    : contact.companyName);
}

function contactColumns(indexField: ContactIndexField): ColDef<Contact>[] { return [
  { field: "displayName", headerName: "Name", width: 220, valueFormatter: ({ value }) => displayValue(value), comparator: (_left, _right, leftNode, rightNode) => contactIndexValue(leftNode.data!, indexField).localeCompare(contactIndexValue(rightNode.data!, indexField), undefined, { sensitivity: "base" }) },
  { field: "companyName", headerName: "Company", width: 190, valueFormatter: ({ value }) => displayValue(value) },
  { field: "jobTitle", headerName: "Title", width: 190, valueFormatter: ({ value }) => displayValue(value) },
  { colId: "email", headerName: "Email", width: 260, valueGetter: ({ data }) => data ? contactEmail(data) : "" },
  { colId: "phone", headerName: "Phone", width: 165, valueGetter: ({ data }) => data ? contactPhone(data) : "" },
]; }

const tablePreviewColumns: ColDef[] = [
  { field: "name", headerName: "Name", flex: 1.2, minWidth: 90 },
  { field: "company", headerName: "Company", flex: 1, minWidth: 80 },
  { field: "email", headerName: "Email", flex: 1.4, minWidth: 130 },
];

const tablePreviewRows = [
  { name: "Grace Hopper", company: "Navy", email: "grace@debugging.moth" },
  { name: "Donald Knuth", company: "Stanford", email: "donald@artof.programming" },
  { name: "Ada Lovelace", company: "Analytical", email: "ada@poetical.science" },
  { name: "Alan Turing", company: "Bletchley", email: "alan@enigma.codes" },
];

const contactIndexLetters = ["#", ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index))];
const contactIndexFields: readonly { id: ContactIndexField; label: string }[] = [
  { id: "firstName", label: "First name" }, { id: "lastName", label: "Last name" }, { id: "company", label: "Company" },
];

function ContactsApp({ mode, themeFamily, onModeChange, onThemeFamilyChange }: {
  mode: ThemeMode;
  themeFamily: ThemeFamily;
  onModeChange: (mode: ThemeMode) => void;
  onThemeFamilyChange: (familyId: string) => void;
}) {
  const { markUnauthenticated } = useAuth();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tabs, setTabs] = useState<AppTab[]>([{ id: "list", kind: "contacts", view: "list" }]);
  const [activeTabId, setActiveTabId] = useState("list");
  const [accentColor, setAccentColor] = useState("#8f8f8f");
  const [sidebarWidth, setSidebarWidth] = useState(228);
  const [tablePreferences, setTablePreferences] = useState<FOTablePreferences>(defaultTablePreferences);
  const [settingsReady, setSettingsReady] = useState(false);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const activeView = activeTab.kind === "contacts" ? activeTab.view : null;
  const contactGridTheme = useMemo(() => resolveTableTheme(tablePreferences, mode, accentColor), [accentColor, mode, tablePreferences]);
  const contactTablePalette = useMemo(() => resolveTablePalette(tablePreferences, mode, accentColor), [accentColor, mode, tablePreferences]);
  const effectiveThemeFamily = useMemo(() => isTableLinkedTheme(themeFamily.id)
    ? createTableLinkedThemeFamily(themeFamily.id, tablePreferences, accentColor)
    : themeFamily, [accentColor, tablePreferences, themeFamily]);
  const effectiveTheme = themeForMode(effectiveThemeFamily, mode);

  useEffect(() => {
    const linkedTableFamilyId = tableLinkedThemeIds[themeFamily.id];
    if (!linkedTableFamilyId) return;
    setTablePreferences((current) => {
      if (current.themeFamilyId === linkedTableFamilyId) return current;
      const linkedTableFamily = tableThemeFamilies.find((family) => family.id === linkedTableFamilyId);
      return {
        ...current,
        themeFamilyId: linkedTableFamilyId,
        overrides: { ...current.overrides, customColor: linkedTableFamily?.defaultColor ?? current.overrides.customColor, temperature: linkedTableFamily?.defaultTemperature ?? current.overrides.temperature },
      };
    });
  }, [themeFamily.id]);

  function changeThemeFamily(themeFamilyId: string) {
    const linkedTableFamilyId = tableLinkedThemeIds[themeFamilyId];
    if (linkedTableFamilyId && tablePreferences.themeFamilyId !== linkedTableFamilyId) {
      const linkedTableFamily = tableThemeFamilies.find((family) => family.id === linkedTableFamilyId);
      setTablePreferences((current) => ({
        ...current,
        themeFamilyId: linkedTableFamilyId,
        overrides: { ...current.overrides, customColor: linkedTableFamily?.defaultColor ?? current.overrides.customColor, temperature: linkedTableFamily?.defaultTemperature ?? current.overrides.temperature },
      }));
    }
    onThemeFamilyChange(themeFamilyId);
  }

  function openView(view: View) {
    const existing = tabs.find((tab) => tab.kind === "contacts" && tab.view === view);
    if (existing) setActiveTabId(existing.id);
    else {
      const tab = { id: `${view}-${Date.now()}`, kind: "contacts" as const, view };
      setTabs((current) => [...current, tab]);
      setActiveTabId(tab.id);
    }
  }

  function openSettings() {
    if (!tabs.some((tab) => tab.kind === "settings")) setTabs((current) => [...current, { id: "settings", kind: "settings" }]);
    setActiveTabId("settings");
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
      setTablePreferences({
        themeFamilyId: settings.tableThemeFamilyId,
        overrides: {
          density: settings.tableDensity, rowHeight: settings.tableRowHeight, headerHeight: settings.tableHeaderHeight,
          fontSize: settings.tableFontSize, showRowBorders: settings.tableShowRowBorders,
          showColumnBorders: settings.tableShowColumnBorders, stripedRows: settings.tableStripedRows,
          useAccentColor: settings.tableUseAccentColor, customColor: settings.tableCustomColor, temperature: settings.tableTemperature,
        },
      });
      setSettingsReady(true);
    }).catch((caughtError) => console.error("Unable to load user settings", caughtError));
  }, []);

  useEffect(() => {
    if (!settingsReady) return;
    const timeout = window.setTimeout(() => {
      saveSettings({
        accentColor, leftSidebarWidth: sidebarWidth, tableThemeFamilyId: tablePreferences.themeFamilyId,
        tableDensity: tablePreferences.overrides.density, tableRowHeight: tablePreferences.overrides.rowHeight,
        tableHeaderHeight: tablePreferences.overrides.headerHeight, tableFontSize: tablePreferences.overrides.fontSize,
        tableShowRowBorders: tablePreferences.overrides.showRowBorders,
        tableShowColumnBorders: tablePreferences.overrides.showColumnBorders,
        tableStripedRows: tablePreferences.overrides.stripedRows,
        tableUseAccentColor: tablePreferences.overrides.useAccentColor,
        tableCustomColor: tablePreferences.overrides.customColor,
        tableTemperature: tablePreferences.overrides.temperature,
      })
        .catch((caughtError) => console.error("Unable to save user settings", caughtError));
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [accentColor, settingsReady, sidebarWidth, tablePreferences]);

  if (!settingsReady) return <div className={`contacts-startup ${mode}`} role="status">Loading contacts…</div>;

  const activities: ActivityItem[] = [
    { id: "list", label: "List view", icon: <List /> }, { id: "cards", label: "Cards view", icon: <LayoutGrid /> },
  ];
  const bottomActivities: ActivityItem[] = [
    { id: "account", label: "Account", icon: <UserRound /> }, { id: "settings", label: "Settings", icon: <Settings /> },
  ];
  const workbenchTabs: WorkbenchTab[] = tabs.map((tab) => tab.kind === "settings" ? {
    id: tab.id, label: "Settings", icon: <Settings />, closeable: tabs.length > 1,
    content: <SettingsView mode={mode} accentColor={accentColor} onAccentColorChange={setAccentColor} themeFamilies={betterContactsThemeFamilies} selectedThemeFamilyId={themeFamily.id} onThemeFamilyChange={changeThemeFamily} tablePreferences={tablePreferences} onTablePreferencesChange={setTablePreferences} />,
  } : {
    id: tab.id, label: viewDetails[tab.view].label, icon: viewDetails[tab.view].icon, closeable: tabs.length > 1,
    content: <ContactView view={tab.view} contacts={contacts} loading={loading} error={error} gridTheme={contactGridTheme} tableBackground={contactTablePalette.background} />,
  });

  function selectActivity(id: string) {
    if (id === "list" || id === "cards") openView(id);
    else if (id === "settings") openSettings();
  }

  return (
    <StandardLayout
      className="better-contacts-layout" ariaLabel="Better Contacts" logo={<ContactIcon />} logoLabel="Better Contacts home"
      activities={activities} bottomActivities={bottomActivities} activeActivityId={activeTab.kind === "settings" ? "settings" : activeView ?? "list"}
      onActivityChange={selectActivity} leftSidebar={activeTab.kind === "settings" ? <SettingsNavigation /> : <ContactsSidebar contactCount={contacts.length} />}
      leftSidebarWidth={sidebarWidth} onLeftSidebarWidthChange={setSidebarWidth} tabs={workbenchTabs} activeTabId={activeTabId}
      onTabChange={setActiveTabId} onTabClose={closeTab}
      tabActions={activeTab.kind === "contacts" ? <><button type="button" aria-label="Filter contacts" title="Filter contacts"><SlidersHorizontal size={17} /></button>
        <button type="button" aria-label="More actions" title="More actions"><MoreHorizontal size={18} /></button></> : undefined}
      editorToolbar={activeTab.kind === "contacts" ? <ContactsToolbar selectedRowColor={contactTablePalette.selectedBackground} /> : undefined}
      accentColor={accentColor} theme={effectiveTheme} minSidebarWidth={180} maxSidebarWidth={440}
      style={isTableLinkedTheme(themeFamily.id) ? { "--fo-canvas": effectiveTheme.colors?.["activityBar.background"] } as CSSProperties : undefined}
      statusLeftAlignment="editor"
      statusLeft={[{ id: "contacts", content: loading ? "Loading contacts…" : `${contacts.length} contacts` }]}
      statusRight={[{ id: "theme", label: "Color mode", content: <ThemeToggle theme={mode} onThemeChange={onModeChange} /> }]}
    />
  );
}

function ContactsToolbar({ selectedRowColor }: { selectedRowColor: string }) {
  return <><button className="contacts-new-button" style={{ "--contacts-selected-row": selectedRowColor } as CSSProperties} type="button" title="New contact" aria-label="New contact"><span className="contacts-new-icon"><ContactIcon size={17} /><span className="contacts-new-badge"><Plus size={8} strokeWidth={2.5} /></span></span><span>New contact</span></button><ContactsSearch /></>;
}

function ContactsSearch() {
  const minimumWidth = 220;
  const maximumWidth = 720;
  const [width, setWidth] = useState(360);
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  return <div className="contacts-search" style={{ width, maxWidth: "100%" }}>
    <span className="contacts-search-resizer" role="separator" aria-label="Resize contact search" aria-orientation="vertical" aria-valuemin={minimumWidth} aria-valuemax={maximumWidth} aria-valuenow={width} tabIndex={0}
      onPointerDown={(event) => { drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={(event) => { if (drag.current?.pointerId === event.pointerId) setWidth(Math.max(minimumWidth, Math.min(maximumWidth, drag.current.startWidth + drag.current.startX - event.clientX))); }}
      onPointerUp={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setWidth((current) => Math.max(minimumWidth, Math.min(maximumWidth, current + (event.key === "ArrowLeft" ? 20 : -20)))); } }} />
    <Search size={15} /><span>Search contacts</span>
  </div>;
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

function SettingsNavigation() {
  return <Sidebar title="Settings"><nav className="settings-navigation" aria-label="Settings groups"><a className="settings-navigation-link selected" href="#appearance-settings">Appearance</a></nav></Sidebar>;
}

function ContactView({ view, contacts, loading, error, gridTheme, tableBackground }: { view: View; contacts: Contact[]; loading: boolean; error: string | null; gridTheme: ReturnType<typeof resolveTableTheme>; tableBackground: string }) {
  const gridRef = useRef<AgGridReact<Contact>>(null);
  const indexMenuRef = useRef<HTMLDivElement>(null);
  const [indexField, setIndexField] = useState<ContactIndexField>("lastName");
  const [indexMenuOpen, setIndexMenuOpen] = useState(false);
  const indexedContactColumns = useMemo(() => contactColumns(indexField), [indexField]);
  function applyIndexSort(api: GridApi<Contact>, field: ContactIndexField) {
    api.applyColumnState({
      defaultState: { sort: null },
      state: [{ colId: field === "company" ? "companyName" : "displayName", hide: false, sort: "asc" }],
    });
    if (field === "company") window.requestAnimationFrame(() => {
      let firstCompanyRow: number | null = null;
      api.forEachNodeAfterFilterAndSort((node) => {
        if (firstCompanyRow == null && displayValue(node.data?.companyName)) firstCompanyRow = node.rowIndex;
      });
      if (firstCompanyRow != null) api.ensureIndexVisible(firstCompanyRow, "top");
    });
  }
  useEffect(() => {
    if (gridRef.current?.api) applyIndexSort(gridRef.current.api, indexField);
  }, [indexField]);
  useEffect(() => {
    if (!indexMenuOpen) return;
    function closeIndexMenu(event: PointerEvent) {
      if (!indexMenuRef.current?.contains(event.target as Node)) setIndexMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeIndexMenu);
    return () => document.removeEventListener("pointerdown", closeIndexMenu);
  }, [indexMenuOpen]);
  function contactSection(contact: Contact) {
    const firstCharacter = contactIndexValue(contact, indexField).charAt(0).toUpperCase();
    return /^[A-Z]$/.test(firstCharacter) ? firstCharacter : "#";
  }
  function scrollToSection(section: string) {
    const api = gridRef.current?.api;
    if (!api) return;
    let targetRowIndex: number | null = null;
    api.forEachNodeAfterFilterAndSort((node) => {
      if (targetRowIndex == null && node.data && contactSection(node.data) === section) targetRowIndex = node.rowIndex;
    });
    if (targetRowIndex != null) api.ensureIndexVisible(targetRowIndex, "top");
  }
  return <section className={`contacts-view${view === "list" ? " contacts-view-list" : ""}`}>
    {loading ? <div className="contacts-notice">Loading contacts…</div> : error ? <div className="contacts-notice error">{error}</div> : view === "list" ?
      <div className="contacts-grid-shell"><AgGridReact ref={gridRef} className="contact-grid" columnDefs={indexedContactColumns} defaultColDef={{ resizable: true, sortable: true, minWidth: 100 }} rowData={contacts} theme={gridTheme} cellSelection={false} suppressCellFocus rowSelection={{ mode: "singleRow", checkboxes: false, enableClickSelection: true }} onGridReady={(event) => applyIndexSort(event.api, indexField)} /><nav className="contacts-letter-index" style={{ "--contacts-table-background": tableBackground } as CSSProperties} aria-label="Contact alphabet index"><div className="contacts-index-menu" ref={indexMenuRef}><button className="contacts-index-menu-trigger" type="button" title="Choose index field" aria-label="Choose alphabet index field" aria-haspopup="menu" aria-expanded={indexMenuOpen} onClick={() => setIndexMenuOpen((current) => !current)}><EllipsisVertical size={15} /></button>{indexMenuOpen && <div className="contacts-index-menu-popup" role="menu">{contactIndexFields.map((field) => <button type="button" role="menuitemradio" aria-checked={field.id === indexField} key={field.id} onClick={() => { setIndexField(field.id); setIndexMenuOpen(false); }}><span>{field.id === indexField && <Check size={12} />}</span>{field.label}</button>)}</div>}</div><div className="contacts-letter-buttons">{contactIndexLetters.map((letter) => <button type="button" key={letter} onClick={() => scrollToSection(letter)} aria-label={`Scroll to contacts beginning with ${letter}`}>{letter}</button>)}</div></nav></div> :
      <div className="contact-card-grid">{contacts.map((contact) => <article className="contact-card" key={contact.id}>
        <div className="contact-avatar">{contact.displayName?.slice(0, 1) ?? "?"}</div><div className="contact-card-main"><h2>{contact.displayName ?? "Unnamed contact"}</h2>
          <p>{contact.jobTitle ?? "No title"}</p><p className="company">{contact.companyName ?? "No company"}</p><div className="contact-card-details"><span>{contactEmail(contact)}</span><span>{contactPhone(contact)}</span></div></div>
        <button type="button" className="contact-card-menu" aria-label={`More actions for ${contact.displayName ?? "contact"}`}><MoreHorizontal size={18} /></button></article>)}
        {!contacts.length && <div className="contacts-notice">No contacts found.</div>}</div>}
  </section>;
}

function ThemeFamilySelect({ families, value, onChange }: { families: readonly ThemeFamily[]; value: string; onChange: (familyId: string) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = families.find((family) => family.id === value) ?? families[0];
  const sortedFamilies = useMemo(() => [...families].sort((left, right) => {
    const leftStartsWithNumber = /^\d/.test(left.name);
    const rightStartsWithNumber = /^\d/.test(right.name);
    if (leftStartsWithNumber !== rightStartsWithNumber) return leftStartsWithNumber ? -1 : 1;
    return left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" });
  }), [families]);
  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);
  return <div className="theme-family-select" ref={rootRef}>
    <button className="theme-family-select-trigger" type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
      <span>{selected.name}{isTableLinkedTheme(selected.id) && <Link2 size={13} aria-hidden="true" />}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div className="theme-family-select-menu" role="listbox" aria-label="Color theme">
      {sortedFamilies.map((family) => <button key={family.id} type="button" role="option" aria-selected={family.id === selected.id} onClick={() => { onChange(family.id); setOpen(false); }}>
        <span className="theme-family-select-check">{family.id === selected.id && <Check size={13} aria-hidden="true" />}</span>
        <span className="theme-family-select-name">{family.name}{isTableLinkedTheme(family.id) && <Link2 size={13} aria-hidden="true" />}</span>
      </button>)}
    </div>}
  </div>;
}

function SettingsView({ mode, accentColor, onAccentColorChange, themeFamilies, selectedThemeFamilyId, onThemeFamilyChange, tablePreferences, onTablePreferencesChange }: {
  mode: ThemeMode;
  accentColor: string;
  onAccentColorChange: (color: string) => void;
  themeFamilies: readonly ThemeFamily[];
  selectedThemeFamilyId: string;
  onThemeFamilyChange: (familyId: string) => void;
  tablePreferences: FOTablePreferences;
  onTablePreferencesChange: (preferences: FOTablePreferences) => void;
}) {
  const tablePreviewTheme = useMemo(() => resolveTableTheme(tablePreferences, mode, accentColor), [accentColor, mode, tablePreferences]);
  function updateTableOverrides(overrides: Partial<FOTableOverrides>) {
    onTablePreferencesChange({ ...tablePreferences, overrides: { ...tablePreferences.overrides, ...overrides } });
  }
  const selectedTableFamily = tableThemeFamilies.find((family) => family.id === tablePreferences.themeFamilyId) ?? tableThemeFamilies[0];
  function selectTableFamily(family: (typeof tableThemeFamilies)[number]) {
    if (family.id === tablePreferences.themeFamilyId) return;
    onTablePreferencesChange({
      themeFamilyId: family.id,
      overrides: {
        ...tablePreferences.overrides,
        customColor: family.defaultColor ?? tablePreferences.overrides.customColor,
        temperature: family.defaultTemperature ?? tablePreferences.overrides.temperature,
      },
    });
    if (isTableLinkedTheme(selectedThemeFamilyId) && family.defaultColor) onThemeFamilyChange(`table-${family.id}`);
  }
  function swatches(colors: typeof macAccentColors, platform: "apple" | "windows") {
    return colors.map((color) => <button className={accentColor.toLowerCase() === color.value ? "accent-swatch selected" : "accent-swatch"} key={color.value} type="button"
      style={{ "--swatch-color": color.value } as CSSProperties} onClick={() => onAccentColorChange(color.value)} aria-label={`${color.name} accent`} aria-pressed={accentColor.toLowerCase() === color.value} title={color.name}>
      <img className="swatch-platform-icon" src={`/${platform}-icon.svg`} alt="" /></button>);
  }
  return <section className="contacts-settings-page"><div className="contacts-settings"><section className="settings-group" id="appearance-settings" aria-labelledby="appearance-settings-heading">
    <h2 id="appearance-settings-heading">Appearance</h2>
    <div className="contacts-theme-setting"><span>Color theme</span><div className="contacts-theme-setting-row"><ThemeFamilySelect families={themeFamilies} value={selectedThemeFamilyId} onChange={onThemeFamilyChange} />{isTableLinkedTheme(selectedThemeFamilyId) && <span className="table-linked-theme-message">Application color theme is linked to table color selected below</span>}</div></div>
    <div className="contacts-setting-label">Accent color</div>
    <div className="accent-picker" role="group" aria-label="Accent color"><div className="accent-group" aria-label="macOS colors">{swatches(macAccentColors, "apple")}</div>
      <div className="accent-group" aria-label="Windows colors">{swatches(windowsAccentColors, "windows")}</div>
      <label className="accent-swatch custom-swatch" title="Custom accent color" aria-label="Custom accent color"><span style={{ backgroundColor: accentColor }} /><input type="color" value={accentColor} onChange={(event) => onAccentColorChange(event.target.value)} /></label>
    </div>
    <section className="table-settings" aria-labelledby="table-style-label">
      <div className="contacts-setting-label" id="table-style-label">Table style</div>
      <div className="table-style-layout">
        <div className="table-theme-palette" role="radiogroup" aria-labelledby="table-style-label">{tableThemeFamilies.map((family) => <button key={family.id} type="button" role="radio" aria-checked={tablePreferences.themeFamilyId === family.id} className={tablePreferences.themeFamilyId === family.id ? "selected" : ""} onClick={() => selectTableFamily(family)}>{family.defaultColor && <Palette className="table-theme-color-icon" size={14} aria-hidden="true" />}<strong>{family.name}</strong><span>{family.description}</span></button>)}</div>
        <div className="table-theme-preview-column">
          <div className="table-theme-preview" aria-label="Table style preview"><AgGridReact columnDefs={tablePreviewColumns} defaultColDef={{ sortable: false, resizable: false }} rowData={tablePreviewRows} suppressCellFocus theme={tablePreviewTheme} /></div>
          {selectedTableFamily.defaultColor && <div className="table-color-controls"><label><input type="checkbox" checked={tablePreferences.overrides.useAccentColor} onChange={(event) => updateTableOverrides({ useAccentColor: event.target.checked })} /> Use accent color</label><label className="accent-swatch custom-swatch" title="Custom table color" aria-label="Custom table color"><span style={{ backgroundColor: tablePreferences.overrides.customColor }} /><input type="color" value={tablePreferences.overrides.customColor} onClick={() => updateTableOverrides({ useAccentColor: false })} onChange={(event) => updateTableOverrides({ customColor: event.target.value, useAccentColor: false })} /></label><button className="table-color-revert" type="button" title="Restore default table color" aria-label="Restore default table color" onClick={() => updateTableOverrides({ customColor: selectedTableFamily.defaultColor, useAccentColor: false })}><RotateCcw size={14} aria-hidden="true" /></button><div className="table-temperature-toggle" role="group" aria-label="Table color temperature"><button type="button" aria-pressed={tablePreferences.overrides.temperature === "warm"} onClick={() => updateTableOverrides({ temperature: "warm" })}>Warm</button><button type="button" aria-pressed={tablePreferences.overrides.temperature === "cool"} onClick={() => updateTableOverrides({ temperature: "cool" })}>Cool</button></div></div>}
        </div>
      </div>
      <div className="table-overrides">
        <label><span>Density</span><select value={tablePreferences.overrides.density} onChange={(event) => updateTableOverrides({ density: event.target.value as FOTableOverrides["density"] })}><option value="compact">Compact</option><option value="comfortable">Comfortable</option><option value="spacious">Spacious</option></select></label>
        <label><span>Row height</span><input type="number" min="24" max="64" value={tablePreferences.overrides.rowHeight} onChange={(event) => updateTableOverrides({ rowHeight: Number(event.target.value) })} /></label>
        <label><span>Header height</span><input type="number" min="24" max="64" value={tablePreferences.overrides.headerHeight} onChange={(event) => updateTableOverrides({ headerHeight: Number(event.target.value) })} /></label>
        <label><span>Font size</span><input type="number" min="10" max="20" value={tablePreferences.overrides.fontSize} onChange={(event) => updateTableOverrides({ fontSize: Number(event.target.value) })} /></label>
      </div>
      <div className="table-options">
        <label><input type="checkbox" checked={tablePreferences.overrides.showRowBorders} onChange={(event) => updateTableOverrides({ showRowBorders: event.target.checked })} /> Row borders</label>
        <label><input type="checkbox" checked={tablePreferences.overrides.showColumnBorders} onChange={(event) => updateTableOverrides({ showColumnBorders: event.target.checked })} /> Column borders</label>
        <label><input type="checkbox" checked={tablePreferences.overrides.stripedRows} onChange={(event) => updateTableOverrides({ stripedRows: event.target.checked })} /> Striped rows</label>
      </div>
    </section>
  </section></div></section>;
}

function App() {
  const [mode, setMode] = useThemePreference("better-contacts-theme-mode");
  const [themeFamily, setThemeFamilyId] = useThemeFamilyPreference(betterContactsThemeFamilies, "better-contacts-theme-family");
  const theme = themeForMode(themeFamily, mode);
  return <AuthProvider><AuthGate appName="Better Contacts" headline="People, organized." loadingLabel="Loading contacts" logo={<ContactIcon size={30} strokeWidth={1.6} />} theme={theme}><ContactsApp mode={mode} themeFamily={themeFamily} onModeChange={setMode} onThemeFamilyChange={setThemeFamilyId} /></AuthGate></AuthProvider>;
}

export default App;
