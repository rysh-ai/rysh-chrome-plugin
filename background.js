// background.js — MV3 service worker

import authService from './authService.js';
import { storage } from './storage.js';

// ── Side panel: open on toolbar icon click ───────────────────────────────────
// openPanelOnActionClick makes Chrome open the side panel automatically when
// the user clicks the Rysh AI toolbar icon, without needing a popup.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(console.error);

// ── First install: open the auth/onboarding tab ─────────────────────────────
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') {
    const isAuth = await authService.isAuthenticated();
    if (!isAuth) {
      chrome.tabs.create({ url: chrome.runtime.getURL('auth.html') });
    }
  }
});

// ── Message bus (popup ↔ background) ────────────────────────────────────────
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  handleMessage(request)
    .then(sendResponse)
    .catch(err => sendResponse({ error: err.message }));
  return true; // keep channel open for async response
});

// The user's yes to what the extension sends (src/services/data-use.ts): before it no tab is looked at.
const agreed = async () => (await storage.get('data_use_agreed')) === 1;

async function handleMessage({ type }) {
  switch (type) {
    case 'CHECK_AUTH':
      return { authenticated: await authService.isAuthenticated() };

    case 'SIGN_OUT':
      await authService.signOut();
      return { ok: true };

    case 'OPEN_AUTH':
      chrome.tabs.create({ url: chrome.runtime.getURL('auth.html') });
      return { ok: true };

    case 'GET_PAGE_CONTEXT': {
      if (!(await agreed())) return { context: null };
      // Side panels share the window with the active browser tab, but
      // currentWindow refers to the side-panel window, not the tab window.
      // Query lastFocusedWindow first; fall back to currentWindow.
      let tab = null;
      const [lastFocused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (lastFocused?.id) {
        tab = lastFocused;
      } else {
        const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
        tab = current ?? null;
      }
      if (!tab?.id) return { context: null };

      // Skip chrome:// and other protected system pages (scripting not allowed).
      const url = tab.url ?? '';
      if (url.startsWith('chrome://') || url.startsWith('chrome-extension://') ||
          url.startsWith('about:') || url === '') {
        return { context: { url, title: tab.title ?? '', selected: '', description: '', body: '' } };
      }

      try {
        // STORE-ACTIONS A2b: page text only from a site the user allowed. A click on the icon gives activeTab, which would
        // let the read below work on any page. The full build has every site in its manifest, so this is true there.
        if (!(await chrome.permissions.contains({ origins: [`${new URL(url).protocol}//${new URL(url).hostname}/*`] }))) throw new Error('site not allowed');
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            const MAX_BODY = 30000;
            // Capture the full page body text so sidebars, nav lists, etc.
            // are included.  Also capture focused/article content separately
            // for pages where body.innerText is huge but the main content is
            // what the user cares about.
            const fullBody = (document.body?.innerText || '').substring(0, MAX_BODY).trim();
            return {
              title:       document.title,
              url:         location.href,
              selected:    getSelection()?.toString() ?? '',
              description: document.querySelector('meta[name="description"]')?.content ?? '',
              body:        fullBody,
            };
          },
        });
        return { context: result };
      } catch (err) {
        // Site not allowed, or script injection failed (CSP, etc.) — return
        // what we already know from the tab metadata.
        return { context: { url, title: tab.title ?? '', selected: '', description: '', body: '' } };
      }
    }

    case 'CAPTURE_SCREENSHOT': {
      if (!(await agreed())) return { error: 'The assistant needs your yes before you can send a message.' };
      // Capture the visible area of the active tab as a PNG data URL
      // (follow-up 1b — multimodal attach). Side panels share the window with
      // the active tab, but currentWindow refers to the panel window; resolve
      // the focused tab's window first (same approach as GET_PAGE_CONTEXT).
      let windowId;
      const [lastFocused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (lastFocused?.windowId !== undefined) {
        windowId = lastFocused.windowId;
      } else {
        const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
        windowId = current?.windowId;
      }
      try {
        const dataUrl = windowId !== undefined
          ? await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
          : await chrome.tabs.captureVisibleTab({ format: 'png' });
        return { dataUrl };
      } catch (err) {
        return { error: err?.message || 'screenshot capture failed' };
      }
    }

    default:
      throw new Error(`Unknown message type: ${type}`);
  }
}
