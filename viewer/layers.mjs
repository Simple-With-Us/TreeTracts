// The list of layers.  Each has a switch and, while it is on, a slider from solid
// to invisible.  Names have a second one for their size.  Sliders and the color of
// the contour lines stay in this browser.
// Nothing here loads or draws:  a change only calls back.
const KEY = 'property-map-layers';
export const INKS = [['#ffd28a','sand'],['#ffffff','white'],['#fff200','yellow'],['#ff7ad9','pink'],['#6fb7ff','blue']];
// Terrain covers all ground, so it lets the photo through from the start.
const FADES = { relief: 45 };
const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
const percent = value => Number.isInteger(value) && value >= 0 && value <= 100;
// The size of names in percent of the plain one.
const SMALL = 60, BIG = 200, sized = value => Number.isInteger(value) && value >= SMALL && value <= BIG;

function kept(ids) {
  const fades = {};
  let ink = INKS[0][0], size = 100;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    for (const id of ids) if (percent(saved?.fades?.[id])) fades[id] = saved.fades[id];
    if (color(saved?.ink)) ink = saved.ink;
    if (sized(saved?.size)) size = saved.size;
  } catch { /* blocked or not ours */ }
  return { fades, ink, size };
}

export function layerList(root, changed) {
  const rows = new Map([...root.querySelectorAll('.row')].map(row => {
    const box = row.querySelector('[role=switch]'), name = row.querySelector('label span');
    const fade = document.createElement('div');
    fade.className = 'fade';
    fade.innerHTML = '<i></i><input type="range" min="0" max="100" step="1"><i></i><button></button>';
    row.querySelector('label').after(fade);
    return [box.id, { row, box, name, fade, slider: fade.querySelector('input'), back: fade.querySelector('button') }];
  }));
  const inks = root.querySelector('.inks'), reset = root.querySelector('#reset');
  const { fades, ...first } = kept(rows.keys());
  let { ink, size } = first, photoOnly = false;
  const faded = id => fades[id] ?? FADES[id] ?? 0;

  for (const [value, name] of INKS) {
    const button = document.createElement('button');
    button.dataset.ink = value;
    button.title = name;
    button.setAttribute('aria-label',name);
    button.style.setProperty('--c',value);
    button.onclick = () => paint(value);
    inks.append(button);
  }
  const other = document.createElement('label'), picker = document.createElement('input');
  picker.type = 'color';
  picker.setAttribute('aria-label','other color');
  other.title = 'other color';
  other.append(picker);
  inks.append(other);
  picker.oninput = () => paint(picker.value);

  const letters = document.createElement('div');
  letters.className = 'fade size';
  letters.innerHTML = `<b>A</b><input type="range" min="${SMALL}" max="${BIG}" step="10" aria-label="size of owner names"><b>A</b><button></button>`;
  rows.get('names').fade.after(letters);
  const [larger, usual] = letters.querySelectorAll('input,button');
  larger.oninput = () => { size = Number(larger.value); show(); changed(); };
  larger.onchange = keep;
  usual.onclick = () => { size = 100; keep(); show(); changed(); larger.focus({ preventScroll: true }); };

  function keep() {
    try { localStorage.setItem(KEY,JSON.stringify({ fades, ink, size })); } catch { /* blocked */ }
  }
  function paint(value) {
    if (!color(value)) return;
    ink = value;
    keep(); show(); changed();
  }
  function show() {
    for (const [id, { box, name, fade, slider, back }] of rows) {
      const value = faded(id), plain = name.firstChild.textContent.trim() || name.textContent.trim();
      const said = value === 0 ? 'solid' : value === 100 ? 'invisible' : value + '%';
      fade.hidden = !box.checked;
      if (Number(slider.value) !== value) slider.value = value;
      slider.setAttribute('aria-label','fade of ' + plain);
      slider.setAttribute('aria-valuetext',value > 0 && value < 100 ? value + '% see-through' : said);
      back.textContent = said;
      back.disabled = !Object.hasOwn(fades,id);
      back.setAttribute('aria-label',back.disabled ? said : 'reset ' + plain + ', now ' + said);
    }
    letters.hidden = !rows.get('names').box.checked;
    if (Number(larger.value) !== size) larger.value = size;
    larger.setAttribute('aria-valuetext',size + '%');
    usual.textContent = size + '%';
    usual.disabled = size === 100;
    usual.setAttribute('aria-label',usual.disabled ? 'usual size' : 'reset size of owner names, now ' + size + '%');
    reset.hidden = !Object.keys(fades).length && size === 100;
    inks.hidden = !rows.get('contour').box.checked;
    for (const button of inks.querySelectorAll('button')) button.setAttribute('aria-pressed',String(button.dataset.ink === ink));
    const own = !INKS.some(([value]) => value === ink);
    other.className = own ? 'own' : '';
    other.style.setProperty('--c',ink);
    picker.value = ink;
    document.documentElement.style.setProperty('--contour',ink);
  }
  for (const [id, { row, box, slider, back }] of rows) {
    // Turning anything on or off ends Photo Only, so a switch never lies.
    box.onchange = () => { photoOnly = false; show(); changed(true); };
    slider.oninput = () => { fades[id] = Number(slider.value); show(); changed(); };
    slider.onchange = keep;
    // On a phone the other rows make way, so the map shows what the slider does.
    for (const input of row.querySelectorAll('[type=range]')) {
      input.onpointerdown = () => { root.classList.add('sliding'); row.classList.add('live'); };
      input.onpointerup = input.onpointercancel = input.onlostpointercapture = () => { root.classList.remove('sliding'); row.classList.remove('live'); };
    }
    back.onclick = () => { delete fades[id]; keep(); show(); changed(); slider.focus({ preventScroll: true }); };
  }
  reset.onclick = () => {
    for (const id of Object.keys(fades)) delete fades[id];
    size = 100;
    keep(); show(); changed();
    rows.values().next().value.box.focus({ preventScroll: true });
  };
  show();
  return {
    // How solid each layer is, from 0 to 1.  A layer that can't be seen is 0,
    // so nothing draws it, names it or takes a tap for it.
    state() {
      const state = { photo: 1, ink, size: size/100 };
      for (const [id, { row, box }] of rows) state[id] = photoOnly || row.hidden || !box.checked ? 0 : 1 - faded(id)/100;
      // Names go with the switch of the lines, but not with their slider.
      if (!rows.get('parcels').box.checked) state.names = 0;
      return state;
    },
    get photoOnly() { return photoOnly; },
    set photoOnly(value) { photoOnly = value; changed(true); },
  };
}
