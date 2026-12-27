/**
 * Ctrl (Command on a Mac) with plus, minus or zero zooms the whole desktop app in, out or back to 100%. The app's
 * server zooms every window and keeps the level for next time. In a browser, the browser's own zoom is left alone.
 */
const mac = /Mac|iPhone|iPad/.test(navigator.platform);

function stepFor(event: KeyboardEvent): "in" | "out" | "reset" | undefined {
  const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!modifier || event.altKey) return undefined;
  if (event.key === "+" || event.key === "=" || event.code === "NumpadAdd") return "in";
  if (event.key === "-" || event.key === "_" || event.code === "NumpadSubtract") return "out";
  // The key marked 0, wherever the layout puts the digit (French keyboards need Shift for it).
  if (event.key === "0" || event.code === "Digit0" || event.code === "Numpad0") return "reset";
  return undefined;
}

export function installZoomKeys() {
  let desktop = false;
  fetch("/api/app")
    .then((response) => (response.ok ? response.json() : undefined))
    .then((info: { desktop?: boolean } | undefined) => { desktop = info?.desktop === true; })
    .catch(() => undefined);
  window.addEventListener("keydown", (event) => {
    if (!desktop) return;
    const step = stepFor(event);
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    void fetch("/api/zoom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ step }),
    }).catch(() => undefined);
  }, { capture: true });
}
