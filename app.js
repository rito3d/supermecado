/* Súper en casa — lista compartida + escaneo de precios + total en caja */
'use strict';

// Configuración de Firebase compartida por toda la casa.
// Pega aquí el bloque firebaseConfig de tu proyecto y los dos celulares se conectan solos.
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAdBpiEdM776Dd7qMle5bOUTzD3Knr4rWI',
  authDomain: 'super-en-casa-50327.firebaseapp.com',
  projectId: 'super-en-casa-50327',
  storageBucket: 'super-en-casa-50327.firebasestorage.app',
  messagingSenderId: '797572610740',
  appId: '1:797572610740:web:7809d6e231198b3e7cf5e1',
};

const BASE_STORES = ['Migros', 'Coop', 'Aldi', 'Denner'];
const PALETTE = ['#A78BFA', '#7DD3FC', '#FFFFFF', '#C4B5FD', '#38BDF8', '#E0F4FF', '#8B5CF6', '#BAE6FD'];
const allStores = () => [...BASE_STORES, ...((state.home.customStores) || []).filter((x) => !BASE_STORES.includes(x))];
const storesInUse = () => { const a = allStores(); state.purchases.forEach((p) => { if (p.store && !a.includes(p.store)) a.push(p.store); }); return a; };
const storeColor = (s) => PALETTE[Math.max(0, storesInUse().indexOf(s)) % PALETTE.length];
const $ = (id) => document.getElementById(id);
const fmt = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------- Estado ---------- */
const state = {
  cfg: LS.get('super.cfg', null),     // {name1,name2,code,fb, me:0|1}
  home: { store: 'Coop', budget: 0 },
  items: [],                           // {id,name,qty,status:'pendiente'|'carrito',price,addedBy,boughtBy,ts}
  purchases: [],                       // {id,store,total,buyer,date,items:[]}
  tab: 'lista',
  scanTarget: null,                    // id del producto de la lista que se está escaneando
};
const me = () => state.cfg ? (state.cfg.me === 1 ? state.cfg.name2 : state.cfg.name1) : '';
const other = () => state.cfg ? (state.cfg.me === 1 ? state.cfg.name1 : state.cfg.name2) : '';

/* ---------- Capa de datos: Firebase (tiempo real) o local ---------- */
const DB = {
  mode: 'local', fs: null, root: null, listeners: [],

  async init() {
    const { code } = state.cfg; const fb = state.cfg.fb || FIREBASE_CONFIG;
    if (fb && fb.projectId) {
      try {
        await loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
        await loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js');
        if (!firebase.apps.length) firebase.initializeApp(fb);
        this.fs = firebase.firestore();
        this.fs.enablePersistence({ synchronizeTabs: true }).catch(() => {});
        this.root = this.fs.collection('casas').doc(code);
        this.mode = 'firebase';
      } catch (e) {
        console.error(e); toast('No se pudo conectar a Firebase. Modo local.');
      }
    }
    if (this.mode === 'firebase') {
      this.root.onSnapshot((d) => { if (d.exists) state.home = { ...state.home, ...d.data() }; render(); }, syncErr);
      this.root.collection('items').orderBy('ts').onSnapshot((s) => {
        const before = new Set(state.items.map((i) => i.id));
        state.items = s.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (before.size) {
          s.docChanges().forEach((c) => {
            const it = c.doc.data();
            if (c.type === 'added' && !before.has(c.doc.id) && it.addedBy && it.addedBy !== me())
              toast(`${it.addedBy} añadió «${it.name}»`);
          });
        }
        render();
      }, syncErr);
      this.root.collection('compras').orderBy('date', 'desc').limit(200).onSnapshot((s) => {
        state.purchases = s.docs.map((d) => ({ id: d.id, ...d.data() })); render();
      }, syncErr);
      $('syncState').textContent = `● En vivo con ${other()} · casa «${code}»`;
    } else {
      const k = `super.data.${code}`;
      const d = LS.get(k, { home: state.home, items: [], purchases: [] });
      state.home = d.home; state.items = d.items; state.purchases = d.purchases;
      $('syncState').textContent = '○ Solo en este celular (configura Firebase en Ajustes para compartir)';
      render();
    }
  },
  saveLocal() {
    LS.set(`super.data.${state.cfg.code}`, { home: state.home, items: state.items, purchases: state.purchases });
  },
  id: () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7),

  setHome(patch) {
    state.home = { ...state.home, ...patch };
    if (this.mode === 'firebase') this.root.set(patch, { merge: true }).catch(syncErr);
    else { this.saveLocal(); render(); }
  },
  addItem(it) {
    it.ts = Date.now();
    if (this.mode === 'firebase') return this.root.collection('items').add(it).catch(syncErr);
    state.items.push({ id: this.id(), ...it }); this.saveLocal(); render();
  },
  updateItem(id, patch) {
    if (this.mode === 'firebase') return this.root.collection('items').doc(id).update(patch).catch(syncErr);
    const it = state.items.find((i) => i.id === id); if (it) Object.assign(it, patch);
    this.saveLocal(); render();
  },
  deleteItem(id) {
    if (this.mode === 'firebase') return this.root.collection('items').doc(id).delete().catch(syncErr);
    state.items = state.items.filter((i) => i.id !== id); this.saveLocal(); render();
  },
  deletePurchase(id) {
    if (this.mode === 'firebase') return this.root.collection('compras').doc(id).delete().catch(syncErr);
    state.purchases = state.purchases.filter((p) => p.id !== id); this.saveLocal(); render();
  },
  async checkout(purchase, ids) {
    if (this.mode === 'firebase') {
      const b = this.fs.batch();
      b.set(this.root.collection('compras').doc(), purchase);
      ids.forEach((id) => b.delete(this.root.collection('items').doc(id)));
      return b.commit().catch(syncErr);
    }
    state.purchases.unshift({ id: this.id(), ...purchase });
    state.items = state.items.filter((i) => !ids.includes(i.id));
    this.saveLocal(); render();
  },
};
function syncErr(e) { console.error(e); $('syncState').textContent = '⚠ Error de sincronización: ' + (e.message || e); }
function loadScript(src) {
  return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
}

/* ---------- Configuración ---------- */
function showSetup() {
  const c = state.cfg || { name1: '', name2: '', code: '', fb: null, me: 0 };
  $('name1').value = c.name1; $('name2').value = c.name2; $('homeCode').value = c.code;
  $('fbConfig').value = c.fb ? JSON.stringify(c.fb, null, 1) : '';
  let who = c.me || 0;
  const drawWho = () => {
    const n1 = $('name1').value.trim() || 'Yo', n2 = $('name2').value.trim() || 'Mi esposa';
    $('whoChoice').innerHTML = '';
    [n1, n2].forEach((n, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n;
      b.className = who === i ? 'sel' : ''; b.onclick = () => { who = i; drawWho(); };
      $('whoChoice').appendChild(b);
    });
  };
  document.querySelector('#setup details').classList.toggle('hidden', !!FIREBASE_CONFIG);
  $('name1').oninput = drawWho; $('name2').oninput = drawWho; drawWho();
  $('setupSave').onclick = () => {
    const name1 = $('name1').value.trim(), name2 = $('name2').value.trim();
    const code = $('homeCode').value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    if (!name1 || !name2 || !code) return toast('Completa los dos nombres y el código de la casa.');
    let fb = null; const raw = $('fbConfig').value.trim();
    if (raw) {
      try { fb = parseFbConfig(raw); } catch { return toast('La configuración de Firebase no es válida.'); }
    }
    if ((fb || FIREBASE_CONFIG) && code.length < 8) return toast('Con Firebase, el código de la casa debe tener al menos 8 letras o números.');
    state.cfg = { name1, name2, code, fb, me: who };
    LS.set('super.cfg', state.cfg);
    location.reload();
  };
  $('setup').classList.remove('hidden'); $('app').classList.add('hidden');
}
// Acepta el JSON o el bloque "const firebaseConfig = {...}" copiado de la consola de Firebase
function parseFbConfig(raw) {
  const m = raw.match(/\{[\s\S]*\}/); if (!m) throw 0;
  let t = m[0].replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":').replace(/'/g, '"').replace(/,\s*}/g, '}');
  const o = JSON.parse(t); if (!o.projectId || !o.apiKey) throw 0; return o;
}

/* ---------- Comparar precios entre supermercados ----------
   Usa lo que ustedes mismos pagaron: último precio de cada producto en cada tienda
   (compras guardadas en el historial y productos que hoy están en el carrito). */
const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
function preciosConocidos() {
  const m = {};   // nombre → tienda → {precio, fecha}
  const poner = (name, store, price, date) => {
    if (!store || !(price > 0)) return; const k = norm(name); if (!k) return;
    const t = (m[k] = m[k] || {}); if (!t[store] || t[store].fecha <= date) t[store] = { precio: Number(price), fecha: date };
  };
  [...state.purchases].sort((a, b) => a.date - b.date).forEach((p) => (p.items || []).forEach((i) => poner(i.name, p.store, i.price, p.date)));
  state.items.filter((i) => i.status === 'carrito').forEach((i) => poner(i.name, i.store, i.price, Date.now()));
  return m;
}
// Texto corto: dónde está más barato que aquí (o dónde lo compraron antes)
function comparar(it, precios, tiendaActual, precioAqui) {
  const t = precios[norm(it.name)]; if (!t) return null;
  const otras = Object.entries(t).filter(([s]) => s !== tiendaActual).sort((a, b) => a[1].precio - b[1].precio);
  if (!otras.length) return null;
  const [s, { precio }] = otras[0];
  const aqui = precioAqui || (t[tiendaActual] && t[tiendaActual].precio);
  if (aqui && precio < aqui - 0.004) return { txt: `💡 Más barato en ${s}: ${fmt(precio)} (−${fmt(aqui - precio)})`, caro: true };
  if (aqui) return null;   // aquí ya es igual o más barato
  return { txt: `💡 Último precio: ${otras.slice(0, 2).map(([s2, v]) => `${s2} ${fmt(v.precio)}`).join(' · ')}`, caro: false };
}

/* ---------- Render ---------- */
function render() {
  const cart = state.items.filter((i) => i.status === 'carrito');
  const pending = state.items.filter((i) => i.status !== 'carrito');
  const total = cart.reduce((s, i) => s + (Number(i.price) || 0) * (i.qty || 1), 0);
  const store = state.home.store || 'Coop';

  $('whoLabel').textContent = `${me()} · comprando en ${store}`;
  $('totalTop').textContent = fmt(total);
  $('badgeLista').textContent = pending.length;
  $('badgeCarrito').textContent = cart.reduce((s, i) => s + (i.qty || 1), 0);

  // tiendas
  const st = $('stores'); st.innerHTML = '';
  allStores().forEach((s) => {
    const b = document.createElement('button'); b.textContent = s; b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', s === store); b.onclick = () => DB.setHome({ store: s });
    st.appendChild(b);
  });
  const other = document.createElement('button'); other.textContent = '+ Otra'; other.className = 'add-store';
  other.onclick = () => {
    const n = (prompt('Nombre de la tienda (ej. Lidl, Volg, Manor…):') || '').trim().slice(0, 20);
    if (!n) return;
    const list = (state.home.customStores || []).filter((x) => x.toLowerCase() !== n.toLowerCase());
    DB.setHome({ customStores: [...list, n], store: n });
  };
  st.appendChild(other);

  // presupuesto
  const budget = Number(state.home.budget) || 0;
  $('budgetBox').classList.toggle('hidden', !budget);
  $('budgetChip').classList.toggle('hidden', !!budget);
  if (budget) {
    const pct = Math.min(100, (total / budget) * 100);
    $('budgetFill').style.width = pct + '%'; $('budgetFill').classList.toggle('over', total > budget);
    $('budgetLabel').textContent = `Presupuesto CHF ${fmt(budget)}`;
    $('budgetLeft').textContent = total > budget ? `Te pasas CHF ${fmt(total - budget)}` : `Te quedan CHF ${fmt(budget - total)}`;
  }

  const precios = preciosConocidos();
  // lista pendiente
  const pl = $('pendingList'); pl.innerHTML = '';
  pending.forEach((it) => {
    const li = el('li', 'item' + (it.addedBy === state.cfg.name2 ? ' alt' : ''));
    const qb = el('button', 'qty', `${it.qty || 1}×`); qb.type = 'button';
    qb.setAttribute('aria-label', `Cantidad de ${it.name}: ${it.qty || 1}. Toca para quitar uno`);
    qb.onclick = () => { if ((it.qty || 1) > 1) { const q = it.qty - 1; DB.updateItem(it.id, { qty: q }); toast(`${it.name}: ${q}`); } };
    li.appendChild(qb);
    const info = el('button', 'info'); info.type = 'button';
    info.appendChild(el('span', 'name', it.name));
    info.appendChild(el('span', 'meta', `Añadido por ${it.addedBy || '—'}`));
    const cmpL = comparar(it, precios, store, 0); if (cmpL) info.appendChild(el('span', 'compare' + (cmpL.caro ? ' caro' : ''), cmpL.txt));
    info.onclick = () => openSheet({ listId: it.id, name: it.name, qty: it.qty || 1, price: '' });
    li.appendChild(info);
    const plus = el('button', 'plus', '+'); plus.setAttribute('aria-label', `Uno más de ${it.name}`);
    plus.onclick = () => { const q = (it.qty || 1) + 1; DB.updateItem(it.id, { qty: q }); toast(`${it.name}: ${q}`); };
    li.appendChild(plus);
    const cam = el('button', 'cam'); cam.setAttribute('aria-label', `Tomar foto del precio de ${it.name}`);
    cam.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';
    cam.onclick = () => startScan(it.id);
    li.appendChild(cam);
    const del = el('button', 'del', '✕'); del.setAttribute('aria-label', `Borrar ${it.name}`);
    del.onclick = () => { if (confirm(`¿Quitar «${it.name}» de la lista?`)) DB.deleteItem(it.id); };
    li.appendChild(del);
    pl.appendChild(li);
  });
  $('pendingEmpty').classList.toggle('hidden', pending.length > 0);

  // carrito
  const cl = $('cartList'); cl.innerHTML = '';
  // primero lo que falta coger, abajo lo que ya está en la mano
  const ordenado = [...cart].sort((a, b) => (a.enMano ? 1 : 0) - (b.enMano ? 1 : 0));
  const enMano = cart.filter((i) => i.enMano).length;
  $('handCount').classList.toggle('hidden', !cart.length);
  $('handCount').innerHTML = enMano === cart.length
    ? `<b>✔ Todo en la mano</b> (${cart.length})`
    : `<b>Faltan ${cart.length - enMano}</b> de ${cart.length} · ${enMano} en la mano`;
  $('handCount').classList.toggle('done', !!cart.length && enMano === cart.length);
  ordenado.forEach((it) => {
    const li = el('div', 'item' + (it.enMano ? ' en-mano' : ''));
    const chk = el('button', 'check' + (it.enMano ? ' on' : '')); chk.type = 'button';
    chk.setAttribute('role', 'checkbox'); chk.setAttribute('aria-checked', !!it.enMano);
    chk.setAttribute('aria-label', `${it.name}: ${it.enMano ? 'ya lo tengo en la mano' : 'me falta'}`);
    chk.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
    chk.onclick = () => DB.updateItem(it.id, { enMano: !it.enMano });
    li.appendChild(chk);
    li.appendChild(el('div', 'qty', `${it.qty || 1}×`));
    const info = el('button', 'info'); info.type = 'button';
    info.appendChild(el('span', 'name', it.name));
    info.appendChild(el('span', 'meta', `${fmt(it.price)} c/u · ${it.boughtBy || ''}`));
    const cmpC = comparar(it, precios, it.store || store, Number(it.price)); if (cmpC) info.appendChild(el('span', 'compare caro', cmpC.txt));
    info.onclick = () => openSheet({ editId: it.id, name: it.name, price: it.price, qty: it.qty });
    li.appendChild(info);
    li.appendChild(el('span', 'price', fmt((it.price || 0) * (it.qty || 1))));
    const back = el('button', 'del', '↩'); back.setAttribute('aria-label', `Devolver ${it.name} a la lista`);
    back.onclick = () => DB.updateItem(it.id, { status: 'pendiente', price: null, boughtBy: null, enMano: false });
    li.appendChild(back);
    cl.appendChild(swipeRow(li, `Quitar ${it.name}`, () => { DB.deleteItem(it.id); toast(`«${it.name}» eliminado`); }));
  });
  $('cartEmpty').classList.toggle('hidden', cart.length > 0);
  $('cartHint').classList.toggle('hidden', !cart.length);
  if (state.tab === 'carrito') pista('cartList');
  $('cashbox').classList.toggle('hidden', cart.length === 0);
  $('cashStore').textContent = store; $('cashTotal').textContent = 'CHF ' + fmt(total);

  renderHistory();
}

function renderHistory() {
  const now = new Date();
  const month = state.purchases.filter((p) => { const d = new Date(p.date); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
  const sum = month.reduce((s, p) => s + (p.total || 0), 0);
  $('monthLabel').textContent = 'Gastado este mes · ' + now.toLocaleDateString('es', { month: 'long', year: 'numeric' });
  $('monthTotal').innerHTML = `<span class="cur">CHF</span> ${fmt(sum)}`;
  const split = $('monthSplit'), leg = $('monthLegend'); split.innerHTML = ''; leg.innerHTML = '';
  storesInUse().forEach((s) => {
    const v = month.filter((p) => p.store === s).reduce((a, p) => a + (p.total || 0), 0);
    if (v <= 0 && !BASE_STORES.includes(s)) return;
    if (v > 0) { const d = el('div'); d.style.flex = v; d.style.background = storeColor(s); split.appendChild(d); }
    const sp = el('span'); const i = el('i'); i.style.background = storeColor(s);
    sp.appendChild(i); sp.appendChild(document.createTextNode(`${s} ${fmt(v)}`)); leg.appendChild(sp);
  });
  const hl = $('historyList'); hl.innerHTML = '';
  state.purchases.forEach((p) => {
    const li = el('div', 'item' + (storesInUse().indexOf(p.store) % 2 ? '' : ' alt'));
    li.appendChild(el('div', 'qty', p.store[0]));
    const info = el('div', 'info');
    info.appendChild(el('span', 'name', p.store));
    const d = new Date(p.date);
    const n = (p.items || []).reduce((a, i) => a + (i.qty || 1), 0);
    info.appendChild(el('span', 'meta', `${d.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' })} · ${n} ${n === 1 ? 'producto' : 'productos'} · ${p.buyer}`));
    li.appendChild(info);
    li.appendChild(el('span', 'price', fmt(p.total)));
    hl.appendChild(swipeRow(li, `Borrar compra de ${p.store} (CHF ${fmt(p.total)})`, () => {
      if (!confirm(`¿Borrar del historial la compra en ${p.store} de CHF ${fmt(p.total)}?`)) return false;
      DB.deletePurchase(p.id); toast('Compra borrada del historial');
    }));
  });
  $('historyEmpty').classList.toggle('hidden', state.purchases.length > 0);
  $('historyHint').classList.toggle('hidden', !state.purchases.length);
  pista('historyList');
}

/* ---------- Filas deslizables: arrastrar a la izquierda muestra «Eliminar» ---------- */
let filaAbierta = null;
function swipeRow(content, label, onDelete) {
  const row = el('li', 'swipe-row');
  const del = el('button', 'swipe-del'); del.type = 'button'; del.setAttribute('aria-label', label);
  del.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg><span>Eliminar</span>';
  const ABIERTA = -104;
  const mover = (x, anim) => { content.style.transition = anim ? 'transform .22s ease' : 'none'; content.style.transform = `translateX(${x}px)`; };
  const cerrar = () => { mover(0, true); row.classList.remove('abierta'); if (filaAbierta === cerrar) filaAbierta = null; };
  const abrir = () => { if (filaAbierta && filaAbierta !== cerrar) filaAbierta(); mover(ABIERTA, true); row.classList.add('abierta'); filaAbierta = cerrar; };
  del.onclick = () => { if (onDelete() === false) cerrar(); else row.classList.add('saliendo'); };
  let x0 = 0, y0 = 0, dx = 0, base = 0, modo = null;
  content.addEventListener('pointerdown', (e) => { x0 = e.clientX; y0 = e.clientY; dx = 0; modo = null; base = row.classList.contains('abierta') ? ABIERTA : 0; });
  content.addEventListener('pointermove', (e) => {
    if (e.buttons === 0 && e.pointerType === 'mouse') return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!modo) { if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my)) { modo = 'h'; content.setPointerCapture(e.pointerId); } else if (Math.abs(my) > 8) modo = 'v'; }
    if (modo !== 'h') return;
    row.classList.add('moviendo'); dx = mx; mover(Math.min(0, Math.max(ABIERTA * 1.6, base + dx)), false);
  });
  const soltar = () => { if (modo !== 'h') return; modo = 'fin'; row.classList.remove('moviendo'); (base + dx < ABIERTA / 2) ? abrir() : cerrar(); };
  content.addEventListener('pointerup', soltar); content.addEventListener('pointercancel', soltar);
  // un deslizamiento no debe contar como toque en los botones de la fila
  content.addEventListener('click', (e) => { if (modo === 'fin' || (row.classList.contains('abierta') && !e.target.closest('.check'))) { e.stopPropagation(); e.preventDefault(); if (modo !== 'fin') cerrar(); modo = null; } }, true);
  row.append(del, content);
  return row;
}
document.addEventListener('pointerdown', (e) => { if (filaAbierta && !e.target.closest('.swipe-row.abierta')) filaAbierta(); });
// pequeña animación para enseñar que se puede deslizar (las primeras veces)
function pista(listId) {
  const k = 'super.pista.' + listId, n = LS.get(k, 0), first = document.querySelector(`#${listId} .swipe-row .item`);
  if (!first || n >= 3 || pista[listId]) return;
  pista[listId] = true; LS.set(k, n + 1);
  setTimeout(() => first.classList.add('pista'), 400);
}

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

/* ---------- Escaneo ---------- */
function startScan(itemId) {
  state.scanTarget = itemId || null;
  $('camera').value = ''; $('camera').click();
}
$('camera').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0]; if (!file) return;
  const target = state.items.find((i) => i.id === state.scanTarget);
  openSheet({ listId: target ? target.id : null, name: target ? target.name : '', qty: target ? target.qty : 1, price: '', reading: true });
  const img = await downscale(file, 1600);
  $('preview').src = img.url;
  try {
    const res = await readLabel(img.canvas);
    $('ocrStatus').textContent = res.price ? 'Precio encontrado. Revisa y confirma.' : 'No encontré el precio, escríbelo a mano.';
    if (res.price && !$('pPrice').value) $('pPrice').value = res.price;
    if (res.name) {
      if (!$('pName').value) $('pName').value = res.name;
      else { const c = $('ocrNameChip'); c.textContent = `Usar «${res.name}»`; c.classList.remove('hidden'); c.onclick = () => { $('pName').value = res.name; c.classList.add('hidden'); updateAddLabel(); }; }
    }
  } catch (err) {
    console.error(err); $('ocrStatus').textContent = 'No se pudo leer la foto. Escribe el precio a mano.';
  }
  $('sheetTitle').textContent = target ? `Precio de ${target.name}` : 'Producto escaneado';
  updateAddLabel();
});

function downscale(file, max) {
  return new Promise((ok, ko) => {
    const url = URL.createObjectURL(file); const im = new Image();
    im.onload = () => {
      const k = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      const g = c.getContext('2d'); g.drawImage(im, 0, 0, c.width, c.height);
      // escala de grises con más contraste para el OCR
      const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
      for (let i = 0; i < p.length; i += 4) { let y = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]; y = Math.max(0, Math.min(255, (y - 128) * 1.4 + 128)); p[i] = p[i + 1] = p[i + 2] = y; }
      g.putImageData(d, 0, 0);
      ok({ canvas: c, url });
    };
    im.onerror = ko; im.src = url;
  });
}

let worker = null;
async function readLabel(canvas) {
  if (!window.Tesseract) throw new Error('OCR no cargado');
  $('ocrStatus').textContent = 'Leyendo la etiqueta… (la primera vez tarda un poco)';
  if (!worker) worker = await Tesseract.createWorker(['deu', 'fra']);
  // 1.ª lectura: todo el texto (nombre del producto y números)
  await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' });
  const { data } = await worker.recognize(canvas);
  // 2.ª lectura: solo números, buscando texto suelto (lee mejor el precio grande de las etiquetas)
  let nums = null;
  try {
    $('ocrStatus').textContent = 'Buscando el precio…';
    await worker.setParameters({ tessedit_char_whitelist: '0123456789.,-', tessedit_pageseg_mode: '11' });
    nums = (await worker.recognize(canvas)).data;
  } catch (e) { console.warn(e); }
  await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' }).catch(() => {});
  return parseLabel(data, nums);
}

// Letras que el OCR confunde con números en los precios grandes
const OCR_DIGITO = { O: '0', o: '0', D: '0', Q: '0', U: '0', l: '1', I: '1', i: '1', '|': '1', '!': '1', Z: '2', z: '2', S: '5', s: '5', G: '6', b: '6', T: '7', B: '8', g: '9' };
// Precio por 100 g, por kg, por litro… (no es el precio a pagar)
const PRECIO_UNIDAD = /(\d\s*(g|kg|ml|cl|l|st|stk|pce|pc)\b|100\s*g|=|\bpro\b|\bpar\b|\bje\b|\/\s*(kg|l|100))/i;

// Busca el precio (el número escrito más grande, que no sea precio por 100 g / kg) y un nombre probable
function parseLabel(data, nums) {
  const cands = [];
  const revisar = (words, soloNumeros) => (words || []).forEach((w) => {
    const raw = (w.text || '').trim();
    if (!raw || /[()=\/]/.test(raw)) return;                       // «(100g = 0.39)», «1kg/…»
    const linea = (w.line && w.line.text) || '';
    if (PRECIO_UNIDAD.test(linea) && !soloNumeros) return;
    const t = raw.replace(/^(CHF|Fr\.?)/i, '').replace(/[A-Za-z|!]/g, (c) => OCR_DIGITO[c] || '').replace(/[·:'´`]/g, '.');
    const h = w.bbox.y1 - w.bbox.y0;
    let v = null, m;
    if ((m = t.match(/^(\d{1,3})[.,](\d{2})[.,-]?$/))) v = parseFloat(m[1] + '.' + m[2]);
    else if ((m = t.match(/^(\d{1,3})[.,][-–—]$/))) v = parseFloat(m[1]);
    else if ((m = t.match(/^(\d{1,3})(\d{2})$/))) v = parseFloat(m[1] + '.' + m[2]);   // punto no leído: «090» → 0.90
    if (v == null || !(v > 0 && v < 1000)) return;
    const sinPunto = !/[.,]/.test(t);
    cands.push({ v, h: sinPunto ? h * 0.85 : h, sinPunto });
  });
  revisar(data.words, false);
  if (nums) revisar(nums.words, true);
  // descartar números pequeños que están junto a texto de precio por unidad
  const unidades = new Set();
  (data.lines || []).forEach((l) => { if (PRECIO_UNIDAD.test(l.text)) (l.text.match(/\d{1,3}[.,]\d{2}/g) || []).forEach((x) => unidades.add(x.replace(',', '.'))); });
  let best = null;
  cands.forEach((c) => {
    if (unidades.has(fmt(c.v)) && cands.some((o) => o.h > c.h * 1.5 && !unidades.has(fmt(o.v)))) return;
    if (c.sinPunto && cands.some((o) => !o.sinPunto && o.h >= c.h * 0.8)) return;
    if (!best || c.h > best.h) best = c;
  });

  // nombre: la línea de texto más grande (normalmente arriba a la izquierda)
  let name = '';
  const lineas = (data.lines || [])
    .map((l) => ({ t: l.text.trim(), h: l.bbox.y1 - l.bbox.y0, y: l.bbox.y0 }))
    .filter((l) => (l.t.match(/[A-Za-zÀ-ÿ]/g) || []).length >= 4)
    .filter((l) => !/(CHF|Aktion|Prix|Preis|Produit|Produkt|Herkunft|Provenance|Origine|Herstellung|Fabriqu|kg\s*=|100\s*g|pro\s|par\s)/i.test(l.t));
  if (lineas.length) {
    const top = lineas.sort((a, b) => (b.h - a.h) || (a.y - b.y))[0].t;
    name = top.replace(/\d.*$/, '').replace(/[^\wÀ-ÿ%\s.,'-]/g, '').replace(/\s+/g, ' ').replace(/[\s.,-]+$/, '').trim().slice(0, 40);
    if (name.replace(/[^A-Za-zÀ-ÿ]/g, '').length < 3) name = '';
  }
  return { price: best ? fmt(best.v) : '', name };
}

/* ---------- Hoja de confirmación ---------- */
let sheetCtx = {};
function openSheet(o) {
  sheetCtx = o;
  $('sheetTitle').textContent = o.editId ? 'Editar producto' : (o.reading ? 'Leyendo la etiqueta…' : (o.listId ? `Precio de ${o.name} (a mano o con foto)` : 'Producto'));
  $('ocrStatus').textContent = o.reading ? 'Leyendo la etiqueta…' : '';
  $('preview').classList.toggle('hidden', !o.reading); $('preview').removeAttribute('src');
  $('retake').classList.toggle('hidden', !!o.editId);
  $('retake').textContent = o.reading ? 'Otra foto' : '📷 Foto';
  $('ocrNameChip').classList.add('hidden');
  $('pName').value = o.name || ''; $('pPrice').value = o.price ? fmt(o.price) : ''; $('pQty').value = o.qty || 1;
  $('sheetBg').classList.remove('hidden');
  updateAddLabel();
}
function closeSheet() { $('sheetBg').classList.add('hidden'); sheetCtx = {}; }
function cartTotal(exceptId) {
  return state.items.filter((i) => i.status === 'carrito' && i.id !== exceptId).reduce((s, i) => s + (Number(i.price) || 0) * (i.qty || 1), 0);
}
function updateAddLabel() {
  const p = parseFloat(($('pPrice').value || '').replace(',', '.')) || 0, q = parseInt($('pQty').value) || 1;
  $('confirmAdd').textContent = sheetCtx.editId ? `Guardar · CHF ${fmt(p * q)}` : `Añadir · CHF ${fmt(p * q)}`;
  // cómo queda la cuenta con este producto
  const nuevo = cartTotal(sheetCtx.editId) + p * q, budget = Number(state.home.budget) || 0, b = $('budgetHint');
  b.className = 'budget-hint';
  if (!p) { b.textContent = budget ? `Tienes CHF ${fmt(budget - cartTotal(sheetCtx.editId))} disponibles` : ''; return; }
  if (!budget) b.textContent = `Total quedaría en CHF ${fmt(nuevo)}`;
  else if (nuevo > budget) { b.classList.add('over'); b.textContent = `⚠ Con esto te pasas CHF ${fmt(nuevo - budget)} (total CHF ${fmt(nuevo)} de ${fmt(budget)})`; }
  else b.textContent = `Total quedaría en CHF ${fmt(nuevo)} · te quedan CHF ${fmt(budget - nuevo)}`;
  const c = comparar({ name: $('pName').value }, preciosConocidos(), state.home.store, p);
  if (c && c.caro) b.textContent += ` · ${c.txt}`;
}
$('pPrice').oninput = updateAddLabel; $('pQty').oninput = updateAddLabel; $('pName').oninput = updateAddLabel;
$('qMinus').onclick = () => { $('pQty').value = Math.max(1, (parseInt($('pQty').value) || 1) - 1); updateAddLabel(); };
$('qPlus').onclick = () => { $('pQty').value = (parseInt($('pQty').value) || 1) + 1; updateAddLabel(); };
$('sheetCancel').onclick = closeSheet;
$('sheetBg').onclick = (e) => { if (e.target === $('sheetBg')) closeSheet(); };
$('retake').onclick = () => { const t = sheetCtx.listId; closeSheet(); startScan(t); };
$('confirmAdd').onclick = () => {
  const name = $('pName').value.trim();
  const price = parseFloat(($('pPrice').value || '').replace(',', '.'));
  const qty = Math.max(1, parseInt($('pQty').value) || 1);
  if (!name) return toast('Escribe el nombre del producto.');
  if (!(price >= 0)) return toast('Escribe el precio.');
  const patch = { name, price, qty, status: 'carrito', boughtBy: me(), store: state.home.store };
  if (sheetCtx.editId) DB.updateItem(sheetCtx.editId, patch);
  else if (sheetCtx.listId) DB.updateItem(sheetCtx.listId, patch);
  else DB.addItem({ ...patch, addedBy: me() });
  const budget = Number(state.home.budget) || 0, nuevo = cartTotal(sheetCtx.editId) + price * qty;
  toast(budget && nuevo > budget ? `⚠ Te pasas del presupuesto por CHF ${fmt(nuevo - budget)}` : `+ CHF ${fmt(price * qty)} · ${name}`);
  closeSheet();
};

/* ---------- Acciones ---------- */
$('addForm').onsubmit = (e) => {
  e.preventDefault();
  const name = $('newItem').value.trim(); if (!name) return;
  DB.addItem({ name, qty: Math.max(1, parseInt($('newQty').value) || 1), status: 'pendiente', addedBy: me(), price: null });
  $('newItem').value = ''; $('newQty').value = 1; $('newItem').focus();
};
$('openSetup').onclick = showSetup;
$('scanFree').onclick = () => startScan(null);
$('payBtn').onclick = () => {
  const cart = state.items.filter((i) => i.status === 'carrito'); if (!cart.length) return;
  const total = cart.reduce((s, i) => s + (i.price || 0) * (i.qty || 1), 0);
  if (!confirm(`¿Guardar la compra en ${state.home.store} por CHF ${fmt(total)}?`)) return;
  DB.checkout({
    store: state.home.store, total: Math.round(total * 100) / 100, buyer: me(), date: Date.now(),
    items: cart.map((i) => ({ name: i.name, qty: i.qty || 1, price: i.price })),  // sirve también para comparar precios
  }, cart.map((i) => i.id));
  toast('Compra guardada en el historial');
  setTab('historial');
};
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
function setTab(t) {
  state.tab = t;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  ['lista', 'carrito', 'historial'].forEach((x) => $('tab-' + x).classList.toggle('hidden', x !== t));
  if (t === 'carrito') pista('cartList'); if (t === 'historial') pista('historyList');
  window.scrollTo(0, 0);
}
$('budgetChip').onclick = () => $('openSettings').onclick();
$('openSettings').onclick = () => {
  const b = prompt('¿Cuánto dinero tienes para esta compra? (CHF, deja vacío para quitarlo)', state.home.budget || '');
  if (b == null) return;
  DB.setHome({ budget: parseFloat(b.replace(',', '.')) || 0 });
};

let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2600); }

/* ---------- Arranque ---------- */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (!state.cfg) showSetup();
else { $('app').classList.remove('hidden'); DB.init(); }
