// Stops an open map from outliving its access.  Load this first in the head of
// every protected page, before anything draws:
//   <script src="/map/guard.js"></script>
// The host answers /map/access with 204 only while this browser is unlocked.
// The link that locks the maps has the id lockMaps.
(() => {
  'use strict';
  const ACCESS = '/map/access', LINK = '#lockMaps', NAME = 'map-locked', CHECK = 'map-check', NOTE = 'map-lock-';
  const TIMEOUT = 8000, SLOWEST = 8000;
  const LOCKED = 'The maps were locked.\u00a0 Reload this page to open it again.';
  const root = document.documentElement;

  // A page may lay itself out while it is covered and ask which of its parts
  // are visible.  Clear it instead, so neither its layout nor that answer
  // changes.  Dialogs, popovers and full screen are drawn above the body and
  // need the rule too.  Each has its own, because one unknown selector voids a list.
  const sheet = document.createElement('style');
  sheet.textContent = ['body', 'dialog', '[popover]', ':fullscreen', '::backdrop'].map(part =>
    `html[data-map-hidden] ${part}{opacity:0!important;transition:none!important}`).join('');
  document.head.append(sheet);
  const note = document.createElement('div');
  note.setAttribute('role','status');
  note.style.cssText = 'position:fixed;inset:0;z-index:2147483647;' +
    'display:grid;place-items:center;padding:24px;text-align:center;' +
    'font:18px/1.5 system-ui,sans-serif;color:#163528;background:#f4f6ed';

  const background = () => document.visibilityState === 'hidden';
  let turn = 0, ended = false, opened = false, locking = false, printing = false, told = false;
  const questions = new Set();
  let focused, channel, sealed = [];

  // Keep keys, search and screen readers out as well.  An open modal dialog
  // doesn't follow the body around it, so it needs its own mark.
  function seal() {
    if (!document.body || document.body.inert) return;
    focused = document.activeElement;
    sealed = [document.body, ...document.querySelectorAll('dialog[open]')].filter(part => !part.inert);
    for (const part of sealed) part.inert = true;
  }
  function hide() {
    if ('mapHidden' in root.dataset) return;
    seal();
    note.textContent = '';
    root.append(note);
    root.dataset.mapHidden = '';
  }
  function show() {
    opened = true;
    delete root.dataset.mapHidden;
    note.remove();
    for (const part of sealed) part.inert = false;
    sealed = [];
    if (focused?.isConnected && focused !== document.activeElement) focused.focus({ preventScroll: true });
    focused = undefined;
  }
  // Drop what is still being asked.  Several locks in a row would otherwise pile
  // up on a slow host and leave no connection for the next page.
  function leave() {
    ++turn;
    for (const stop of questions) stop.abort();
    hide();
  }

  async function ask() {
    const stop = new AbortController();
    questions.add(stop);
    const timer = setTimeout(() => stop.abort(),TIMEOUT);
    try {
      const { status } = await fetch(ACCESS,{
        cache: 'no-store', credentials: 'same-origin', redirect: 'manual', signal: stop.signal,
      });
      if (status === 204) return 'open';
      return status === 408 || status === 429 || status >= 500 ? 'unknown' : 'locked';
    } catch {
      return 'unknown';
    } finally {
      clearTimeout(timer);
      questions.delete(stop);
    }
  }

  // Only the newest turn may show the page, so a late 204 cannot undo a lock.
  // Leaving the tab ends the turn, so nothing is asked in the background.
  async function check() {
    leave();
    if (background()) return;
    const mine = turn;
    for (let pause = 250; ; pause = Math.min(2*pause,SLOWEST)) {
      const answer = await ask();
      if (mine !== turn) return;
      if (answer === 'locked') {
        // This page found out by itself, or its own lock has arrived and the reload
        // may keep locked.html from telling a report opened since.  Let the others
        // ask too.  The access may be back before they do, so this is not a lock.
        if (locking || opened && !ended) tell(CHECK);
        // The same address brings up the entry page and keeps the saved view.
        // A host that serves the page but refuses access must not cause a loop.
        const [entry] = performance.getEntriesByType('navigation');
        if (opened || ended || entry?.type !== 'reload') {
          ended = true;
          location.reload();
        } else note.textContent = LOCKED;
        return;
      }
      if (answer === 'open' && !ended) {
        show();
        return;
      }
      note.textContent = answer === 'open' ? LOCKED
        : 'No connection.\u00a0 The map comes back when access can be checked.';
      await new Promise(resolve => setTimeout(resolve,pause));
      if (mine !== turn) return;
    }
  }
  // A lock takes time to reach the host and can stall.  From here on a 204 is
  // no reason to show this page again.  Only a fresh page is.
  function locked() {
    ended = true;
    check();
  }

  // Either way of telling the other tabs may be missing or blocked.
  try {
    channel = new BroadcastChannel(NAME);
    channel.onmessage = event => { hear(event.data); };
    told = true;
  } catch { /* unsupported */ }
  try {
    localStorage.getItem(NAME);
    told = true;
  } catch { /* blocked */ }
  // A lock leaves a note under a key of its own, which the map settles.  The call names it.
  function tell(what) {
    let words = what;
    if (what === NAME) {
      const note = NOTE + Date.now() + '-' + Math.random();
      try { localStorage.setItem(note,'1'); words += ' ' + note; } catch { /* blocked */ }
    }
    try { localStorage.setItem(what,words + ' ' + Date.now() + ' ' + Math.random()); } catch { /* blocked */ }
    channel?.postMessage(words);
  }
  function hear(what) {
    if (what.startsWith(CHECK)) check();
    else locked();
  }
  // A note is a call as well, in case the browser took it and nothing after it.
  addEventListener('storage',event => {
    if (!event.newValue) return;
    if (event.key.startsWith(NOTE)) hear(NAME + ' ' + event.key);
    else if ([NAME,CHECK].includes(event.key)) hear(event.newValue);
  });
  for (const type of ['click','auxclick']) addEventListener(type,event => {
    if (event.button === 2 || !event.target.closest?.(LINK)) return;
    locking = true;
    tell(NAME);
    locked();
  },true);

  // A phone can put the page in the background while it draws the printout.
  addEventListener('beforeprint',() => { printing = true; });
  addEventListener('afterprint',() => { printing = false; });
  document.addEventListener('visibilitychange',() => {
    if (background() && printing) return;
    printing = false;
    check();
  });
  addEventListener('pagehide',leave);
  addEventListener('pageshow',event => { if (event.persisted) check(); });
  addEventListener('online',() => { if ('mapHidden' in root.dataset) check(); });
  // Two windows can stay visible side by side.  Where no tab could have told
  // this one, cover it at once.  Elsewhere ask first, because covering would
  // swallow the click that brought the window forward.
  addEventListener('focus',async () => {
    if ('mapHidden' in root.dataset) return;
    const mine = turn;
    if (!told || (await ask() !== 'open' && mine === turn)) check();
  });

  // A lock may have come between this document and its script.
  check();
  // The body follows later.  Seal it as soon as it exists, because a page can
  // take keys long before it has loaded.
  new MutationObserver((_, observer) => {
    if (!document.body) return;
    observer.disconnect();
    if ('mapHidden' in root.dataset) seal();
  }).observe(root,{ childList: true });
  root.dataset.mapGuard = 'ready';
})();
