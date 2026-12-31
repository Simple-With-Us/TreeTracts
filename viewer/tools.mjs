import { toScreen } from './shared-map.mjs';

// The ruler and the visitor's own position.  Both stay in this page:  nothing
// is stored or sent.
const FOOT = .3048, ACRE = 4046.8564224;
const number = (value, digits = 0) => value.toLocaleString('en-US',{ maximumFractionDigits: digits, minimumFractionDigits: digits });
export function distance(meters) {
  const feet = meters/FOOT;
  return feet < 2640 ? number(feet) + ' ft' : number(feet/5280,2) + ' mi';
}

export function measure(points) {
  let length = 0, twice = 0;
  points.forEach((p, i) => {
    if (i) length += Math.hypot(p[0]-points[i-1][0],p[1]-points[i-1][1]);
    const q = points[(i+1) % points.length];
    twice += p[0]*q[1] - q[0]*p[1];
  });
  return { length, area: points.length > 2 ? Math.abs(twice)/2 : 0 };
}

// latlon holds latitude and longitude as offset, per metre east and per metre south.
export function toMap([a,b,c,d,e,f], latitude, longitude) {
  const u = latitude-a, v = longitude-d, k = b*f - c*e;
  return [(u*f - c*v)/k,(b*v - u*e)/k];
}

export function tools({ message, ruler, locate, undo, done, latlon, redraw, show, area }) {
  const text = message.querySelector('p');
  let points = null, here = null, watch = null, found = false, timer;

  function say(words, seconds) {
    clearTimeout(timer);
    // The ruler keeps the message while it is in use.
    if (points && seconds) return;
    text.textContent = words;
    message.hidden = !words;
    undo.hidden = !points?.length;
    done.hidden = !points;
    if (seconds) timer = setTimeout(() => say(''),seconds*1000);
  }
  function tell() {
    const { length, area: size } = measure(points);
    if (points.length < 2) return say(points.length ? 'Tap the next point.' : 'Tap the map to measure.');
    say(distance(length) + (size ? ' · ' + number(size/ACRE,size < ACRE*10 ? 2 : 1) + ' acres inside' : ''));
  }
  function measuring(on) {
    points = on ? [] : null;
    ruler.setAttribute('aria-pressed',String(on));
    document.body.classList.toggle('measuring',on);
    if (on) tell(); else say('');
    redraw();
  }
  ruler.onclick = () => measuring(!points);
  undo.onclick = () => { points.pop(); tell(); redraw(); };
  done.onclick = () => { measuring(false); ruler.focus({ preventScroll: true }); };

  function forget(words = '') {
    if (watch !== null) navigator.geolocation.clearWatch(watch);
    watch = here = null; found = false;
    locate.setAttribute('aria-pressed','false');
    say(words,words ? 8 : 0);
    redraw();
  }
  function receive({ coords }) {
    const [x, y] = toMap(latlon,coords.latitude,coords.longitude), [l,t,r,b] = area();
    const away = Math.hypot(Math.max(l-x,0,x-r),Math.max(t-y,0,y-b));
    if (away) return forget('You are about ' + distance(away) + ' from this map.');
    here = { x, y, accuracy: coords.accuracy };
    if (!found) { found = true; say(''); show([x,y]); }
    redraw();
  }
  locate.hidden = !latlon || !navigator.geolocation;
  locate.onclick = () => {
    if (watch !== null) return forget();
    locate.setAttribute('aria-pressed','true');
    say('Looking for your location…');
    watch = navigator.geolocation.watchPosition(receive,error => {
      if (error.code === 1) forget('Location is off for this page.  Allow it in the browser’s settings.');
      else if (!found) forget('Your location can’t be found right now.');
    },{ enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  };

  function draw(g, view) {
    if (here) {
      const [x, y] = toScreen(view,[here.x,here.y]);
      g.beginPath(); g.arc(x,y,Math.max(8,here.accuracy*view.scale),0,2*Math.PI);
      g.fillStyle = '#2f7bff33'; g.fill();
      g.beginPath(); g.arc(x,y,7,0,2*Math.PI);
      g.fillStyle = '#1f6bff'; g.fill();
      g.lineWidth = 2.5; g.strokeStyle = 'white'; g.stroke();
    }
    if (points?.length) {
      const at = points.map(p => toScreen(view,p));
      if (at.length > 2) {
        g.beginPath(); at.forEach(p => g.lineTo(...p)); g.closePath();
        g.fillStyle = '#fff2002e'; g.fill();
      }
      for (const [width, color] of [[6,'#0009'],[2.5,'#fff200']]) {
        g.beginPath(); at.forEach(p => g.lineTo(...p));
        g.lineWidth = width; g.strokeStyle = color; g.stroke();
      }
      for (const [x, y] of at) {
        g.beginPath(); g.arc(x,y,5,0,2*Math.PI);
        g.fillStyle = '#fff200'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#000b'; g.stroke();
      }
    }
  }
  return {
    draw,
    // Whether the ruler took this point of the ground.
    add(point) { if (!points) return false; points.push(point); tell(); redraw(); return true; },
    close() { if (points) measuring(false); if (watch !== null) forget(); say(''); },
  };
}
