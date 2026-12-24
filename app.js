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
const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
function preciosConocidos() {
  const m = {};   // nombre → tienda → {precio, fecha}
  const poner = (name, store, price, date, units) => {
    if (!store || !(price > 0)) return; const k = norm(name); if (!k) return;
    const t = (m[k] = m[k] || {});
    if (!t[store] || t[store].fecha <= date) t[store] = { precio: Number(price), fecha: date, unidades: Number(units) > 0 ? Number(units) : 0 };
  };
  [...state.purchases].sort((a, b) => a.date - b.date).forEach((p) => (p.items || []).forEach((i) => poner(i.name, p.store, i.price, p.date, i.units)));
  state.items.filter((i) => i.status === 'carrito').forEach((i) => poner(i.name, i.store, i.price, Date.now(), i.units));
  return m;
}
// Texto corto: dónde está más barato que aquí (o dónde lo compraron antes)
// Si se sabe cuántas unidades trae el paquete, compara por unidad (ej. caja de 6 vs caja de 10)
const porUnidad = (v) => v.precio / v.unidades;
function comparar(it, precios, tiendaActual, precioAqui, unidadesAqui) {
  const t = precios[norm(it.name)]; if (!t) return null;
  const otras = Object.entries(t).filter(([s]) => s !== tiendaActual).sort((a, b) => a[1].precio - b[1].precio);
  if (!otras.length) return null;
  const actual = t[tiendaActual];
  const aqui = precioAqui || (actual && actual.precio);
  const uAqui = precioAqui ? Number(unidadesAqui) || 0 : (actual && actual.unidades) || 0;
  if (aqui) {
    const conU = uAqui ? otras.filter(([, v]) => v.unidades).sort((a, b) => porUnidad(a[1]) - porUnidad(b[1])) : [];
    if (conU.length) {
      const [s, v] = conU[0], pu = aqui / uAqui;
      if (porUnidad(v) < pu - 0.004) return { txt: `💡 Por unidad, más barato en ${s}: ${fmt(porUnidad(v))} c/u (aquí ${fmt(pu)})`, caro: true };
      return null;
    }
    const [s, { precio }] = otras[0];
    if (precio < aqui - 0.004) return { txt: `💡 Más barato en ${s}: ${fmt(precio)} (−${fmt(aqui - precio)})`, caro: true };
    return null;   // aquí ya es igual o más barato
  }
  return { txt: `💡 Último precio: ${otras.slice(0, 2).map(([s2, v]) => `${s2} ${fmt(v.precio)}${v.unidades ? ` (${v.unidades} u.)` : ''}`).join(' · ')}`, caro: false };
}

/* ---------- Tus productos: todo lo que alguna vez pusieron en la lista ---------- */
function catalogo() {
  const m = {};
  const add = (name, n, ts) => {
    const k = norm(name); if (!k) return;
    const c = m[k] || (m[k] = { name, n: 0, ts: -1 }); c.n += n;
    if (ts >= c.ts) { c.ts = ts; c.name = name; }
  };
  (state.home.productos || []).forEach((n) => add(n, 0, 0));
  state.purchases.forEach((p) => (p.items || []).forEach((i) => add(i.name, 1, p.date)));
  state.items.forEach((i) => add(i.name, 0, i.ts || 0));
  const ocultos = new Set(state.home.ocultos || []);
  return Object.entries(m).filter(([k]) => !ocultos.has(k)).map(([k, v]) => ({ k, ...v }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'es'));
}
function recordarProducto(name) {
  const k = norm(name); if (!k) return;
  const prods = state.home.productos || [], ocultos = state.home.ocultos || [];
  const patch = {};
  if (!prods.some((n) => norm(n) === k)) patch.productos = [...prods, name].slice(-400);
  if (ocultos.includes(k)) patch.ocultos = ocultos.filter((x) => x !== k);
  if (Object.keys(patch).length) DB.setHome(patch);
}
function anadirALista(name, qty) {
  const k = norm(name);
  const ya = state.items.find((i) => i.status !== 'carrito' && norm(i.name) === k);
  if (ya) { const q = (ya.qty || 1) + qty; DB.updateItem(ya.id, { qty: q }); toast(`${ya.name}: ${q}`); }
  else { DB.addItem({ name, qty, status: 'pendiente', addedBy: me(), price: null }); toast(`«${name}» añadido`); }
  recordarProducto(name);
}
const notaDe = (name) => ((state.home.notas || {})[norm(name)] || '').trim();
function guardarNota(name, text) {
  const k = norm(name); if (!k) return;
  const t = (text || '').trim().slice(0, 200);
  if (((state.home.notas || {})[k] || '') === t) return;
  DB.setHome({ notas: { ...(state.home.notas || {}), [k]: t } });
}

/* Ventana «Tus productos»: marcar varios y ver cuánto cuestan en la tienda elegida */
let editandoCatalogo = false;
const marcados = new Set();   // se conserva al cambiar de tienda
const precioEn = (precios, k, store) => ((precios[k] || {})[store] || {}).precio || 0;

function renderCatalog() {
  const all = catalogo();
  $('openProducts').classList.toggle('hidden', !all.length);
  $('openProducts').textContent = `⭐ Tus productos (${all.length}) ›`;
  $('listTitle').classList.toggle('hidden', !all.length);
  if ($('prodScreen').classList.contains('hidden')) return;

  const store = state.home.store || 'Coop', precios = preciosConocidos();
  renderStores($('prodStores'), store);
  const puestos = new Map(state.items.map((i) => [norm(i.name), i.status]));
  [...marcados].forEach((k) => { if (puestos.has(k) || !all.some((c) => c.k === k)) marcados.delete(k); });

  const q = norm($('prodSearch').value);
  const lista = q ? all.filter((c) => c.k.includes(q)) : all;
  const box = $('prodList'); box.innerHTML = '';
  lista.forEach((c) => {
    const estado = puestos.get(c.k), dentro = !!estado && !editandoCatalogo, sel = marcados.has(c.k);
    const b = el('button', 'prod-row' + (editandoCatalogo ? ' editing' : dentro ? ' in' : sel ? ' sel' : '')); b.type = 'button';
    b.disabled = dentro;
    if (editandoCatalogo) b.setAttribute('aria-label', `Quitar ${c.name} de tus productos`);
    else { b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', dentro || sel); }
    b.appendChild(el('span', 'box', editandoCatalogo ? '✕' : dentro || sel ? '✓' : ''));
    const n = el('span', 'name', c.name);
    if (dentro) n.appendChild(el('small', null, estado === 'carrito' ? 'ya en el carrito' : 'ya en la lista'));
    b.appendChild(n);
    const p = precioEn(precios, c.k, store);
    b.appendChild(el('span', p ? 'price' : 'price none', p ? `CHF ${fmt(p)}` : 'sin precio'));
    b.onclick = () => {
      if (editandoCatalogo) { DB.setHome({ ocultos: [...(state.home.ocultos || []), c.k] }); return; }
      if (sel) marcados.delete(c.k); else marcados.add(c.k);
      renderCatalog();
    };
    box.appendChild(b);
  });
  if (!lista.length) box.appendChild(el('div', 'empty', q ? 'No hay productos con ese nombre.' : 'Todavía no hay productos.'));

  $('prodEdit').textContent = editandoCatalogo ? 'Listo' : 'Editar';
  const conPrecio = [...marcados].map((k) => precioEn(precios, k, store)).filter((p) => p);
  const sinPrecio = marcados.size - conPrecio.length;
  $('prodAdd').disabled = !marcados.size;
  $('prodAdd').textContent = marcados.size
    ? `Añadir ${marcados.size} a la lista · aprox. CHF ${fmt(conPrecio.reduce((s, p) => s + p, 0))}`
    : 'Marca los productos que quieres';
  if (sinPrecio) $('prodAdd').appendChild(el('small', null, `${sinPrecio} sin precio en ${store}`));
}
function cerrarProductos() { $('prodScreen').classList.add('hidden'); editandoCatalogo = false; $('prodSearch').value = ''; }
$('openProducts').onclick = () => { $('prodScreen').classList.remove('hidden'); renderCatalog(); $('prodList').scrollTop = 0; };
$('prodClose').onclick = cerrarProductos;
$('prodEdit').onclick = () => { editandoCatalogo = !editandoCatalogo; if (editandoCatalogo) toast('Toca un producto para quitarlo de «Tus productos»'); renderCatalog(); };
$('prodSearch').addEventListener('input', () => renderCatalog());
$('prodAdd').onclick = () => {
  const elegidos = catalogo().filter((c) => marcados.has(c.k));
  if (!elegidos.length) return;
  marcados.clear(); cerrarProductos();
  elegidos.forEach((c) => { DB.addItem({ name: c.name, qty: 1, status: 'pendiente', addedBy: me(), price: null }); recordarProducto(c.name); });
  toast(elegidos.length === 1 ? `«${elegidos[0].name}» añadido` : `${elegidos.length} productos añadidos a la lista`);
};

/* Tabla de precios en la hoja del producto */
function renderCmp() {
  const name = $('pName').value;
  const t = preciosConocidos()[norm(name)] || {};
  const filas = Object.entries(t);
  $('cmpBox').classList.toggle('hidden', !filas.length);
  const rows = $('cmpRows'); rows.innerHTML = '';
  if (!filas.length) return;
  const conU = filas.filter(([, v]) => v.unidades);
  const mejorU = conU.length >= 2 ? [...conU].sort((a, b) => porUnidad(a[1]) - porUnidad(b[1]))[0][0] : null;
  const mejorP = filas.length >= 2 ? [...filas].sort((a, b) => a[1].precio - b[1].precio)[0][0] : null;
  const mejor = mejorU || mejorP;
  filas.sort((a, b) => (a[0] === mejor ? -1 : b[0] === mejor ? 1 : 0) || a[1].precio - b[1].precio).forEach(([s, v]) => {
    const r = el('div', 'cmp-row' + (s === mejor ? ' best' : ''));
    r.appendChild(el('span', 's', s));
    r.appendChild(el('span', 'p', fmt(v.precio)));
    const fecha = new Date(v.fecha).toLocaleDateString('es', { day: 'numeric', month: 'short' });
    const u = el('span', 'u'); u.innerHTML = `${v.unidades ? `paquete de ${v.unidades}` : 'unidades: ?'}<br>${fecha}`; r.appendChild(u);
    const pu = el('span', 'pu');
    if (v.unidades) { pu.textContent = fmt(porUnidad(v)); pu.appendChild(el('small', null, 'por unidad')); }
    r.appendChild(pu);
    rows.appendChild(r);
  });
  const w = $('cmpWin'); w.classList.add('hidden');
  if (mejorU && mejorP && mejorU !== mejorP && t[mejorP].unidades) {
    const dif = porUnidad(t[mejorP]) - porUnidad(t[mejorU]);
    w.textContent = `✅ ${mejorP} parece más barato, pero por unidad ${mejorU} sale ${fmt(dif)} menos.`; w.classList.remove('hidden');
  } else if (mejor) {
    w.textContent = `✅ Más barato ${mejorU ? 'por unidad' : ''} en ${mejor}`.replace('  ', ' '); w.classList.remove('hidden');
  }
}

/* ---------- Render ---------- */
function renderStores(box, store) {
  box.innerHTML = '';
  allStores().forEach((s) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = s; b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', s === store); b.onclick = () => DB.setHome({ store: s });
    box.appendChild(b);
  });
}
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
  const st = $('stores');
  renderStores(st, store);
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
  let estimado = 0, sinPrecio = 0;   // solo informativo: no se guarda en los productos
  pending.forEach((it) => {
    const li = el('li', 'item' + (it.addedBy === state.cfg.name2 ? ' alt' : ''));
    const qb = el('button', 'qty', `${it.qty || 1}×`); qb.type = 'button';
    qb.setAttribute('aria-label', `Cantidad de ${it.name}: ${it.qty || 1}. Toca para quitar uno`);
    qb.onclick = () => { if ((it.qty || 1) > 1) { const q = it.qty - 1; DB.updateItem(it.id, { qty: q }); toast(`${it.name}: ${q}`); } };
    li.appendChild(qb);
    const info = el('button', 'info'); info.type = 'button';
    info.appendChild(el('span', 'name', it.name));
    info.appendChild(el('span', 'meta', `Añadido por ${it.addedBy || '—'}`));
    const p = precioEn(precios, norm(it.name), store);
    if (p) estimado += p * (it.qty || 1); else sinPrecio++;
    info.appendChild(el('span', p ? 'est' : 'est none', p ? `CHF ${fmt(p * (it.qty || 1))}` : 'sin precio'));
    const cmpL = comparar(it, precios, store, 0); if (cmpL) info.appendChild(el('span', 'compare' + (cmpL.caro ? ' caro' : ''), cmpL.txt));
    const notaL = notaDe(it.name); if (notaL) info.appendChild(el('span', 'note', '📝 ' + notaL));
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
  $('estimate').classList.toggle('hidden', !pending.length);
  $('estimate').textContent = `Estimado en ${store}: CHF ${fmt(estimado)}${sinPrecio ? ` (${sinPrecio} sin precio)` : ''}`;
  $('listTitle').firstChild.textContent = `En la lista (${pending.length})`;
  renderCatalog();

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
    info.appendChild(el('span', 'meta', `${fmt(it.price)} c/u${it.units ? ` · paquete de ${it.units}` : ''} · ${it.boughtBy || ''}`));
    const cmpC = comparar(it, precios, it.store || store, Number(it.price), it.units); if (cmpC) info.appendChild(el('span', 'compare caro', cmpC.txt));
    const notaC = notaDe(it.name); if (notaC) info.appendChild(el('span', 'note', '📝 ' + notaC));
    info.onclick = () => openSheet({ editId: it.id, name: it.name, price: it.price, qty: it.qty, units: it.units });
    li.appendChild(info);
    li.appendChild(el('span', 'price', fmt((it.price || 0) * (it.qty || 1))));
    const back = el('button', 'del', '↩'); back.setAttribute('aria-label', `Devolver ${it.name} a la lista`);
    back.onclick = () => DB.updateItem(it.id, { status: 'pendiente', price: null, boughtBy: null, enMano: false, units: null });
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
    const precios = await readLabel(img.canvas);
    $('ocrStatus').textContent = precios.length ? 'Precio encontrado. Revisa y confirma.' : 'No encontré el precio con seguridad. Escríbelo a mano o toma la foto más cerca de la etiqueta.';
    if (precios.length) $('pPrice').value = precios[0];
    mostrarOtrosPrecios(precios.slice(1, 4));
  } catch (err) {
    console.error(err); $('ocrStatus').textContent = 'No se pudo leer la foto. Escribe el precio a mano.';
  }
  $('sheetTitle').textContent = target ? `Precio de ${target.name}` : 'Producto escaneado';
  updateAddLabel();
});
// Si la foto tiene otros números que podrían ser el precio, se muestran para elegirlos con un toque
function mostrarOtrosPrecios(lista) {
  const box = $('priceChips'); box.innerHTML = '';
  box.classList.toggle('hidden', !lista.length);
  if (!lista.length) return;
  box.appendChild(el('span', null, '¿Era otro?'));
  lista.forEach((p) => {
    const b = el('button', null, p); b.type = 'button';
    b.onclick = () => { const antes = $('pPrice').value; $('pPrice').value = p; b.textContent = antes; updateAddLabel(); };
    box.appendChild(b);
  });
}

function downscale(file, max) {
  return new Promise((ok, ko) => {
    const url = URL.createObjectURL(file); const im = new Image();
    im.onload = () => {
      const k = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, c.width, c.height);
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
// Solo lee números. Devuelve los posibles precios, el más probable primero.
async function readLabel(canvas) {
  if (!window.Tesseract) throw new Error('OCR no cargado');
  $('ocrStatus').textContent = 'Leyendo el precio… (la primera vez tarda un poco)';
  if (!worker) worker = await Tesseract.createWorker('eng');
  const px = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, W = canvas.width, H = canvas.height;
  const gris = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? null : px[(y * W + x) * 4];
  await worker.setParameters({ tessedit_char_whitelist: '0123456789.,-', tessedit_pageseg_mode: '11' });
  let precios = parsePrices((await worker.recognize(canvas)).data, gris);
  if (!precios.length) {   // segundo intento leyendo la foto como bloque de texto
    await worker.setParameters({ tessedit_char_whitelist: '0123456789.,-', tessedit_pageseg_mode: '3' });
    precios = parsePrices((await worker.recognize(canvas)).data, gris);
  }
  return precios;
}

/* El precio es el número grande, leído con seguridad, sobre la etiqueta clara.
   Antes se elegía solo el número más grande, y la textura de la fruta, el pan o la pared
   se leía como números enormes (101.45, 3.53). Ahora:
   - se descartan las lecturas dudosas (confianza baja),
   - se juntan los trozos de un mismo número (la cursiva de Denner partía «0.9» y «0»),
   - el número tiene que estar sobre fondo claro (la etiqueta),
   - en Suiza los precios terminan en 0 o 5. */
function parsePrices(data, gris) {
  const words = (data.words || []).filter((w) => w.confidence >= 50 && (w.text || '').trim())
    .sort((a, b) => a.bbox.x0 - b.bbox.x0);
  const toks = [];
  words.forEach((w) => {
    const b = { ...w.bbox }, h = b.y1 - b.y0, t = w.text.trim();
    const p = toks.find((q) => {
      const qh = q.b.y1 - q.b.y0, ov = Math.min(q.b.y1, b.y1) - Math.max(q.b.y0, b.y0);
      return ov > 0.6 * Math.min(h, qh) && Math.abs(h - qh) < 0.45 * Math.max(h, qh) && b.x0 - q.b.x1 < 0.4 * Math.max(h, qh) && b.x0 > q.b.x1 - 0.3 * h;
    });
    if (p) { p.t += t; p.b.x1 = Math.max(p.b.x1, b.x1); p.b.y0 = Math.min(p.b.y0, b.y0); p.b.y1 = Math.max(p.b.y1, b.y1); p.c = Math.min(p.c, w.confidence); }
    else toks.push({ t, b, c: w.confidence });
  });
  const cands = [];
  toks.forEach(({ t, b, c }) => {
    const h = b.y1 - b.y0; let v = null, m, k = 1;
    if ((m = t.match(/^(\d{1,3})[.,](\d{1,2})[.,-]*$/))) v = parseFloat(m[1] + '.' + m[2].padEnd(2, '0'));   // 0.90  12,95  0.9
    else if ((m = t.match(/^(\d{1,3})[.,]-+$/))) v = parseFloat(m[1]);                                      // 5.-
    else if ((m = t.match(/^(\d{1,2})(\d{2})$/)) && c >= 80) { v = parseFloat(m[1] + '.' + m[2]); k = 0.8; } // 090 (punto no leído)
    if (v == null || !(v > 0 && v < 500)) return;
    if (Math.round(v * 100) % 5) k *= 0.5;
    if (gris) {
      const pad = Math.round(h * 0.15); let claros = 0, n = 0;
      for (let y = b.y0 - pad; y < b.y1 + pad; y += 2) for (let x = b.x0 - pad; x < b.x1 + pad; x += 2) { const g = gris(x, y); if (g == null) continue; n++; if (g > 165) claros++; }
      if (n && claros / n < 0.4) k *= 0.25;
    }
    cands.push({ v, score: h * (c / 100) * k });
  });
  cands.sort((a, b) => b.score - a.score);
  const vistos = new Set();
  return cands.filter((x) => !vistos.has(x.v) && vistos.add(x.v)).map((x) => fmt(x.v));
}

/* ---------- Hoja de confirmación ---------- */
let sheetCtx = {};
function openSheet(o) {
  sheetCtx = o;
  $('sheetTitle').textContent = o.editId ? 'Editar producto' : (o.reading ? 'Leyendo la etiqueta…' : (o.listId ? `Precio de ${o.name} (a mano o con foto)` : 'Producto'));
  $('ocrStatus').textContent = o.reading ? 'Leyendo la etiqueta…' : '';
  $('priceChips').classList.add('hidden'); $('priceChips').innerHTML = '';
  $('preview').classList.toggle('hidden', !o.reading); $('preview').removeAttribute('src');
  $('retake').classList.toggle('hidden', !!o.editId);
  $('retake').textContent = o.reading ? 'Otra foto' : '📷 Foto';
  $('ocrNameChip').classList.add('hidden');
  $('pName').value = o.name || ''; $('pPrice').value = o.price ? fmt(o.price) : ''; $('pQty').value = o.qty || 1;
  const previo = (preciosConocidos()[norm(o.name)] || {})[state.home.store];
  $('pUnits').value = o.units || (previo && previo.unidades) || '';
  $('pNote').value = notaDe(o.name || ''); notaTocada = false;
  $('sheetBg').classList.remove('hidden');
  updateAddLabel();
}
let notaTocada = false;
function closeSheet() {
  if (notaTocada && $('pName').value.trim()) guardarNota($('pName').value.trim(), $('pNote').value);
  $('sheetBg').classList.add('hidden'); sheetCtx = {}; notaTocada = false;
}
$('pNote').oninput = () => { notaTocada = true; };
function cartTotal(exceptId) {
  return state.items.filter((i) => i.status === 'carrito' && i.id !== exceptId).reduce((s, i) => s + (Number(i.price) || 0) * (i.qty || 1), 0);
}
function updateAddLabel() {
  const p = parseFloat(($('pPrice').value || '').replace(',', '.')) || 0, q = parseInt($('pQty').value) || 1;
  const u = parseInt($('pUnits').value) || 0;
  renderCmp();
  // precio por unidad de lo que tienes en la mano, comparado con lo pagado en otras tiendas
  const uh = $('unitHint');
  if (p && u > 1) {
    const t = preciosConocidos()[norm($('pName').value)] || {};
    const otras = Object.entries(t).filter(([s, v]) => s !== state.home.store && v.unidades).sort((a, b) => porUnidad(a[1]) - porUnidad(b[1]));
    uh.textContent = `= ${fmt(p / u)} por unidad` + (otras.length ? ` · en ${otras[0][0]} pagaste ${fmt(porUnidad(otras[0][1]))}` : '');
    uh.classList.remove('hidden');
  } else uh.classList.add('hidden');
  $('confirmAdd').textContent = sheetCtx.editId ? `Guardar · CHF ${fmt(p * q)}` : `Añadir · CHF ${fmt(p * q)}`;
  // cómo queda la cuenta con este producto
  const nuevo = cartTotal(sheetCtx.editId) + p * q, budget = Number(state.home.budget) || 0, b = $('budgetHint');
  b.className = 'budget-hint';
  if (!p) { b.textContent = budget ? `Tienes CHF ${fmt(budget - cartTotal(sheetCtx.editId))} disponibles` : ''; return; }
  if (!budget) b.textContent = `Total quedaría en CHF ${fmt(nuevo)}`;
  else if (nuevo > budget) { b.classList.add('over'); b.textContent = `⚠ Con esto te pasas CHF ${fmt(nuevo - budget)} (total CHF ${fmt(nuevo)} de ${fmt(budget)})`; }
  else b.textContent = `Total quedaría en CHF ${fmt(nuevo)} · te quedan CHF ${fmt(budget - nuevo)}`;
  const c = comparar({ name: $('pName').value }, preciosConocidos(), state.home.store, p, u);
  if (c && c.caro) b.textContent += ` · ${c.txt}`;
}
$('pPrice').oninput = updateAddLabel; $('pQty').oninput = updateAddLabel; $('pUnits').oninput = updateAddLabel;
$('pName').oninput = () => { if (!notaTocada) $('pNote').value = notaDe($('pName').value); updateAddLabel(); };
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
  const units = parseInt($('pUnits').value) || null;
  const patch = { name, price, qty, units, status: 'carrito', boughtBy: me(), store: state.home.store };
  if (notaTocada) { guardarNota(name, $('pNote').value); notaTocada = false; }
  recordarProducto(name);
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
  anadirALista(name, Math.max(1, parseInt($('newQty').value) || 1));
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
    items: cart.map((i) => ({ name: i.name, qty: i.qty || 1, price: i.price, units: i.units || null })),  // sirve también para comparar precios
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
