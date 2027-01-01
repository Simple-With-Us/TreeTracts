// Whether this browser may see the report, for a map that is open to everyone.
// The host decides.  This only asks it, passes the PIN on and keeps open windows
// in step with guard.js.  It knows nothing of the report and holds none of it.
const ACCESS = '/map/access', UNLOCK = '/_tt/unlock', LOGOUT = '/_tt/logout';
const NAME = 'map-locked', CHECK = 'map-check', BEFORE = 'map-report';
const TIMEOUT = 8000, SLOWEST = 8000, OFTEN = 5*60*1000;

// `changed` gets each new state and must have cleared the screen when it returns:
//   open     the report may be shown
//   covered  show nothing of it until the host has answered again
//   locked   show nothing of it and keep nothing
export function reportAccess(changed) {
  let state = 'locked', turn = 0, ending, unsure = false, channel, told = false, printing = false;
  const requests = new Set();
  const background = () => document.visibilityState === 'hidden';

  function become(next) {
    if (state === next) return;
    state = next;
    changed(state);
  }
  // A late answer to an older question must never open anything.
  function leave() {
    ++turn;
    for (const stop of requests) stop.abort();
    return turn;
  }
  function remember(open) {
    // Only that somebody opened the report here, so a stranger's visit asks nothing.
    try { if (open) localStorage.setItem(BEFORE,'1'); else localStorage.removeItem(BEFORE); } catch { /* blocked */ }
  }
  function drop() {
    remember(false);
    become('locked');
  }

  // `firm` is for a lock.  Whatever comes after it must not stop it.
  async function host(path, init, firm = false) {
    const stop = new AbortController();
    if (!firm) requests.add(stop);
    const timer = setTimeout(() => stop.abort(),TIMEOUT);
    try {
      return await fetch(path,{ cache: 'no-store', credentials: 'same-origin', redirect: 'manual', ...init, signal: stop.signal });
    } finally {
      clearTimeout(timer);
      requests.delete(stop);
    }
  }
  async function ask(firm) {
    try {
      const { status } = await host(ACCESS,{},firm);
      if (status === 204) return 'open';
      return status === 408 || status === 429 || status >= 500 ? 'unknown' : 'locked';
    } catch {
      return 'unknown';
    }
  }

  // Opens without a PIN where this browser still has access.
  async function open() {
    if (state === 'open') return state;
    const mine = leave();
    await ending;
    if (mine !== turn) return 'stale';
    // The host may not know of the last lock, so its word isn't enough here.  Only the PIN is.
    if (unsure) return 'locked';
    const answer = await ask();
    if (mine !== turn) return 'stale';
    if (answer === 'open') {
      remember(true);
      // The answer came too late for a page that has left the screen.
      become(background() ? 'covered' : 'open');
    } else if (answer === 'locked') drop();
    return answer;
  }
  async function unlock(pin) {
    const mine = leave();
    // A lock that still is on its way would end the new access.
    await ending;
    if (mine !== turn) return 'stale';
    let status, ok = false;
    try {
      const response = await host(UNLOCK,{ redirect: 'error', headers: { Authorization: 'Basic ' + btoa('map:' + pin) } });
      ({ status } = response);
      ok = response.ok && (await response.text()).trim() === 'ok';
    } catch { /* no connection */ }
    if (mine !== turn) return 'stale';
    if (!ok) return status === 429 ? 'wait' : status === 401 || status === 403 ? 'wrong' : status ? 'unavailable' : 'unknown';
    unsure = false;
    // Only the host knows whether the browser kept the access.
    const answer = await open();
    return answer === 'locked' ? 'refused' : answer;
  }
  // The screen is clear before the host hears of it.  True once the host confirms.
  function lock() {
    leave();
    drop();
    tell(NAME);
    unsure = true;
    const mine = ending = (async () => {
      try { await host(LOGOUT,{},true); } catch { /* the question below tells */ }
      const done = await ask(true) === 'locked';
      // For a window that opened the report while the lock was on its way.
      if (done) tell(NAME);
      if (done && ending === mine) unsure = false;
      return done;
    })();
    return ending;
  }
  // Asks again about a report that is open.  Covered, it opens only after a fresh 204.
  async function check(cover) {
    if (state === 'locked') return;
    const mine = leave();
    if (cover) become('covered');
    if (background()) return;
    for (let pause = 250; ; pause = Math.min(2*pause,SLOWEST)) {
      const answer = await ask();
      if (mine !== turn) return;
      if (answer === 'open') return become('open');
      if (answer === 'locked') {
        drop();
        // Others find out by asking.  The access may be back before they do.
        tell(CHECK);
        return;
      }
      become('covered');
      await new Promise(resolve => setTimeout(resolve,pause));
      if (mine !== turn) return;
    }
  }

  // Either way of telling the other windows may be missing or blocked.
  try {
    channel = new BroadcastChannel(NAME);
    channel.onmessage = event => { hear(event.data); };
    told = true;
  } catch { /* unsupported */ }
  try {
    localStorage.getItem(NAME);
    told = true;
  } catch { /* blocked */ }
  function tell(what) {
    try { localStorage.setItem(NAME,what + ' ' + Date.now() + ' ' + Math.random()); } catch { /* blocked */ }
    channel?.postMessage(what);
  }
  function hear(what) {
    if (String(what).startsWith(CHECK)) {
      check(false);
      return;
    }
    leave();
    drop();
  }
  addEventListener('storage',event => {
    if (event.key === NAME && event.newValue) hear(event.newValue);
  });

  // A phone can put the page in the background while it draws the printout.
  addEventListener('beforeprint',() => { printing = true; });
  addEventListener('afterprint',() => { printing = false; });
  document.addEventListener('visibilitychange',() => {
    if (background() && printing) return;
    printing = false;
    check(true);
  });
  addEventListener('pagehide',() => { leave(); if (state === 'open') become('covered'); });
  addEventListener('pageshow',event => { if (event.persisted) check(true); });
  addEventListener('online',() => { if (state === 'covered') check(true); });
  // Two windows can stay visible side by side.
  addEventListener('focus',() => { if (state === 'open') check(!told); });
  setInterval(() => { if (state === 'open' && !background()) check(false); },OFTEN);

  return {
    open, unlock, lock, check,
    get state() { return state; },
    // Whether the report was open here before, so it may come back by itself.
    get before() { try { return localStorage.getItem(BEFORE) === '1'; } catch { return false; } },
  };
}
