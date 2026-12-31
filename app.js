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
  updateItem(id, patch, siNoExiste) {
    if (this.mode === 'firebase') return this.root.collection('items').doc(id).update(patch)
      .catch((e) => (siNoExiste && e.code === 'not-found' ? siNoExiste() : syncErr(e)));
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
function syncErr(e) { console.error(e); $('syncState').classList.add('error'); $('syncState').textContent = '⚠ Error de sincronización: ' + (e.message || e); }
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
function preciosConocidos(sinId) {
  const m = {};   // nombre → tienda → {precio, fecha}
  const poner = (name, store, price, date, units) => {
    if (!store || !(price > 0)) return; const k = norm(name); if (!k) return;
    const t = (m[k] = m[k] || {});
    if (!t[store] || t[store].fecha <= date) t[store] = { precio: Number(price), fecha: date, unidades: Number(units) > 0 ? Number(units) : 0 };
  };
  [...state.purchases].sort((a, b) => a.date - b.date).forEach((p) => (p.items || []).forEach((i) => poner(i.name, p.store, i.price, p.date, i.units)));
  state.items.filter((i) => i.status === 'carrito' && i.id !== sinId).forEach((i) => poner(i.name, i.store, i.price, Date.now(), i.units));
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
    cam.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';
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
    info.onclick = () => openSheet({ editId: it.id, name: it.name, price: it.price, qty: it.qty, units: it.units, store: it.store });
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

/* ---------- Escaneo: la foto solo sirve para leer el PRECIO ---------- */
let retakeSheet = null;   // hoja que pidió «Otra foto»
function startScan(itemId) {
  const it = state.items.find((i) => i.id === itemId);
  state.scanTarget = it ? { id: it.id, name: it.name, qty: it.qty || 1 } : null;
  retakeSheet = null;
  $('camera').value = ''; $('camera').click();
}
$('camera').addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0]; if (!file) return;
  if (retakeSheet) {
    if (retakeSheet !== sheetCtx) return;   // esa hoja ya no está
    retakeSheet = null;
    quitarFoto(); ponerPrecio(''); sheetCtx.userPrice = false; sheetCtx.tecleado = sheetCtx.fallo = null; mostrarPrecios([]); rellenarRegistrado(); updateAddLabel();
  } else {
    const t = state.scanTarget;
    openSheet({ listId: t ? t.id : null, name: t ? t.name : '', qty: t ? t.qty : 1, price: '', reading: true });
  }
  $('retake').textContent = 'Otra foto';
  leerFoto(file);
});

// Cada lectura tiene su número: si se cierra la hoja, se cambia de producto o de foto, se descarta
function nuevaLectura() {
  const hoja = sheetCtx, n = ++hoja.scan;
  hoja.fallo = null;
  return () => sheetCtx === hoja && hoja.scan === n;
}

function quitarFoto() {
  const img = $('preview'), url = img.getAttribute('src');
  if (url) URL.revokeObjectURL(url);
  img.removeAttribute('src'); img.onload = img.onerror = null;
  $('photoBox').classList.add('hidden'); $('photoHint').classList.add('hidden'); $('selBox').classList.add('hidden');
}
function cargarFoto(file) {
  const img = $('preview');
  return new Promise((ok, ko) => {
    img.onload = () => ok(img); img.onerror = () => ko(new Error('foto ilegible'));
    img.src = URL.createObjectURL(file);
    $('photoBox').classList.remove('hidden');
  });
}

async function leerFoto(file) {
  const vale = nuevaLectura();
  const titulo = () => { $('sheetTitle').textContent = $('pName').value ? `Precio de ${$('pName').value}` : 'Producto escaneado'; };
  $('sheetTitle').textContent = 'Leyendo la etiqueta…'; $('ocrStatus').textContent = 'Leyendo la etiqueta…';
  try {
    const img = await cargarFoto(file);
    if (!vale()) return;
    $('photoHint').classList.remove('hidden');
    const r = await enCola(() => analizar(img, null, vale));
    if (!vale()) return;
    const reg = registrado();
    const d = decidir(r, reg && reg.precio);
    if (d.auto && !sheetCtx.userPrice) {
      ponerPrecio(d.auto);
      mostrarPrecios([]);
      $('ocrStatus').textContent = 'Precio leído. Revísalo y confirma.';
    } else {
      const ops = d.auto ? [{ v: d.auto }, ...d.opciones.filter((o) => o.v !== d.auto)] : d.opciones;
      mostrarPrecios(ops);
      $('ocrStatus').textContent = ops.length ? 'No estoy seguro: toca el precio correcto, tócalo en la foto o escríbelo.'
        : 'No pude leer el precio con seguridad. Toca el precio en la foto o escríbelo.';
      if (!d.auto) sheetCtx.fallo = $('ocrStatus').textContent;
    }
  } catch (err) {
    if (!vale()) return;
    mensajeError(err);
    sheetCtx.fallo = $('ocrStatus').textContent;
  }
  titulo(); updateAddLabel();
}
function mensajeError(err) {
  console.error(err);
  $('ocrStatus').textContent = err && err.lector
    ? 'El lector no cargó (revisa la señal). Escribe el precio, o toca la foto para probar otra vez.'
    : 'No pude leer la foto. Toca el precio en la foto, haz otra o escríbelo a mano.';
}

// Botones grandes con los posibles precios
function mostrarPrecios(lista) {
  const box = $('priceChips'); box.innerHTML = '';
  box.classList.toggle('hidden', !lista.length);
  if (!lista.length) return;
  box.appendChild(el('span', null, '¿Cuál es el precio?'));
  lista.slice(0, 4).forEach((o) => {
    const b = el('button', null, o.v); b.type = 'button'; b.dataset.v = o.v;
    if (o.unidad) b.appendChild(el('small', null, 'por kg / 100 g / litro'));
    b.onclick = () => {
      ponerPrecio(o.v); sheetCtx.userPrice = true;
      box.querySelectorAll('button').forEach((x) => x.classList.toggle('sel-chip', x === b));
      updateAddLabel();
    };
    box.appendChild(b);
  });
}

/* Tocar o enmarcar el precio en la foto: se lee solo ese trozo, ampliado */
// Pasa de la pantalla a píxeles de la foto (object-fit:contain deja márgenes)
function puntoEnFoto(e) {
  const img = $('preview'), r = img.getBoundingClientRect();
  const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
  return {
    x: (e.clientX - r.left - (r.width - img.naturalWidth * k) / 2) / k,
    y: (e.clientY - r.top - (r.height - img.naturalHeight * k) / 2) / k,
    px: e.clientX - r.left, py: e.clientY - r.top,
  };
}
let gesto = null;
$('preview').addEventListener('pointerdown', (e) => {
  if (!$('preview').naturalWidth) return;
  e.preventDefault(); $('preview').setPointerCapture(e.pointerId);
  gesto = puntoEnFoto(e);
});
$('preview').addEventListener('pointermove', (e) => {
  if (!gesto) return;
  const p = puntoEnFoto(e), s = $('selBox');
  if (Math.hypot(p.px - gesto.px, p.py - gesto.py) < 12) return;
  s.classList.remove('hidden');
  Object.assign(s.style, { left: Math.min(p.px, gesto.px) + 'px', top: Math.min(p.py, gesto.py) + 'px', width: Math.abs(p.px - gesto.px) + 'px', height: Math.abs(p.py - gesto.py) + 'px' });
});
$('preview').addEventListener('pointercancel', () => { gesto = null; $('selBox').classList.add('hidden'); });
$('preview').addEventListener('pointerup', (e) => {
  if (!gesto) return;
  const a = gesto, b = puntoEnFoto(e), img = $('preview'), W = img.naturalWidth, H = img.naturalHeight; gesto = null;
  if (Math.hypot(b.px - a.px, b.py - a.py) < 12) {
    $('selBox').classList.add('hidden');
    if (b.x >= 0 && b.y >= 0 && b.x <= W && b.y <= H) leerZona({ x: b.x, y: b.y });
  } else {
    const x0 = Math.max(0, Math.min(a.x, b.x)), y0 = Math.max(0, Math.min(a.y, b.y));
    const x1 = Math.min(W, Math.max(a.x, b.x)), y1 = Math.min(H, Math.max(a.y, b.y));
    if (x1 - x0 > 20 && y1 - y0 > 20) leerZona({ rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
  }
});
async function leerZona({ x, y, rect }) {
  const vale = nuevaLectura(), img = $('preview'), W = img.naturalWidth, H = img.naturalHeight, L = Math.max(W, H);
  // lo escrito a mano se recuerda, aunque otro toque llegue mientras esta lectura sigue en marcha
  if (sheetCtx.userPrice) sheetCtx.tecleado = $('pPrice').value;
  const antes = $('pPrice').value, autoAntes = sheetCtx.auto, manual = sheetCtx.userPrice || (!!antes && antes === sheetCtx.tecleado);
  sheetCtx.userPrice = false;   // tocar la foto es pedir esa lectura
  $('ocrStatus').textContent = 'Leyendo esa parte…';
  const zona = (cx, cy, w, h) => {
    const x0 = Math.max(0, cx - w / 2), y0 = Math.max(0, cy - h / 2);
    return { x: x0, y: y0, w: Math.min(W, cx + w / 2) - x0, h: Math.min(H, cy + h / 2) - y0 };
  };
  const zonas = rect
    ? [zona(rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w * 1.15, rect.h * 1.3)]
    : [zona(x, y, L * 0.32, L * 0.16), zona(x, y, L * 0.62, L * 0.34)];
  // ¿el número está donde tocó (o dentro de lo que marcó)?
  const dentro = (g) => {
    const cx = (g.b.x0 + g.b.x1) / 2, cy = (g.b.y0 + g.b.y1) / 2;
    if (rect) return cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h;
    const m = g.h * 0.35;
    return x >= g.b.x0 - m && x <= g.b.x1 + m && y >= g.b.y0 - m && y <= g.b.y1 + m;
  };
  try {
    let elegido = null, ultimo = null;
    for (const z of zonas) {
      ultimo = await enCola(() => analizar(img, z, vale, dentro));
      if (!vale()) return;
      elegido = ultimo.grupos.filter((g) => dentro(g) && !g.peso)
        .sort((a, b) => (b.fuertes ? 1 : 0) - (a.fuertes ? 1 : 0) || b.h - a.h)[0];   // primero los leídos con decimales
      if (elegido && esSeguro(elegido)) break;
    }
    const escribio = sheetCtx.userPrice;
    if (elegido && esSeguro(elegido) && !escribio) {
      ponerPrecio(fmt(elegido.v)); sheetCtx.tecleado = null; mostrarPrecios([]);
      $('ocrStatus').textContent = elegido.unidad ? 'Leído: ojo, parece un precio por kg / 100 g / litro. Revísalo.' : 'Precio leído de lo que tocaste. Revísalo.';
    } else {
      // no está claro: fuera el precio automático anterior (lo escrito a mano se queda)
      if (!escribio) { ponerPrecio(manual ? antes : ''); sheetCtx.userPrice = manual; if (manual && antes === autoAntes) sheetCtx.auto = antes; rellenarRegistrado(); }
      const ops = elegido ? opcionesDe([elegido]) : opcionesDe(ultimo.grupos);
      mostrarPrecios(ops);
      $('ocrStatus').textContent = ops.length ? 'No estoy seguro: toca el precio correcto o escríbelo.' : 'No pude leer esa parte. Márcala más ajustada o escribe el precio.';
      sheetCtx.fallo = $('ocrStatus').textContent;
    }
  } catch (err) {
    if (!vale()) return;
    mensajeError(err);
    sheetCtx.fallo = $('ocrStatus').textContent;
  }
  $('selBox').classList.add('hidden');
  $('sheetTitle').textContent = $('pName').value ? `Precio de ${$('pName').value}` : 'Producto escaneado';
  updateAddLabel();
}

/* ---------- El lector (OCR) ---------- */
const CDN = 'https://cdn.jsdelivr.net/npm/';
const LECTOR = {
  lib: CDN + 'tesseract.js@5.1.1/dist/tesseract.min.js',
  workerPath: CDN + 'tesseract.js@5.1.1/dist/worker.min.js',
  corePath: CDN + 'tesseract.js-core@5.1.1',
  langPath: CDN + '@tesseract.js-data/eng@1.0.0/4.0.0_best_int',
};
function conTiempo(promesa, ms) {
  let t;
  return Promise.race([promesa, new Promise((_, ko) => { t = setTimeout(() => ko(new Error('tiempo agotado')), ms); })]).finally(() => clearTimeout(t));
}
let workerP = null, workerDesde = 0;   // un solo lector para toda la app
function lector() {
  if (workerP) return workerP;
  const p = (async () => {
    if (!window.Tesseract) await loadScript(LECTOR.lib);
    return new Promise((ok, ko) => {
      const { workerPath, corePath, langPath } = LECTOR;
      Tesseract.createWorker('eng', 1, { workerPath, corePath, langPath, errorHandler: (e) => ko(new Error(e)) }).then(ok, ko);
    });
  })();
  workerP = p; workerDesde = Date.now();
  p.catch(() => { if (workerP === p) workerP = null; });   // si falla, se puede reintentar
  return p;
}
function soltarLector() {
  const p = workerP; workerP = null;
  if (p) p.then((w) => w.terminate()).catch(() => {});
}
async function lectorListo() {
  try { return await conTiempo(lector(), 45000); }
  catch (e) {
    if (Date.now() - workerDesde > 90000) soltarLector();
    const err = new Error('el lector no cargó: ' + (e && e.message || e)); err.lector = true; throw err;
  }
}
async function precargarLector() {
  try {
    // esperar al service worker para que los archivos queden guardados para cuando no haya señal
    const sw = navigator.serviceWorker;
    if (sw && !sw.controller) await conTiempo(new Promise((ok) => sw.addEventListener('controllerchange', ok, { once: true })), 4000).catch(() => {});
    await lector();
  } catch (e) { console.warn('Lector no precargado', e); }
}
// Las lecturas van de una en una: setParameters y recognize no se cruzan
let cola = Promise.resolve();
function enCola(tarea) {
  const r = cola.then(tarea);
  cola = r.catch(() => {});
  return r;
}
async function reconocer(canvas, modo) {
  const w = await lectorListo();
  try {
    await conTiempo(w.setParameters({ tessedit_pageseg_mode: modo }), 10000);
    return ((await conTiempo(w.recognize(canvas), 20000)).data.words || []).filter((x) => (x.text || '').trim());
  } catch (e) { soltarLector(); throw e; }
}

/* ---------- Preparar la imagen (siempre desde la foto original) ---------- */
// tipo: 'gris' | 'local' (umbral según la zona) | 'color' (canal mínimo: letras blancas sobre rojo)
function preparar(img, z, escala, tipo, polaridad, caja) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(z.w * escala)); c.height = Math.max(1, Math.round(z.h * escala));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, z.x, z.y, z.w, z.h, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data, W = c.width, H = c.height, n = W * H;
  const v = new Uint8Array(n), hist = new Array(256).fill(0);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    v[i] = tipo === 'color' ? Math.min(p[j], p[j + 1], p[j + 2]) : (77 * p[j] + 150 * p[j + 1] + 29 * p[j + 2]) >> 8;
    hist[v[i]]++;
  }
  // estirar el histograma (sombras, poca luz)
  let lo = 0, hi = 255, s = 0;
  while (lo < 254 && (s += hist[lo]) < n * 0.01) lo++;
  s = 0; while (hi > lo + 1 && (s += hist[hi]) < n * 0.01) hi--;
  for (let i = 0; i < n; i++) v[i] = Math.max(0, Math.min(255, ((v[i] - lo) * 255) / Math.max(1, hi - lo)));
  if (tipo === 'local') {
    const I = new Float64Array((W + 1) * (H + 1)), R = Math.max(8, Math.round(Math.max(W, H) / 16));
    for (let y = 0; y < H; y++) for (let x = 0, fila = 0; x < W; x++) { fila += v[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + fila; }
    const out = new Uint8Array(n);
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1);
      for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1);
        const media = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        out[y * W + x] = v[y * W + x] < media * 0.82 ? 0 : 255;
      }
    }
    v.set(out);
  }
  let invertir = polaridad === 'invertida';
  if (polaridad === 'auto') {   // si el borde del recorte (el fondo) es oscuro, se invierte
    let oscuros = 0, borde = 0;
    for (let x = 0; x < W; x++) { borde += 2; if (v[x] < 128) oscuros++; if (v[n - W + x] < 128) oscuros++; }
    for (let y = 0; y < H; y++) { borde += 2; if (v[y * W] < 128) oscuros++; if (v[y * W + W - 1] < 128) oscuros++; }
    invertir = oscuros > borde / 2;
  }
  if (invertir) for (let i = 0; i < n; i++) v[i] = 255 - v[i];
  if (caja) quitarBordes(v, W, H, { x0: (caja.x0 - z.x) * escala, y0: (caja.y0 - z.y) * escala, x1: (caja.x1 - z.x) * escala, y1: (caja.y1 - z.y) * escala });
  for (let i = 0, j = 0; i < n; i++, j += 4) p[j] = p[j + 1] = p[j + 2] = v[i];
  g.putImageData(d, 0, 0);
  return c;
}

// En un recorte, lo oscuro que entra desde el borde y queda fuera del número (canto de la
// etiqueta, estante) se borra: Tesseract lo leía como un «1» o un paréntesis
function quitarBordes(v, W, H, caja) {
  const hist = new Array(256).fill(0); v.forEach((x) => hist[x]++);
  let suma = 0; for (let i = 0; i < 256; i++) suma += i * hist[i];
  let n0 = 0, s0 = 0, mejor = 0, corte = 128;   // umbral de Otsu
  for (let t = 0; t < 256; t++) {
    n0 += hist[t]; s0 += t * hist[t]; const n1 = v.length - n0;
    if (!n0 || !n1) continue;
    const d = n0 * n1 * (s0 / n0 - (suma - s0) / n1) ** 2;
    if (d > mejor) { mejor = d; corte = t; }
  }
  const visto = new Uint8Array(v.length), pila = [];
  const meter = (i) => { if (!visto[i] && v[i] <= corte) { visto[i] = 1; pila.push(i); } };
  const borrar = [];
  const desde = (i) => {
    meter(i); if (!pila.length) return;
    const zona = []; let dentro = 0, arriba = H, abajo = 0;
    while (pila.length) {
      const k = pila.pop(), x = k % W, y = (k - x) / W; zona.push(k); arriba = Math.min(arriba, y); abajo = Math.max(abajo, y);
      if (x >= caja.x0 && x <= caja.x1 && y >= caja.y0 && y <= caja.y1) dentro++;
      if (x > 0) meter(k - 1); if (x < W - 1) meter(k + 1); if (y > 0) meter(k - W); if (y < H - 1) meter(k + W);
    }
    // solo lo que se sale por arriba o por abajo del número: una cifra cortada («1» de 12.90) no se borra
    const alto = caja.y1 - caja.y0;
    if (dentro < zona.length * 0.3 && (arriba < caja.y0 - 0.15 * alto || abajo > caja.y1 + 0.15 * alto)) borrar.push(zona);
  };
  for (let x = 0; x < W; x++) { desde(x); desde((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { desde(y * W); desde(y * W + W - 1); }
  borrar.forEach((z) => z.forEach((k) => { v[k] = 255; }));
}

/* ---------- Interpretar lo leído ---------- */
const alto = (b) => b.y1 - b.y0;
const esNumero = (t) => /^[\d.,\-–—]+$/.test(t);
const POR_UNIDAD_DESPUES = /^\W*(?:per|je|pro)\b|^\W*(?:\/|par|la|le)?\s*(?:100\s?(?:g|ml)\b|kg\b|1\s?(?:kg|l)\b|lt?r\b|liter|litre|litro)|^\s*\/\s*(?:l\b|100|kg|st)/i;
const POR_UNIDAD_ANTES = /(?:(?:100\s?(?:g|ml)|1\s?(?:kg|l))\s*[=:]?|(?:\/|per|je|pro|par)\s*(?:100\s?(?:g|ml)?|kg|l|liter|litre)\s*[=:]?|(?:kg|lt?r)\s*=)\W*$/i;
const PRECIO_VIEJO = /(?:statt|avant|au lieu(?: de)?|invece di|vorher|ancien)\W*$/i;
const PESO_DESPUES = /^\s*(?:(?:g|gr|ml|cl|dl|l)(?![a-z])|%|\|)/i;
// peso pegado a la derecha del precio («2.95 /100 g» donde la barra se lee como otra cosa)
const PESO_AL_LADO = /^\W*\d{1,4}\s?(?:g|kg|ml)(?![a-z])/i;

// Junta los trozos de un mismo número (la cursiva parte «0.9» y «0»)
function juntar(words) {
  const toks = [];
  [...words].sort((a, b) => a.bbox.x0 - b.bbox.x0).forEach((w) => {
    const b = { ...w.bbox }, h = alto(b), t = w.text.trim();
    const p = esNumero(t) && toks.find((q) => {
      const qh = alto(q.b), ov = Math.min(q.b.y1, b.y1) - Math.max(q.b.y0, b.y0);
      return esNumero(q.t) && !/[.,]\d\d/.test(q.t) && ov > 0.6 * Math.min(h, qh) && Math.abs(h - qh) < 0.3 * Math.max(h, qh) && b.x0 - q.b.x1 < 0.4 * Math.max(h, qh) && b.x0 > q.b.x1 - 0.3 * h;
    });
    if (p) { p.t += t; p.b.x1 = Math.max(p.b.x1, b.x1); p.b.y0 = Math.min(p.b.y0, b.y0); p.b.y1 = Math.max(p.b.y1, b.y1); p.c = Math.min(p.c, w.confidence); }
    else toks.push({ t, b, c: w.confidence });
  });
  return toks;
}
// Devuelve las lecturas de precio de una pasada, y los números que no se pudieron interpretar
function interpretar(words) {
  const toks = juntar(words), precios = [], raros = [];
  const vecinos = (k, filtro) => toks.filter((q) => q !== k && filtro(q.b)).sort((a, b) => a.b.x0 - b.b.x0).map((q) => q.t).join(' ');
  toks.forEach((k) => {
    const h = alto(k.b);
    const limpio = k.t.replace(/^(?:chf|sfr|fr)\.?/i, '').replace(/[—–_~]/g, '-').replace(/^[^\d]+/, '').replace(/[*)\]'"’‘:;|]+$/, '');
    const m = limpio.match(/^(\d[\d.,\-]*)(.*)$/); if (!m || k.c < 30) return;
    const num = m[1], cola = m[2];
    const enLinea = (b) => Math.min(k.b.y1, b.y1) - Math.max(k.b.y0, b.y0) > 0.5 * Math.min(h, alto(b));
    // lo que sigue a la derecha en la misma línea («per» + «kg», «100» + «g»)
    let fin = k.b.x1, sigue = cola;
    toks.filter((q) => q !== k && alto(q.b) < 1.4 * h && q.b.x0 > k.b.x1 - 0.2 * h && Math.min(k.b.y1, q.b.y1) - Math.max(k.b.y0, q.b.y0) > 0.35 * Math.min(h, alto(q.b)))
      .sort((a, b) => a.b.x0 - b.b.x0).forEach((q) => { if (q.b.x0 - fin < 0.9 * h) { sigue += ' ' + q.t; fin = q.b.x1; } });
    const der = sigue.trim();
    if (/^\d{5,}/.test(num)) return;   // código de barras
    const peso = PESO_DESPUES.test(der);   // gramos, litros, %
    let v = null, fuerte = false, q;
    const centimos = k.t.match(/^(?:chf|fr\.?)?\s?([-–—_~]*)[.,](\d\d)$/i);   // «–.90»: el guion y el punto van delante
    if (centimos) { v = +`0.${centimos[2]}`; fuerte = !!centimos[1]; }
    else if ((q = num.match(/^(\d{1,3})[.,](\d\d)[.,\-]*$/))) { v = +`${q[1]}.${q[2]}`; fuerte = true; }          // 2.95
    else if ((q = num.match(/^(\d{1,3})[.,]-+$/))) { v = +q[1]; fuerte = true; }                              // 5.-
    else if ((q = num.match(/^(\d{1,3})[.,](\d)$/))) v = +`${q[1]}.${q[2]}`;                                  // cortado: 13.5
    else if ((q = num.match(/^(\d{1,2})(\d\d)$/)) && !cola) v = +`${q[1]}.${q[2]}`;                            // sin punto: solo como opción
    if (cola && !/^(?:\/|chf|fr)/i.test(cola)) fuerte = false;
    if (v == null || !(v > 0 && v < 500)) { if (!peso && /\d\d|\d[.,]/.test(num)) raros.push({ b: k.b, h, c: k.c, t: num }); return; }
    const izq = vecinos(k, (b) => enLinea(b) && b.x1 < k.b.x0 + 0.2 * h && b.x1 > k.b.x0 - 4 * h && (alto(b) > 0.45 * h));
    // «por kg» en la línea de abajo o de arriba, solo si esa línea no trae su propio precio
    const otraLinea = (desde, hasta) => vecinos(k, (b) => { const cy = (b.y0 + b.y1) / 2; return cy > desde && cy < hasta && b.x1 > k.b.x0 && b.x0 < k.b.x1; });
    const sola = (t) => /^\W*(?:\/|per |je |pro |par )\s*(?:100|kg|l\b)/i.test(t) && !/\d[.,]\d/.test(t);
    const unidad = POR_UNIDAD_DESPUES.test(der) || PESO_AL_LADO.test(der) || POR_UNIDAD_ANTES.test(izq) || /^\//.test(cola)
      || sola(otraLinea(k.b.y1, k.b.y1 + 0.7 * h)) || sola(otraLinea(k.b.y0 - 0.7 * h, k.b.y0));
    precios.push({ v, fuerte, b: k.b, h, c: k.c, unidad, peso, viejo: PRECIO_VIEJO.test(izq) });
  });
  // francos grandes y céntimos pequeños arriba (3.⁵⁰): solo como opción
  raros.forEach((r) => {
    const f = r.t.match(/^(\d{1,3})[.,]?$/); if (!f) return;
    const c = toks.find((q) => /^\d\d$/.test(q.t) && alto(q.b) < 0.75 * r.h && q.b.x0 > r.b.x1 - 0.2 * r.h && q.b.x0 < r.b.x1 + 0.6 * r.h && q.b.y0 < r.b.y0 + 0.3 * r.h && q.b.y1 > r.b.y0);
    if (c) precios.push({ v: +`${f[1]}.${c.t}`, fuerte: false, b: { x0: r.b.x0, y0: r.b.y0, x1: c.b.x1, y1: r.b.y1 }, h: r.h, c: Math.min(r.c, c.c), unidad: false, viejo: false });
  });
  return { precios, raros };
}
const aFoto = (o, z, escala) => ({ ...o, h: o.h / escala, b: { x0: z.x + o.b.x0 / escala, y0: z.y + o.b.y0 / escala, x1: z.x + o.b.x1 / escala, y1: z.y + o.b.y1 / escala } });
const mismoSitio = (a, b) => {
  const ix = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), iy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return ix > 0.3 * Math.min(a.x1 - a.x0, b.x1 - b.x0) && iy > 0.5 * Math.min(alto(a), alto(b)) && Math.max(alto(a), alto(b)) < 1.8 * Math.min(alto(a), alto(b));
};
function agrupar(lecturas) {
  const grupos = [];
  lecturas.forEach((l) => {
    const g = grupos.find((x) => mismoSitio(x.b, l.b));
    if (g) g.lecturas.push(l); else grupos.push({ b: l.b, lecturas: [l] });
  });
  return grupos;
}
// Resume las lecturas de un mismo sitio: votación
function resumir(g) {
  const votos = new Map();
  g.lecturas.forEach((l) => {
    const x = votos.get(l.v) || { v: l.v, fuertes: 0, recortes: 0, total: 0, conf: 0 };
    x.total++; if (l.fuerte) { x.fuertes++; x.conf += l.c; if (l.recorte) x.recortes++; }
    votos.set(l.v, x);
  });
  const orden = [...votos.values()].sort((a, b) => b.fuertes - a.fuertes || b.total - a.total);
  const mejor = orden[0], fuertes = orden.reduce((s, x) => s + x.fuertes, 0);
  // tamaño y posición: la mediana de las lecturas de la foto entera (los recortes no cambian la caja)
  const base = g.lecturas.filter((l) => !l.recorte && !l.fila);   // la fila mide la cifra, no la caja del lector
  const porAlto = [...(base.length ? base : g.lecturas)].sort((a, b) => a.h - b.h);
  const media = porAlto[Math.floor((porAlto.length - 1) / 2)];
  g.h = media.h; g.b = media.b;
  g.v = mejor.v; g.votos = orden; g.fuertes = mejor.fuertes; g.recortes = mejor.recortes;
  g.acuerdo = fuertes ? mejor.fuertes / fuertes : 0;
  g.conf = mejor.fuertes ? mejor.conf / mejor.fuertes : 0;
  const n = g.lecturas.length;
  g.unidad = g.lecturas.some((l) => l.unidad);   // ante la duda, no se rellena solo
  const pesos = g.lecturas.filter((l) => l.peso).length;
  g.dudoso = pesos > 0; g.peso = pesos > 1;   // dos pasadas vieron «g», «l» o «%»: no es un precio
  g.viejo = g.lecturas.filter((l) => l.viejo).length >= Math.max(1, n * 0.2);
  return g;
}
// Seguro = varias pasadas distintas leyeron lo mismo (también ampliado), y en Suiza acaba en 0 o 5
function esSeguro(g) {
  return !g.cortado && !g.dudoso && g.fuertes >= 5 && g.recortes >= 3 && g.acuerdo >= 0.85 && g.conf >= 80 && Math.round(g.v * 100) % 5 === 0;
}

/* Cifras grandes (precio de etiqueta electrónica): el marco oscuro y el texto pegado confunden a
   Tesseract. Se buscan 3–5 manchas de igual alto en fila y se leen solas, enderezadas, sobre blanco. */
function filasDeCifras(img, z) {
  // misma escala y medidas al leer una zona tocada que la foto entera
  const total = Math.max(img.naturalWidth, img.naturalHeight), k = Math.min(1, 1200 / total), bin = preparar(img, z, k, 'local', '');
  const W = bin.width, H = bin.height, L = total * k, p = bin.getContext('2d').getImageData(0, 0, W, H).data;
  bin.width = bin.height = 0;
  const negro = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0, a = 0; x <= W; x++) {
    if (x < W && !p[(y * W + x) * 4]) { negro[y * W + x] = 1; continue; }
    if (x - a > 0.06 * L) negro.fill(0, y * W + a, y * W + x);   // raya larga: marco o estante, no una cifra
    a = x + 1;
  }
  const marca = new Int32Array(W * H), manchas = [], pila = [];
  const meter = (i, id) => { if (negro[i] && !marca[i]) { marca[i] = id; pila.push(i); } };
  for (let s = 0; s < W * H; s++) {
    if (!negro[s] || marca[s]) continue;
    const o = { id: manchas.length + 1, x0: W, y0: H, x1: 0, y1: 0, n: 0 };
    meter(s, o.id);
    while (pila.length) {
      const i = pila.pop(), x = i % W, y = (i - x) / W; o.n++;
      o.x0 = Math.min(o.x0, x); o.x1 = Math.max(o.x1, x + 1); o.y0 = Math.min(o.y0, y); o.y1 = Math.max(o.y1, y + 1);
      if (x > 0) meter(i - 1, o.id); if (x < W - 1) meter(i + 1, o.id); if (y > 0) meter(i - W, o.id); if (y < H - 1) meter(i + W, o.id);
    }
    o.w = o.x1 - o.x0; o.h = o.y1 - o.y0; manchas.push(o);
  }
  const filas = [];
  manchas.filter((o) => o.h > 0.02 * L && o.h < 0.3 * L && o.w > 0.12 * o.h && o.w < 1.25 * o.h && o.n > 0.2 * o.w * o.h && o.n < 0.85 * o.w * o.h)
    .sort((a, b) => a.x0 - b.x0).forEach((o) => {
      const f = filas.find((f) => {
        const u = f[f.length - 1], h = Math.max(o.h, u.h);
        return Math.abs(o.h - u.h) < 0.2 * h && Math.abs(o.y1 - u.y1) < 0.25 * h && o.x0 - u.x1 < 0.9 * h && o.x0 > u.x1 - 0.15 * h;
      });
      if (f) f.push(o); else filas.push([o]);
    });
  const alto = (f) => Math.max(...f.map((o) => o.h));
  return filas.filter((f) => f.length >= 3 && f.length <= 5).sort((a, b) => alto(b) - alto(a)).slice(0, 4).map((f) => {
    const h = alto(f), a = f[0], u = f[f.length - 1];
    const x0 = a.x0, x1 = u.x1, y0 = Math.min(...f.map((o) => o.y0)), y1 = Math.max(...f.map((o) => o.y1));
    const ids = new Set(f.map((o) => o.id));
    const giro = Math.atan2(u.y1 - a.y1, (u.x0 + u.x1 - a.x0 - a.x1) / 2);
    // la forma sirve de máscara (un poco más gruesa) y dentro va la foto, con sus bordes suaves
    const forma = document.createElement('canvas'); forma.width = x1 - x0 + 4; forma.height = y1 - y0 + 4;
    const d = forma.getContext('2d').createImageData(forma.width, forma.height);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (ids.has(marca[y * W + x])) d.data[((y - y0 + 2) * forma.width + x - x0 + 2) * 4 + 3] = 255;
    const g0 = forma.getContext('2d');
    g0.putImageData(d, 0, 0);
    // el punto puede no salir como mancha: entre cifra y cifra, abajo, se deja ver la foto
    f.slice(1).forEach((o, i) => g0.fillRect(f[i].x1 - x0 + 2, Math.max(f[i].y1, o.y1) - 0.25 * h - y0 + 2, o.x0 - f[i].x1, 0.25 * h));
    const solo = document.createElement('canvas'); solo.width = forma.width / k; solo.height = forma.height / k;
    const s = solo.getContext('2d');
    for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2]) s.drawImage(forma, dx / k, dy / k, solo.width, solo.height);
    s.globalCompositeOperation = 'source-in';
    s.drawImage(img, z.x + (x0 - 2) / k, z.y + (y0 - 2) / k, solo.width, solo.height, 0, 0, solo.width, solo.height);
    // contraste: la tinta a negro y el papel a blanco
    const foto = s.getImageData(0, 0, solo.width, solo.height), q = foto.data, tonos = [];
    for (let j = 0; j < q.length; j += 4) if (q[j + 3] === 255) tonos.push((77 * q[j] + 150 * q[j + 1] + 29 * q[j + 2]) >> 8);
    tonos.sort((a, b) => a - b);
    const lo = tonos[Math.floor(tonos.length * 0.05)] || 0, hi = tonos[Math.floor(tonos.length * 0.9)] || 255;
    for (let j = 0; j < q.length; j += 4) {
      const v = q[j + 3] === 255 ? (((77 * q[j] + 150 * q[j + 1] + 29 * q[j + 2]) >> 8) - lo) * 255 / Math.max(1, hi - lo) : 255;
      q[j] = q[j + 1] = q[j + 2] = v; q[j + 3] = 255;
    }
    s.putImageData(foto, 0, 0);
    // «cursiva» < 0 endereza las cifras de Aldi y «ancho» las separa: sin eso su «4» abierto se lee «L» o «0»
    const limpia = (px, cursiva, ancho) => {
      const e = (px * k) / h, c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = (solo.width * e + 2 * px) * ancho; c.height = solo.height * e + px;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.translate(c.width / 2, c.height / 2); g.scale(ancho, 1); g.transform(1, 0, cursiva, 1, 0, 0); g.rotate(-giro);
      g.drawImage(solo, -solo.width * e / 2, -solo.height * e / 2, solo.width * e, solo.height * e);
      return c;
    };
    return { cifras: f.length, b: { x0: z.x + x0 / k, y0: z.y + y0 / k, x1: z.x + x1 / k, y1: z.y + y1 / k }, h: h / k, limpia };
  });
}

/* Lee la foto (o una zona): primero busca números en toda la imagen con varios preparados,
   y luego vuelve a leer cada candidato recortado y ampliado. */
async function analizar(img, zona, vale, interesa) {
  const W = img.naturalWidth, H = img.naturalHeight, z = zona || { x: 0, y: 0, w: W, h: H };
  const L = Math.max(z.w, z.h), lecturas = [], raros = [];
  const pasada = async (area, escala, tipo, polaridad, psm, recorte, caja) => {
    const c = preparar(img, area, escala, tipo, polaridad, caja);
    const r = interpretar(await reconocer(c, psm));
    c.width = c.height = 0;
    if (!recorte) raros.push(...r.raros.map((x) => aFoto(x, area, escala)));
    return r.precios.map((x) => ({ ...aFoto(x, area, escala), recorte }));
  };
  const escalaDe = (max) => (zona ? Math.min(3, (0.75 * max) / L) : Math.min(1, max / L));
  const pasadas = [[1800, 'gris', ''], [1800, 'local', ''], [1300, 'color', 'invertida'], [900, 'gris', ''], [600, 'gris', ''], [360, 'gris', '']];
  for (const [max, tipo, pol] of pasadas) {
    if (!vale()) return { grupos: [], raros: [] };
    lecturas.push(...await pasada(z, escalaDe(max), tipo, pol, '11', false));
  }
  const deFilas = [];
  for (const f of filasDeCifras(img, z)) {
    const leidos = [];
    for (const [px, cursiva, ancho] of [[28, -0.15, 1.3], [40, -0.15, 1.3], [64, -0.15, 1.3], [52, -0.15, 1], [52, 0, 1]]) {
      if (!vale()) return { grupos: [], raros: [] };
      const texto = (await reconocer(f.limpia(px, cursiva, ancho), '7')).map((w) => w.text).join('');
      const m = texto.replace(/[L£]/g, '4').match(/^\D?(\d{1,3})[.,](\d\d)\D?$/);
      // tantas cifras leídas como manchas había: si no, se coló o se perdió una
      if (m && (m[1] + m[2]).length === f.cifras && +`${m[1]}.${m[2]}` > 0) leidos.push(+`${m[1]}.${m[2]}`);
    }
    // solo lo leído dos veces; no cuentan como «recorte»: solas nunca bastan para rellenar el precio (esSeguro)
    leidos.filter((v) => leidos.indexOf(v) !== leidos.lastIndexOf(v))
      .forEach((v) => deFilas.push({ v, fila: true, fuerte: true, b: f.b, h: f.h, c: 70, unidad: false, peso: false, viejo: false }));
  }
  // las filas pequeñas (precio por kg, peso) no, si hay una claramente más grande
  const altoFila = Math.max(0, ...deFilas.map((l) => l.h), ...lecturas.filter((l) => l.fuerte).map((l) => l.h));
  lecturas.push(...deFilas.filter((l) => l.h >= 0.6 * altoFila));
  const grupos = agrupar(lecturas).map(resumir);
  // se releen ampliados los candidatos más grandes (y lo que se haya tocado)
  const mayor = Math.max(0, ...grupos.map((g) => g.h));
  const elegidos = grupos.filter((g) => (interesa && interesa(g)) || g.h >= 0.45 * mayor)
    .sort((a, b) => (interesa ? (interesa(b) ? 1 : 0) - (interesa(a) ? 1 : 0) : 0) || (a.unidad ? 1 : 0) - (b.unidad ? 1 : 0) || b.h - a.h).slice(0, 3);
  // números muy grandes que no se entendieron (quizá el precio): también se releen ampliados
  raros.filter((r) => r.c >= 30 && r.h > 1.25 * mayor).sort((a, b) => b.h - a.h).slice(0, 2)
    .forEach((r) => { if (!elegidos.some((g) => mismoSitio(g.b, r.b))) elegidos.push({ b: r.b, h: r.h, lecturas: [], dosCifras: /^\d\d$/.test(r.t) }); });
  for (const g of elegidos) {
    const h = g.h;
    // márgenes ajustados (con mucho fondo alrededor Tesseract lee peor) y variados
    for (const [px, tipo, psm, mx, my] of [[90, 'gris', '7', 0.4, 0.2], [60, 'local', '7', 0.2, 0.15], [45, 'color', '6', 0.25, 0.15], [32, 'gris', '7', 0.55, 0.2]]) {
      if (!vale()) return { grupos: [], raros: [] };
      // con solo dos cifras puede faltar el «–.» de delante: se mira también a la izquierda
      const x0 = Math.max(0, g.b.x0 - (g.dosCifras ? 1.4 : mx) * h), y0 = Math.max(0, g.b.y0 - my * h);
      const area = { x: x0, y: y0, w: Math.min(W, g.b.x1 + mx * h) - x0, h: Math.min(H, g.b.y1 + my * h) - y0 };
      const nuevas = await pasada(area, Math.min(px / h, 1600 / area.w), tipo, 'auto', psm, true, (g.dosCifras ? { ...g.b, x0: area.x } : g.b));
      g.lecturas.push(...nuevas.filter((x) => mismoSitio(g.b, x.b)));
    }
    if (!g.lecturas.length) continue;
    if (!grupos.includes(g)) grupos.push(g);
    resumir(g);
    // un precio tocando el borde de la foto puede estar cortado
    g.cortado = g.b.x0 < 0.2 * h || g.b.y0 < 0.1 * h || g.b.x1 > W - 0.2 * h || g.b.y1 > H - 0.1 * h;
  }
  return { grupos, raros };
}
function opcionesDe(grupos) {
  const mayor = Math.max(0, ...grupos.filter((g) => !g.viejo && !g.peso).map((g) => g.h));
  const ops = [], vistos = new Set();
  grupos.filter((g) => !g.viejo && !g.peso && g.h >= 0.3 * mayor && (g.fuertes || g.votos[0].total > 1 || g.h >= 0.9 * mayor))
    .sort((a, b) => (a.unidad ? 1 : 0) - (b.unidad ? 1 : 0) || b.h - a.h)
    .forEach((g) => g.votos.slice(0, 3).forEach((x, i) => {
      if (i && x.total < 2) return;
      const v = fmt(x.v);
      if (!vistos.has(v)) { vistos.add(v); ops.push({ v, unidad: g.unidad }); }
    }));
  return ops;
}
// Si coincide con lo ya pagado en esta tienda bastan menos lecturas, pero sin ningún rival igual o mayor
const confirma = (g, reg) => reg > 0 && Math.round(g.v * 100) === Math.round(reg * 100)
  && !g.cortado && !g.dudoso && g.fuertes >= 2 && g.recortes >= 1 && g.acuerdo >= 0.85 && g.conf >= 65;
// Solo se rellena solo si hay UN precio claro y nada más que le haga competencia
function decidir({ grupos, raros }, reg) {
  const opciones = opcionesDe(grupos);
  const g = grupos.filter((x) => !x.unidad && !x.viejo && !x.peso && x.fuertes).sort((a, b) => b.h - a.h)[0];
  const porRegistro = !!g && !esSeguro(g);
  if (!g || (porRegistro && !confirma(g, reg))) return { auto: null, opciones };
  const rival = grupos.some((x) => x !== g && !x.viejo && !x.peso && x.v !== g.v
    && (x.h > (porRegistro ? 1 : 1.25) * g.h || (x.h >= (x.unidad ? 0.75 : 0.5) * g.h && (x.fuertes >= 1 || x.votos[0].total >= 2))));
  // un número mucho más grande que no se entendió: el precio de verdad puede ser ese
  const tapado = raros.some((x) => x.h > (porRegistro ? 1 : 1.25) * g.h && x.c >= 40 && !mismoSitio(x.b, g.b));
  return { auto: rival || tapado ? null : fmt(g.v), opciones };
}

/* ---------- Hoja de confirmación ---------- */
let sheetCtx = {};
// Último precio de este producto en la tienda de la hoja (nunca el de otra tienda)
function registrado() {
  return (preciosConocidos(sheetCtx.editId)[norm($('pName').value)] || {})[sheetCtx.store];
}
// Pone solo el precio (y las unidades) registrados si el campo está vacío o tiene lo que pusimos nosotros.
// No cuenta como escrito a mano (userPrice): la foto puede cambiarlo. sheetCtx.auto = lo que pusimos.
function rellenarRegistrado() {
  const r = registrado(), precio = $('pPrice'), u = $('pUnits');
  if (!sheetCtx.editId && !sheetCtx.userPrice && (!precio.value || precio.value === sheetCtx.auto)) {
    precio.value = r ? fmt(r.precio) : ''; sheetCtx.auto = r ? precio.value : null;
  }
  if (!u.value || u.value === sheetCtx.autoUnits) {
    u.value = (r && r.unidades) || ''; sheetCtx.autoUnits = u.value || null;
  }
}
// El precio lo puso una lectura, un botón o la persona
function ponerPrecio(v) { $('pPrice').value = v; sheetCtx.auto = null; }
const esElAnterior = () => !!sheetCtx.auto && $('pPrice').value === sheetCtx.auto;
// Línea «Precio registrado…» y si subió o bajó
function renderRef() {
  const r = sheetCtx.store ? registrado() : null, box = $('priceRef');
  box.classList.toggle('hidden', !r);
  box.innerHTML = '';
  if (r) {
    const d = new Date(r.fecha), otroAno = d.getFullYear() !== new Date().getFullYear();
    const fecha = d.toLocaleDateString('es', { day: 'numeric', month: 'short', year: otroAno ? 'numeric' : undefined });
    box.appendChild(el('span', null, `Precio registrado en ${sheetCtx.store} (${fecha}): ${fmt(r.precio)}`));
    const p = parseFloat(($('pPrice').value || '').replace(',', '.'));
    if (p >= 0 && !esElAnterior()) {
      const dif = Math.round((p - r.precio) * 100) / 100;
      box.appendChild(el('b', dif > 0 ? 'sube' : dif < 0 ? 'baja' : null,
        dif > 0 ? `⬆ Subió CHF ${fmt(dif)} (antes ${fmt(r.precio)})` : dif < 0 ? `⬇ Bajó CHF ${fmt(-dif)} (antes ${fmt(r.precio)})` : '= Igual que antes'));
    }
  }
  // si la foto no se leyó, dejar claro que el precio puesto es el viejo
  if (sheetCtx.fallo) $('ocrStatus').textContent = esElAnterior()
    ? `⚠ La foto no se leyó con seguridad: ${sheetCtx.auto} es el precio ANTERIOR. Revisa la etiqueta y, si cambió, toca el correcto o escríbelo.`
    : sheetCtx.fallo;
}
function openSheet(o) {
  // objeto nuevo cada vez: cualquier lectura de una hoja anterior queda descartada
  sheetCtx = { ...o, scan: 0, userPrice: false, store: o.store || state.home.store || 'Coop' };
  $('sheetTitle').textContent = o.editId ? 'Editar producto' : (o.reading ? 'Leyendo la etiqueta…' : (o.listId ? `Precio de ${o.name} (a mano o con foto)` : 'Producto'));
  $('ocrStatus').textContent = o.reading ? 'Leyendo la etiqueta…' : '';
  $('priceChips').classList.add('hidden'); $('priceChips').innerHTML = '';
  quitarFoto();
  $('retake').classList.toggle('hidden', !!o.editId);
  $('retake').textContent = o.reading ? 'Otra foto' : '📷 Foto';
  $('ocrNameChip').classList.add('hidden');
  $('pName').value = o.name || ''; $('pPrice').value = o.price ? fmt(o.price) : ''; $('pQty').value = o.qty || 1;
  $('pUnits').value = o.units || '';
  rellenarRegistrado();
  $('pNote').value = notaDe(o.name || ''); notaTocada = false;
  $('sheetBg').classList.remove('hidden');
  updateAddLabel();
}
let notaTocada = false;
function closeSheet() {
  if (notaTocada && $('pName').value.trim()) guardarNota($('pName').value.trim(), $('pNote').value);
  $('sheetBg').classList.add('hidden'); sheetCtx = {}; notaTocada = false; quitarFoto();
}
$('pNote').oninput = () => { notaTocada = true; };
function cartTotal(exceptId) {
  return state.items.filter((i) => i.status === 'carrito' && i.id !== exceptId).reduce((s, i) => s + (Number(i.price) || 0) * (i.qty || 1), 0);
}
function updateAddLabel() {
  const tienda = sheetCtx.store || state.home.store;
  const p = parseFloat(($('pPrice').value || '').replace(',', '.')) || 0, q = parseInt($('pQty').value) || 1;
  const u = parseInt($('pUnits').value) || 0;
  renderCmp();
  renderRef();
  // precio por unidad de lo que tienes en la mano, comparado con lo pagado en otras tiendas
  const uh = $('unitHint');
  if (p && u > 1) {
    const t = preciosConocidos()[norm($('pName').value)] || {};
    const otras = Object.entries(t).filter(([s, v]) => s !== tienda && v.unidades).sort((a, b) => porUnidad(a[1]) - porUnidad(b[1]));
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
  const c = comparar({ name: $('pName').value }, preciosConocidos(), tienda, p, u);
  if (c && c.caro) b.textContent += ` · ${c.txt}`;
}
// lo que la persona escribe o toca manda: ninguna lectura lo pisa
$('pPrice').onfocus = () => { sheetCtx.userPrice = true; };
$('pPrice').oninput = () => { sheetCtx.userPrice = true; sheetCtx.auto = null; updateAddLabel(); };
$('pQty').oninput = updateAddLabel; $('pUnits').oninput = updateAddLabel;
$('pName').oninput = () => { if (!notaTocada) $('pNote').value = notaDe($('pName').value); rellenarRegistrado(); updateAddLabel(); };
$('qMinus').onclick = () => { $('pQty').value = Math.max(1, (parseInt($('pQty').value) || 1) - 1); updateAddLabel(); };
$('qPlus').onclick = () => { $('pQty').value = (parseInt($('pQty').value) || 1) + 1; updateAddLabel(); };
$('sheetCancel').onclick = closeSheet;
$('sheetBg').onclick = (e) => { if (e.target === $('sheetBg')) closeSheet(); };
// «Otra foto» reutiliza la hoja abierta: nombre, cantidad y nota se quedan
$('retake').onclick = () => { retakeSheet = sheetCtx; $('camera').value = ''; $('camera').click(); };
$('confirmAdd').onclick = () => {
  const name = $('pName').value.trim();
  const price = parseFloat(($('pPrice').value || '').replace(',', '.'));
  const qty = Math.max(1, parseInt($('pQty').value) || 1);
  if (!name) return toast('Escribe el nombre del producto.');
  if (!(price >= 0)) return toast('Escribe el precio.');
  const units = parseInt($('pUnits').value) || null;
  const patch = { name, price, qty, units, status: 'carrito', boughtBy: me(), store: sheetCtx.store };
  if (notaTocada) { guardarNota(name, $('pNote').value); notaTocada = false; }
  recordarProducto(name);
  const budget = Number(state.home.budget) || 0, nuevo = cartTotal(sheetCtx.editId) + price * qty;
  const id = sheetCtx.editId || sheetCtx.listId;
  const crear = () => DB.addItem({ ...patch, addedBy: me() });
  // si el otro celular borró el producto mientras tanto, se crea de nuevo para no perder el precio
  if (id && state.items.some((i) => i.id === id)) DB.updateItem(id, patch, crear);
  else crear();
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
else { $('app').classList.remove('hidden'); DB.init(); setTimeout(precargarLector, 1500); }
