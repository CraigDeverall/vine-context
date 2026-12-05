// Installing the page as an app. Installing doesn't give the page more room:
// the quota is the same in a browser tab. What it changes is whether what is
// stored stays. Chrome and Edge count an installed app towards granting
// persistent storage, so they won't clear it when space runs short, and Safari
// doesn't apply its seven-day clearing of script storage to Home Screen apps
// (webkit.org, "Updates to Storage Policy"; web.dev, "Persistent storage").
// It also opens in a window of its own.
//
// Chromium's `beforeinstallprompt` fires once, early, so it is caught when this
// module loads (main.tsx imports it first) and kept for the button.
import { useEffect, useState } from "react";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * How this page can be installed here: it already is (`installed`), the browser offers a prompt (`prompt`),
 * by hand on an iPhone or iPad (`ios`) or in Safari on a Mac (`safari-mac`), or not at all (`none`, Firefox on a computer).
 */
export type InstallWay = "installed" | "prompt" | "ios" | "safari-mac" | "none";

let deferred: InstallPrompt | undefined;
let installed = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** Asked again once installed: the browser may now agree. */
const keep = () => void navigator.storage?.persist?.().catch(() => false);

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferred = undefined;
    keep();
    changed();
  });
}

const standalone = () =>
  matchMedia("(display-mode: standalone)").matches ||
  matchMedia("(display-mode: window-controls-overlay)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

function wayNow(): InstallWay {
  if (installed || standalone()) return "installed";
  if (deferred) return "prompt";
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; a touch screen gives it away.
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  // Every browser on iOS can add to the Home Screen (Safari, and others since iOS 16.4) from the Share menu.
  if (ios) return "ios";
  // Safari 17 on a Mac adds to the Dock; Chrome and Edge also say "Safari" in their user agent, so they are ruled out.
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|Firefox\//.test(ua)) return "safari-mac";
  return "none";
}

/** How this page can be installed, kept up to date, and the browser's own prompt when it offers one. */
export function useInstall(): { way: InstallWay; install(): Promise<void> } {
  const [way, setWay] = useState(wayNow);
  useEffect(() => {
    const f = () => setWay(wayNow());
    listeners.add(f);
    const m = matchMedia("(display-mode: standalone)");
    m.addEventListener("change", f);
    f();
    return () => {
      listeners.delete(f);
      m.removeEventListener("change", f);
    };
  }, []);
  async function install() {
    const p = deferred;
    if (!p) return;
    await p.prompt();
    const { outcome } = await p.userChoice;
    // A prompt can be shown only once.
    deferred = undefined;
    if (outcome === "accepted") {
      installed = true;
      keep();
    }
    changed();
  }
  return { way, install };
}
