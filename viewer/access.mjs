// Whether this browser may see the report, for a map that is open to everyone.
// The host decides.  This only asks it, passes the PIN on and keeps open windows
// in step with guard.js.  It knows nothing of the report and holds none of it.
const ACCESS = '/map/access', UNLOCK = '/_tt/unlock', LOGOUT = '/_tt/logout';
const NAME = 'map-locked', CHECK = 'map-check', BEFORE = 'map-report', UNSURE = 'map-unsure';
const TIMEOUT = 8000, SLOWEST = 8000, OFTEN = 5*60*1000;

// `changed` gets each new state and must have cleared the screen when it returns:
//   open     the report may be shown
//   covered  show nothing of it until the host has answered again.  The second value
//            is true once an answer has failed to come.
//   locked   show nothing of it and keep nothing
export function reportAccess(changed) {
  let state = 'locked', turn = 0, ending, unsure = false, channel, told = false, printing = false;
  const requests = new Set();
  const background = () => document.visibilityState === 'hidden';

  function become(next, waiting = false) {
    if (state === next && !waiting) return;
    state = next;
    // A lock must reach the host and the other windows even if the page fails here.
    try { changed(state,waiting); } catch (error) { queueMicrotask(() => { throw error; }); }
  }
  // A late answer to an older question must never open anything.
  function leave() {
    ++turn;
    for (const stop of requests) stop.abort();
    return turn;
  }
  function mark(name, on) {
    try { if (on) localStorage.setItem(name,'1'); else localStorage.removeItem(name); } catch { /* blocked */ }
  }
  function marked(name) {
    try { return localStorage.getItem(name) === '1'; } catch { return false; }
  }
  // Only that somebody opened the report here, so a stranger's visit asks nothing.
  function remember(open) { mark(BEFORE,open); }
  // The host hasn't confirmed the last lock.  Kept, because a reload must not forget it.
  function doubt(yes) {
    unsure = yes;
    mark(UNSURE,yes);
  }
  function drop() {
    remember(false);
    become('locked');
  }

  // `read` takes what is needed from the answer, and the time limit covers it too.
  // `firm` is for a lock.  Whatever comes after it must not stop it.
  async function host(path, init, read = response => response.status, firm = false) {
    const stop = new AbortController();
    if (!firm) requests.add(stop);
    const timer = setTimeout(() => stop.abort(),TIMEOUT);
    try {
      return await read(await fetch(path,{ cache: 'no-store', credentials: 'same-origin', redirect: 'manual', ...init, signal: stop.signal }));
    } finally {
      clearTimeout(timer);
      requests.delete(stop);
    }
  }
  async function ask(firm) {
    try {
      const status = await host(ACCESS,{},undefined,firm);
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
    let answer = await ask();
    if (mine !== turn) return 'stale';
    // The host may not have heard of the last lock yet, here or in another window.
    // Until it says so itself, only the PIN opens the report.
    if (answer === 'locked') doubt(false);
    else if (answer === 'open' && (unsure || marked(UNSURE))) answer = 'locked';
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
      await host(UNLOCK,{ redirect: 'error', headers: { Authorization: 'Basic ' + btoa('map:' + pin) } },async response => {
        ({ status } = response);
        ok = response.ok && (await response.text()).trim() === 'ok';
      });
    } catch { /* no connection */ }
    if (mine !== turn) return 'stale';
    if (!ok) return status === 429 ? 'wait' : status === 401 || status === 403 ? 'wrong' : status ? 'unavailable' : 'unknown';
    doubt(false);
    // Only the host knows whether the browser kept the access.
    const answer = await open();
    return answer === 'locked' ? 'refused' : answer;
  }
  // The screen is clear before the host hears of it.  True once the host confirms.
  function lock() {
    leave();
    drop();
    tell(NAME);
    doubt(true);
    const mine = ending = (async () => {
      // Closing the page right away must not stop it either.
      try { await host(LOGOUT,{ keepalive: true },undefined,true); } catch { /* the question below tells */ }
      const done = await ask(true) === 'locked';
      // For a window that opened the report while the lock was on its way.
      if (done) tell(NAME);
      if (done && ending === mine) doubt(false);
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
      become('covered',true);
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
    unsure = true;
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
    get before() { return marked(BEFORE); },
  };
}
