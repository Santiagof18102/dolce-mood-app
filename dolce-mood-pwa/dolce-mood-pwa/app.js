import {
  DolceMoodDB,
  ARROZ_PRICE,
  ARROZ_TOPPINGS,
  ARROZ_SALSAS
} from './db.js';

const db = new DolceMoodDB();

let snapshot = db.getSnapshot();
let activeTab = 'sell';
let historyFilter = 'shift'; // 'shift' | 'all'
let selectedPayMethod = 'efectivo';
let selectedTopping = null;
let selectedSalsa = null;

// Carrito en memoria: [{ cartKey, type, productId, name, size, price, qty, topping, salsa }]
let cart = [];

// ---- Helpers ----
const fmtCOP = (val) =>
  '$' + Math.round(Number(val) || 0).toLocaleString('es-CO');

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getCartQtyForProduct(productId) {
  return cart
    .filter((c) => c.type === 'cuchareable' && c.productId === productId)
    .reduce((sum, c) => sum + c.qty, 0);
}

function getFilteredSales(onlyShift = true) {
  const currentDayKey = snapshot.meta?.currentDayKey;
  return snapshot.sales.filter((s) => {
    if (!onlyShift) return true;
    return !currentDayKey || s.dayKey === currentDayKey;
  });
}

function computeTotals(salesList) {
  let cash = 0;
  let digital = 0;
  let arrozSold = 0;
  let cuchSold = 0;

  salesList.forEach((sale) => {
    if (sale.status === 'voided') return;
    if (sale.paymentMethod === 'efectivo') cash += Number(sale.total || 0);
    else digital += Number(sale.total || 0);

    (sale.items || []).forEach((it) => {
      if (it.type === 'arroz') arrozSold += Number(it.qty || 0);
      else cuchSold += Number(it.qty || 0);
    });
  });

  return { cash, digital, total: cash + digital, arrozSold, cuchSold };
}

// ---- Renderizado ----
function renderSyncStatus() {
  const badge = document.getElementById('syncBadge');
  const text = document.getElementById('syncBadgeText');
  badge.className = 'sync-pill';

  const statusMap = {
    synced: ['sync-synced', 'En vivo'],
    cached: ['sync-synced', 'En caché'],
    pending: ['sync-pending', 'Subiendo...'],
    offline: ['sync-offline', 'Offline (Local)'],
    local: ['sync-local', 'Modo Local'],
    connecting: ['sync-connecting', 'Conectando...'],
    error: ['sync-offline', 'Error sync'],
    'signed-out': ['sync-offline', 'Sin sesión']
  };
  const [cls, label] = statusMap[snapshot.syncStatus] || ['sync-local', 'Local'];
  badge.classList.add(cls);
  text.textContent = label;

  const localBanner = document.getElementById('localModeBanner');
  localBanner.classList.toggle('hidden', snapshot.mode !== 'local');

  // Info tab
  document.getElementById('infoEngine').textContent =
    snapshot.mode === 'firebase' ? 'Firebase Firestore + IndexedDB' : 'IndexedDB Local (sin nube)';
  document.getElementById('infoUser').textContent =
    snapshot.user ? `${snapshot.user.displayName} (${snapshot.user.email})` : '—';
  document.getElementById('infoOnline').textContent =
    navigator.onLine ? 'Con conexión' : 'Sin internet (modo offline)';
  document.getElementById('infoShift').textContent =
    snapshot.meta?.currentDayKey || '—';
  document.getElementById('infoSalesCount').textContent =
    String(snapshot.sales.filter((s) => s.status !== 'voided').length);

  document.getElementById('btnLogout').classList.toggle('hidden', snapshot.mode !== 'firebase' || !snapshot.user);
}

function renderKPIs() {
  const shiftSales = getFilteredSales(true);
  const { cash, digital, total, arrozSold } = computeTotals(shiftSales);
  const cuchAvailable = snapshot.inventory.reduce((sum, p) => sum + Math.max(0, Number(p.stock || 0)), 0);

  document.getElementById('kpiCash').textContent = fmtCOP(cash);
  document.getElementById('kpiDigital').textContent = fmtCOP(digital);
  document.getElementById('kpiTotal').textContent = fmtCOP(total);
  document.getElementById('kpiShiftLabel').textContent = `Turno: ${snapshot.meta?.currentDayKey || 'Activo'}`;
  document.getElementById('kpiCuchStock').textContent = String(cuchAvailable);
  document.getElementById('kpiArrozSold').textContent = String(arrozSold);
}

function renderCuchareables() {
  const container = document.getElementById('cuchareablesList');
  // Agrupar por sabor preservando el orden
  const grouped = [];
  const byFlavor = new Map();
  snapshot.inventory.forEach((item) => {
    if (!byFlavor.has(item.flavor)) {
      const entry = { flavor: item.flavor, accent: item.accent || '#A3E635', variants: [] };
      byFlavor.set(item.flavor, entry);
      grouped.push(entry);
    }
    byFlavor.get(item.flavor).variants.push(item);
  });

  container.innerHTML = grouped
    .map((group) => {
      const buttonsHtml = group.variants
        .map((v) => {
          const inCart = getCartQtyForProduct(v.id);
          const remaining = Math.max(0, Number(v.stock || 0) - inCart);
          const stockClass = remaining === 0 ? 'out' : remaining <= 2 ? 'low' : '';
          const stockText = remaining === 0 ? 'Agotado' : `${remaining} disp.`;

          return `
            <button
              type="button"
              class="size-btn ${inCart > 0 ? 'in-cart' : ''}"
              data-add-cuch="${escapeHtml(v.id)}"
              ${remaining <= 0 ? 'disabled' : ''}
            >
              ${inCart > 0 ? `<span class="cart-badge">${inCart}</span>` : ''}
              <div class="size-top">
                <span>${escapeHtml(v.size)}</span>
                <span class="size-price">${fmtCOP(v.price)}</span>
              </div>
              <span class="size-stock ${stockClass}">${stockText}</span>
            </button>
          `;
        })
        .join('');

      return `
        <article class="flavor-card">
          <div class="flavor-head">
            <div class="flavor-name-wrap">
              <span class="flavor-dot" style="background:${escapeHtml(group.accent)}"></span>
              <span class="flavor-name">${escapeHtml(group.flavor)}</span>
            </div>
          </div>
          <div class="flavor-sizes">${buttonsHtml}</div>
        </article>
      `;
    })
    .join('');
}

function renderArrozSelectors() {
  const topWrap = document.getElementById('arrozToppingsWrap');
  topWrap.innerHTML = ARROZ_TOPPINGS.map(
    (t) => `
      <button type="button" class="chip ${selectedTopping === t ? 'active' : ''}" data-topping="${escapeHtml(t)}">
        ${escapeHtml(t)}
      </button>
    `
  ).join('');

  const salsaWrap = document.getElementById('arrozSalsasWrap');
  salsaWrap.innerHTML = ARROZ_SALSAS.map(
    (s) => `
      <button type="button" class="chip ${selectedSalsa === s ? 'active' : ''}" data-salsa="${escapeHtml(s)}">
        ${escapeHtml(s)}
      </button>
    `
  ).join('');
}

function renderStockManager() {
  const container = document.getElementById('stockManagerList');
  container.innerHTML = snapshot.inventory
    .map(
      (item) => `
      <div class="stock-row">
        <div>
          <div style="font-weight:800;font-size:0.92rem;">${escapeHtml(item.flavor)} · ${escapeHtml(item.size)}</div>
          <div style="font-size:0.74rem;color:#4B5563;font-weight:700;">${fmtCOP(item.price)} · Inicial: ${item.initialStock}</div>
        </div>
        <div class="stock-controls">
          <button type="button" class="qty-btn" data-stock-dec="${escapeHtml(item.id)}">−</button>
          <input type="number" min="0" max="999" class="qty-input" value="${item.stock}" data-stock-input="${escapeHtml(item.id)}" />
          <button type="button" class="qty-btn" data-stock-inc="${escapeHtml(item.id)}">+</button>
        </div>
      </div>
    `
    )
    .join('');
}

function renderHistory() {
  const list = getFilteredSales(historyFilter === 'shift');
  const container = document.getElementById('salesHistoryList');

  if (list.length === 0) {
    container.innerHTML = `<div class="empty-state">Aún no hay ventas registradas en esta vista.</div>`;
    return;
  }

  container.innerHTML = list
    .map((sale) => {
      const isVoided = sale.status === 'voided';
      const dateObj = new Date(sale.createdAtMs || sale.createdAtISO);
      const timeStr = dateObj.toLocaleString('es-CO', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      });

      const badgeClass = isVoided
        ? 'pay-voided'
        : sale.paymentMethod === 'efectivo'
        ? 'pay-efectivo'
        : 'pay-transferencia';
      const badgeLabel = isVoided
        ? 'Anulada'
        : sale.paymentMethod === 'efectivo'
        ? '💵 Efectivo'
        : '📲 Transferencia';

      const itemsHtml = (sale.items || [])
        .map((it) => {
          const extras = [it.topping, it.salsa].filter(Boolean).join(' + ');
          return `<li>${it.qty}× ${escapeHtml(it.name)} (${escapeHtml(it.size)})${extras ? ` — <em>${escapeHtml(extras)}</em>` : ''} · ${fmtCOP(it.price * it.qty)}</li>`;
        })
        .join('');

      return `
        <article class="sale-card ${isVoided ? 'voided' : ''}">
          <div class="sale-top">
            <span class="pay-badge ${badgeClass}">${badgeLabel}</span>
            <strong style="font-family:'Fredoka',sans-serif;font-size:1.1rem;">${fmtCOP(sale.total)}</strong>
          </div>
          <ul class="sale-items-list">${itemsHtml}</ul>
          ${sale.note ? `<div class="sale-meta">📝 ${escapeHtml(sale.note)}</div>` : ''}
          <div class="sale-footer">
            <span class="sale-meta">🕒 ${escapeHtml(timeStr)} · 👤 ${escapeHtml(sale.sellerName || 'Local')}</span>
            ${
              !isVoided
                ? `<button type="button" class="btn btn-danger btn-sm" data-void-sale="${escapeHtml(sale.id)}">Anular</button>`
                : `<span class="sale-meta">Anulada por ${escapeHtml(sale.voidedBy || '')}</span>`
            }
          </div>
        </article>
      `;
    })
    .join('');
}

function renderFloatingCart() {
  const bar = document.getElementById('floatingCart');
  const totalQty = cart.reduce((s, c) => s + c.qty, 0);
  const totalAmount = cart.reduce((s, c) => s + c.price * c.qty, 0);

  if (totalQty === 0) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  document.getElementById('cartCountText').textContent =
    `${totalQty} ${totalQty === 1 ? 'producto' : 'productos'} en pedido`;
  document.getElementById('cartTotalText').textContent = fmtCOP(totalAmount);
}

function renderCheckoutModal() {
  const listEl = document.getElementById('checkoutItemsList');
  const totalAmount = cart.reduce((s, c) => s + c.price * c.qty, 0);
  document.getElementById('checkoutTotal').textContent = fmtCOP(totalAmount);

  if (cart.length === 0) {
    listEl.innerHTML = `<div class="empty-state">Tu pedido está vacío.</div>`;
    document.getElementById('btnConfirmSale').disabled = true;
    return;
  }
  document.getElementById('btnConfirmSale').disabled = false;

  listEl.innerHTML = cart
    .map((item, idx) => {
      const extras = [item.topping, item.salsa].filter(Boolean).join(' + ');
      return `
        <div class="cart-line">
          <div>
            <div class="cart-line-info">${escapeHtml(item.name)} (${escapeHtml(item.size)})</div>
            <div class="cart-line-sub">${extras ? escapeHtml(extras) + ' · ' : ''}${fmtCOP(item.price)} c/u</div>
          </div>
          <div class="stock-controls">
            <button type="button" class="qty-btn" data-cart-dec="${idx}">−</button>
            <strong style="min-width:22px;text-align:center;">${item.qty}</strong>
            <button type="button" class="qty-btn" data-cart-inc="${idx}">+</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderAll() {
  renderSyncStatus();
  renderKPIs();
  renderCuchareables();
  renderArrozSelectors();
  renderStockManager();
  renderHistory();
  renderFloatingCart();
  if (!document.getElementById('checkoutModal').classList.contains('hidden')) {
    renderCheckoutModal();
  }
}

// ---- Acciones del Carrito ----
function addCuchareableToCart(productId) {
  const prod = snapshot.inventory.find((p) => p.id === productId);
  if (!prod) return;
  const inCart = getCartQtyForProduct(productId);
  if (inCart >= prod.stock) {
    showToast('No hay más stock disponible de este sabor.');
    return;
  }

  const existing = cart.find((c) => c.type === 'cuchareable' && c.productId === productId);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      cartKey: productId,
      type: 'cuchareable',
      productId: prod.id,
      name: `Cuchareable ${prod.flavor}`,
      size: prod.size,
      price: prod.price,
      qty: 1,
      topping: null,
      salsa: null
    });
  }
  renderCuchareables();
  renderFloatingCart();
}

function addArrozToCart() {
  const key = `arroz-12|${selectedTopping || ''}|${selectedSalsa || ''}`;
  const existing = cart.find((c) => c.cartKey === key);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      cartKey: key,
      type: 'arroz',
      productId: 'arroz-12',
      name: 'Arroz con Leche',
      size: '12 oz',
      price: ARROZ_PRICE,
      qty: 1,
      topping: selectedTopping,
      salsa: selectedSalsa
    });
  }
  showToast('🍚 Arroz con leche agregado al pedido');
  renderFloatingCart();
}

// ---- Eventos de UI ----
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    document.getElementById(`tab-${activeTab}`).classList.remove('hidden');
    document.getElementById('kpiSection').classList.toggle('hidden', activeTab !== 'sell');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

// Delegación Cuchareables
document.getElementById('cuchareablesList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-add-cuch]');
  if (!btn || btn.disabled) return;
  addCuchareableToCart(btn.dataset.addCuch);
});

// Delegación Chips Arroz con Leche
document.getElementById('arrozToppingsWrap').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-topping]');
  if (!btn) return;
  const val = btn.dataset.topping;
  selectedTopping = selectedTopping === val ? null : val;
  renderArrozSelectors();
});

document.getElementById('arrozSalsasWrap').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-salsa]');
  if (!btn) return;
  const val = btn.dataset.salsa;
  selectedSalsa = selectedSalsa === val ? null : val;
  renderArrozSelectors();
});

document.getElementById('btnAddArroz').addEventListener('click', addArrozToCart);

// Checkout Modal
const checkoutModal = document.getElementById('checkoutModal');
document.getElementById('btnOpenCheckout').addEventListener('click', () => {
  renderCheckoutModal();
  checkoutModal.classList.remove('hidden');
});
document.getElementById('btnCloseCheckout').addEventListener('click', () => {
  checkoutModal.classList.add('hidden');
});
checkoutModal.addEventListener('click', (e) => {
  if (e.target === checkoutModal) checkoutModal.classList.add('hidden');
});

document.querySelectorAll('.pay-option').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedPayMethod = btn.dataset.pay;
    document.querySelectorAll('.pay-option').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.getElementById('checkoutItemsList').addEventListener('click', (e) => {
  const dec = e.target.closest('[data-cart-dec]');
  const inc = e.target.closest('[data-cart-inc]');
  if (dec) {
    const idx = Number(dec.dataset.cartDec);
    if (cart[idx]) {
      cart[idx].qty -= 1;
      if (cart[idx].qty <= 0) cart.splice(idx, 1);
      renderCheckoutModal();
      renderCuchareables();
      renderFloatingCart();
    }
  } else if (inc) {
    const idx = Number(inc.dataset.cartInc);
    const item = cart[idx];
    if (!item) return;
    if (item.type === 'cuchareable') {
      const prod = snapshot.inventory.find((p) => p.id === item.productId);
      if (prod && getCartQtyForProduct(item.productId) >= prod.stock) {
        showToast('Llegaste al stock máximo disponible.');
        return;
      }
    }
    item.qty += 1;
    renderCheckoutModal();
    renderCuchareables();
    renderFloatingCart();
  }
});

document.getElementById('btnClearCart').addEventListener('click', () => {
  cart = [];
  checkoutModal.classList.add('hidden');
  renderCuchareables();
  renderFloatingCart();
});

document.getElementById('btnConfirmSale').addEventListener('click', async () => {
  if (cart.length === 0) return;
  const note = document.getElementById('checkoutNote').value;
  const itemsCopy = [...cart];

  cart = [];
  document.getElementById('checkoutNote').value = '';
  checkoutModal.classList.add('hidden');
  renderFloatingCart();

  await db.recordSale({
    items: itemsCopy,
    paymentMethod: selectedPayMethod,
    note
  });

  selectedTopping = null;
  selectedSalsa = null;
  renderArrozSelectors();
  showToast(
    selectedPayMethod === 'efectivo'
      ? '✅ Venta en Efectivo registrada'
      : '✅ Venta por Transferencia registrada'
  );
});

// Stock Manager
const stockEl = document.getElementById('stockManagerList');
stockEl.addEventListener('click', async (e) => {
  const dec = e.target.closest('[data-stock-dec]');
  const inc = e.target.closest('[data-stock-inc]');
  if (dec) await db.adjustStock(dec.dataset.stockDec, -1);
  if (inc) await db.adjustStock(inc.dataset.stockInc, +1);
});
stockEl.addEventListener('change', async (e) => {
  const inp = e.target.closest('[data-stock-input]');
  if (!inp) return;
  await db.setStock(inp.dataset.stockInput, inp.value);
  showToast('Stock actualizado');
});

document.getElementById('btnResetInitialStock').addEventListener('click', async () => {
  if (!confirm('¿Restablecer los 10 sabores de cuchareables al lote inicial (36 unidades)?')) return;
  await db.resetInitialStock();
  showToast('📦 Lote inicial restablecido');
});

// Historial
document.getElementById('filterShiftBtn').addEventListener('click', () => {
  historyFilter = 'shift';
  document.getElementById('filterShiftBtn').classList.add('active');
  document.getElementById('filterAllBtn').classList.remove('active');
  renderHistory();
});
document.getElementById('filterAllBtn').addEventListener('click', () => {
  historyFilter = 'all';
  document.getElementById('filterAllBtn').classList.add('active');
  document.getElementById('filterShiftBtn').classList.remove('active');
  renderHistory();
});

document.getElementById('salesHistoryList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-void-sale]');
  if (!btn) return;
  const sale = snapshot.sales.find((s) => s.id === btn.dataset.voidSale);
  if (!sale) return;
  if (!confirm(`¿Anular esta venta de ${fmtCOP(sale.total)} y devolver el stock de cuchareables?`)) return;
  await db.voidSale(sale);
  showToast('↩️ Venta anulada y stock restaurado');
});

document.getElementById('btnCopyWhatsapp').addEventListener('click', async () => {
  const list = getFilteredSales(historyFilter === 'shift');
  const { cash, digital, total, arrozSold, cuchSold } = computeTotals(list);
  const stockLines = snapshot.inventory
    .map((p) => `• ${p.flavor} ${p.size}: ${p.stock} disp.`)
    .join('\n');

  const summary = [
    `🍮 *RESUMEN DOLCE MOOD* (${historyFilter === 'shift' ? snapshot.meta?.currentDayKey : 'Histórico'})`,
    `💵 Efectivo: *${fmtCOP(cash)}*`,
    `📲 Transferencia: *${fmtCOP(digital)}*`,
    `💰 *TOTAL CAJA: ${fmtCOP(total)}*`,
    ``,
    `📊 *Unidades vendidas:*`,
    `• Cuchareables: ${cuchSold}`,
    `• Arroz con leche: ${arrozSold}`,
    ``,
    `📦 *Stock restante Cuchareables:*`,
    stockLines
  ].join('\n');

  try {
    await navigator.clipboard.writeText(summary);
    showToast('📋 Resumen copiado para WhatsApp');
  } catch (_) {
    prompt('Copia este resumen:', summary);
  }
});

// Cierre de turno & Respaldo JSON
document.getElementById('btnNewShift').addEventListener('click', async () => {
  if (!confirm('¿Iniciar un nuevo turno en $0? Tus ventas anteriores quedarán guardadas en el historial.')) return;
  await db.startNewShift(false);
  showToast('✨ Nuevo turno iniciado');
});

document.getElementById('btnNewShiftAndStock').addEventListener('click', async () => {
  if (!confirm('¿Iniciar nuevo turno en $0 y restablecer los 36 cuchareables del lote inicial?')) return;
  await db.startNewShift(true);
  showToast('✨ Nuevo turno y lote inicial listos');
});

function buildJsonFile() {
  const payload = db.exportBackupPayload();
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const filename = `dolce-mood-respaldo-${stamp}.json`;
  const jsonText = JSON.stringify(payload, null, 2);
  return { filename, blob: new Blob([jsonText], { type: 'application/json' }) };
}

document.getElementById('btnExportJson').addEventListener('click', () => {
  const { filename, blob } = buildJsonFile();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('⬇️ Respaldo .JSON descargado');
});

document.getElementById('btnShareJson').addEventListener('click', async () => {
  const { filename, blob } = buildJsonFile();
  const file = new File([blob], filename, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title: 'Respaldo Dolce Mood',
        text: 'Copia de seguridad de inventario y ventas de Dolce Mood',
        files: [file]
      });
      return;
    } catch (_) {}
  }
  document.getElementById('btnExportJson').click();
});

document.getElementById('importJsonInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const countSales = Array.isArray(parsed.sales) ? parsed.sales.length : 0;
    const countInv = Array.isArray(parsed.inventory) ? parsed.inventory.length : 0;
    if (!confirm(`Se encontró un respaldo con ${countInv} productos y ${countSales} ventas. ¿Deseas restaurarlo?`)) {
      return;
    }
    await db.importBackupPayload(parsed);
    showToast('✅ Respaldo restaurado correctamente');
  } catch (err) {
    alert('No se pudo cargar el archivo JSON: ' + (err.message || err));
  }
});

// Login / Logout Firebase
const loginModal = document.getElementById('loginModal');
const loginForm = document.getElementById('loginForm');
const loginError = document.getElementById('loginError');

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.style.display = 'none';
  const email = document.getElementById('loginEmail').value;
  const pass = document.getElementById('loginPass').value;
  const btn = document.getElementById('btnLoginSubmit');
  btn.disabled = true;
  btn.textContent = 'Verificando...';

  try {
    await db.login(email, pass);
    loginForm.reset();
    loginModal.classList.add('hidden');
  } catch (err) {
    loginError.textContent = 'Correo o contraseña incorrectos (o sin conexión en el primer acceso).';
    loginError.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar a Dolce Mood';
  }
});

document.getElementById('btnLogout').addEventListener('click', async () => {
  if (!confirm('¿Cerrar sesión en este dispositivo?')) return;
  await db.logout();
});

// Escuchar cambios de conexión del iPhone
window.addEventListener('online', () => {
  renderSyncStatus();
  showToast('🌐 Conexión recuperada · Sincronizando');
});
window.addEventListener('offline', () => {
  renderSyncStatus();
  showToast('📴 Modo offline · Tus ventas se guardan local');
});

// Registrar Service Worker para funcionamiento 100% offline
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('SW registration skipped:', err);
    });
  });
}

// Arranque principal
db.subscribe((nextSnap) => {
  snapshot = nextSnap;
  renderAll();
});

db.initAuth((user) => {
  if (db.mode === 'firebase' && !user) {
    loginModal.classList.remove('hidden');
  } else {
    loginModal.classList.add('hidden');
  }
  renderAll();
});
