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
  // Whether the note of the last lock is still there, from here or from guard.js.
  // Where the browser blocks it nobody knows, and the lock counts.
  function announced(blocked = false) {
    try { return (localStorage.getItem(NAME) ?? '').startsWith(NAME); } catch { return blocked; }
  }
  // The host hasn't confirmed the last lock.  Kept, because a reload must not forget it.
  // A lock from elsewhere whose note is gone again has been settled there.
  function doubt(own) {
    unsure ||= own || announced(true);
    if (announced()) mark(UNSURE,true);
  }
  const doubtful = () => unsure || marked(UNSURE) || announced();
  // The exact words of the lock note now standing, or null where there is none.
  function noteValue() {
    try { return localStorage.getItem(NAME); } catch { return null; }
  }
  // Only a 401 or the PIN does this.  Other windows hear that the note is gone.
  // Where `expected` is given, an answer that was on its way while a newer lock
  // wrote its own note must not settle that newer lock:  the note standing now
  // is no longer the note the answer was about.
  function settle(expected) {
    if (expected !== undefined) {
      const standing = noteValue();
      if (standing !== null && standing.startsWith(NAME) && standing !== expected) return;
    }
    unsure = false;
    mark(UNSURE,false);
    if (announced()) mark(NAME,false);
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
      // Anything else, such as a page or a redirect (0), says nothing about the access.
      return status === 204 ? 'open' : status === 401 ? 'locked' : 'unknown';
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
    const noted = noteValue();
    let answer = await ask();
    if (mine !== turn) return 'stale';
    // The host may not have heard of the last lock yet, here or in another window.
    // Until it says so itself, only the PIN opens the report.
    if (answer === 'locked') settle(noted);
    else if (answer === 'open' && doubtful()) answer = 'locked';
    if (answer === 'open') {
      remember(true);
      // The answer came too late for a page that has left the screen.
      become(background() ? 'covered' : 'open');
    } else if (answer === 'locked') drop();
    else resume();
    return answer;
  }
  // A covered report goes on asking by itself when a question for it came to nothing.
  function resume() {
    if (state === 'covered') check(false);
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
    if (!ok) resume();
    if (!ok) return status === 429 ? 'wait' : status === 401 || status === 403 ? 'wrong' : status ? 'unavailable' : 'unknown';
    settle();
    // Only the host knows whether the browser kept the access.
    const answer = await open();
    return answer === 'locked' ? 'refused' : answer;
  }
  // The screen is clear before the host hears of it.  True once the host confirms.
  function lock() {
    leave();
    drop();
    const id = tell(NAME);
    doubt(true);
    const mine = ending = (async () => {
      // Closing the page right away must not stop it either.
      try { await host(LOGOUT,{ keepalive: true },undefined,true); } catch { /* the question below tells */ }
      const done = await ask(true) === 'locked';
      // A newer lock, here or in another window, writes its own note while this
      // lock is still on its way.  This lock's late 401 must not announce over
      // that note or settle it:  the newer lock is still unconfirmed.
      const standing = noteValue();
      const superseded = standing !== null && standing.startsWith(NAME) && standing !== id;
      // For a window that opened the report while the lock was on its way.
      if (done && !superseded) tell(NAME);
      if (done && !superseded && ending === mine) settle();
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
      const noted = noteValue();
      const answer = await ask();
      if (mine !== turn) return;
      if (answer === 'open' && !doubtful()) return become('open');
      if (answer !== 'unknown') {
        // Also where this page slept in the browser's own cache during a lock that failed.
        drop();
        if (answer === 'open') return;
        settle(noted);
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
    const value = what + ' ' + Date.now() + ' ' + Math.random();
    // A check note shares this key, but it must never replace the note of a
    // lock that is still unconfirmed:  that note is the pending lock record
    // every window, and a reload, judges the lock by.
    if (!(what === CHECK && announced())) {
      try { localStorage.setItem(NAME,value); } catch { /* blocked */ }
    }
    channel?.postMessage(what);
    return value;
  }
  function hear(what) {
    if (String(what).startsWith(CHECK)) {
      check(false);
      return;
    }
    leave();
    drop();
    doubt(false);
  }
  addEventListener('storage',event => {
    if (event.key !== NAME) return;
    if (event.newValue) hear(event.newValue);
    // By now there may be a newer lock with a note of its own.
    else if (!announced()) settle();
  });
  // A lock in the full report leads to a map, which can find out how it went.
  const notedAtStart = noteValue();
  if (announced()) ask().then(answer => { if (answer === 'locked') settle(notedAtStart); });

  // A phone can put the page in the background while it draws the printout.
  addEventListener('beforeprint',() => { printing = true; });
  addEventListener('afterprint',() => { printing = false; });
  // Some print dialogs leave print media without that event.
  matchMedia('print').addEventListener('change',event => { if (!event.matches) printing = false; });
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
    // Whether a lock is still open, so that this browser may have access.
    get doubtful() { return doubtful(); },
  };
}
