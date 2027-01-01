// Whether this browser may see the report, for a map that is open to everyone.
// The host decides.  This only asks it, passes the PIN on and keeps open windows
// in step with guard.js.  It knows nothing of the report and holds none of it.
const ACCESS = '/map/access', UNLOCK = '/_tt/unlock', LOGOUT = '/_tt/logout';
// NAME and CHECK only call the other windows.  Each lock has a NOTE, under a key of its own.
const NAME = 'map-locked', CHECK = 'map-check', NOTE = 'map-lock-', OLD = 'map-settled', BEFORE = 'map-report';
const TIMEOUT = 8000, SLOWEST = 8000, OFTEN = 5*60*1000;

// `changed` gets each new state and must have cleared the screen when it returns:
//   open     the report may be shown
//   covered  show nothing of it until the host has answered again.  The second value
//            is true once an answer has failed to come.
//   locked   show nothing of it and keep nothing
export function reportAccess(changed) {
  let state = 'locked', turn = 0, ending, channel, told = false, printing = false;
  const requests = new Set(), unstored = new Set(), settled = new Set();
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
  // Only that somebody opened the report here, so a stranger's visit asks nothing.
  function remember(open) {
    try { if (open) localStorage.setItem(BEFORE,'1'); else localStorage.removeItem(BEFORE); } catch { /* blocked */ }
  }
  // Every lock leaves a note, here, in another window or in guard.js.  It stays until the
  // host has confirmed the lock or somebody has entered the PIN again, and a reload doesn't
  // forget it.  What the browser doesn't store this window keeps itself.
  function notes() {
    const found = [...unstored];
    try {
      found.push(...Object.keys(localStorage).filter(key => key.startsWith(NOTE)));
      // A page from before the notes left its words in place of a call.
      const words = localStorage.getItem(NAME);
      if (words && !words.includes(NOTE) && !words.startsWith(CHECK) && words !== localStorage.getItem(OLD) && !settled.has(words)) found.push(words);
    } catch { /* blocked */ }
    return found;
  }
  // `asked` are the notes from before a question.  Its answer says nothing about a newer
  // lock, and no two locks share a key, so a lock that comes right now loses nothing.
  function settle(asked) {
    for (const note of asked) {
      unstored.delete(note);
      settled.add(note);
      try { if (note.startsWith(NOTE)) localStorage.removeItem(note); else localStorage.setItem(OLD,note); } catch { /* blocked */ }
    }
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
    const asked = notes();
    try {
      const status = await host(ACCESS,{},undefined,firm);
      if (status === 401) settle(asked);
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
    const asked = notes().length;
    let answer = await ask();
    if (mine !== turn) return 'stale';
    // The host may not have heard of the last lock yet, here or in another window.
    // Until it says so itself, only the PIN opens the report.  A yes from before it
    // said so is too old.
    if (answer === 'open' && (asked || notes().length)) answer = 'locked';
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
    const asked = notes();
    let status, ok = false;
    try {
      await host(UNLOCK,{ redirect: 'error', headers: { Authorization: 'Basic ' + btoa('map:' + pin) } },async response => {
        ({ status } = response);
        ok = response.ok && (await response.text()).trim() === 'ok';
      });
    } catch { /* no connection */ }
    if (mine !== turn) return 'stale';
    if (!ok) {
      resume();
      return status === 429 ? 'wait' : status === 401 || status === 403 ? 'wrong' : status ? 'unavailable' : 'unknown';
    }
    settle(asked);
    // Somebody has locked it again meanwhile.
    if (notes().length) return 'stale';
    // Only the host knows whether the browser kept the access.
    const answer = await open();
    return answer === 'locked' ? 'refused' : answer;
  }
  // The screen is clear before the host hears of it.  True once the host confirms.
  function lock() {
    leave();
    drop();
    tell(NAME);
    ending = (async () => {
      // Closing the page right away must not stop it either.
      try { await host(LOGOUT,{ keepalive: true },undefined,true); } catch { /* the question below tells */ }
      const done = await ask(true) === 'locked';
      // For a window that opened the report while the lock was on its way.
      if (done) tell(CHECK);
      return done;
    })();
    return ending;
  }
  // The lock happens in another tab.  This one hears only of the others.
  function aside() {
    leave();
    drop();
    tell(NAME);
  }
  // Asks again about a report that is open.  Covered, it opens only after a fresh 204.
  async function check(cover) {
    if (state === 'locked') return;
    const mine = leave();
    if (cover) become('covered');
    if (background()) return;
    for (let pause = 250; ; pause = Math.min(2*pause,SLOWEST)) {
      const asked = notes().length, answer = await ask();
      if (mine !== turn) return;
      if (answer === 'open' && !asked && !notes().length) return become('open');
      if (answer !== 'unknown') {
        // Also where this page slept in the browser's own cache during a lock that failed.
        drop();
        // Others find out by asking.  The access may be back before they do.
        if (answer === 'locked') tell(CHECK);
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
  // The call for a lock names its note, if the browser has stored it.
  function tell(what) {
    let words = what;
    if (what === NAME) {
      const note = NOTE + Date.now() + '-' + Math.random();
      try { localStorage.setItem(note,'1'); words += ' ' + note; } catch { unstored.add(note); }
    }
    try { localStorage.setItem(what,words + ' ' + Date.now() + ' ' + Math.random()); } catch { /* blocked */ }
    channel?.postMessage(words);
  }
  function hear(what) {
    if (String(what).startsWith(CHECK)) {
      // A closed report may still wait for word of its lock.
      if (state === 'locked' && notes().length) ask();
      else check(false);
      return;
    }
    leave();
    drop();
    // Nothing is stored about this lock, so this window remembers it.
    if (!String(what).includes(NOTE)) unstored.add(NOTE + Math.random());
  }
  // A note is a call as well, in case the browser took it and nothing after it.
  addEventListener('storage',event => {
    if (!event.newValue) return;
    if (event.key.startsWith(NOTE)) hear(NAME + ' ' + event.key);
    else if ([NAME,CHECK].includes(event.key)) hear(event.newValue);
  });
  // A lock in the full report leads to a map, which can find out how it went.
  if (notes().length) ask();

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
    open, unlock, lock, aside, check,
    get state() { return state; },
    // Whether the report was open here before, so it may come back by itself.
    get before() { try { return localStorage.getItem(BEFORE) === '1'; } catch { return false; } },
    // Whether a lock is still open, so that this browser may have access.
    get doubtful() { return notes().length > 0; },
  };
}
