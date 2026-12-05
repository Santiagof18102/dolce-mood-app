import { DolceMoodDB } from './db.js';

const db = new DolceMoodDB();

let snapshot = db.getSnapshot();
let activeTab = 'sell';
let sellMode = 'feria'; // 'feria' | 'pedido'
let ordersFilter = 'pending'; // 'pending' | 'delivered'
let histScope = 'general'; // 'general' | 'feria' | 'normal'
let histSelectedGroupId = 'ALL';

// Checkout state
let checkoutOrderStatus = 'pending';
let selectedPayMethod = 'efectivo';

// Collect payment modal state
let collectTargetSaleId = null;
let collectMode = 'deliver'; // 'deliver' | 'pay-only'

// Carrito: [{ productId, flavor, name, size, price, qty }]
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

function getTodayDateISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCartQtyForProduct(productId) {
  return cart
    .filter((c) => c.productId === productId)
    .reduce((sum, c) => sum + c.qty, 0);
}

function countUnitsInSale(sale) {
  return (sale.items || []).reduce((s, it) => s + Number(it.qty || 0), 0);
}

function getTotalAvailableStock() {
  return snapshot.inventory.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)), 0);
}

function getStockBreakdownBySize() {
  let total6 = 0;
  let total12 = 0;
  let totalOther = 0;
  const flavors = new Set();

  snapshot.inventory.forEach((p) => {
    const qty = Math.max(0, Number(p.stock || 0));
    const normSize = String(p.size || '').toLowerCase().replace(/\s+/g, '');
    if (normSize === '6oz') total6 += qty;
    else if (normSize === '12oz') total12 += qty;
    else totalOther += qty;
    if (p.flavor) flavors.add(String(p.flavor).trim().toLowerCase());
  });

  return {
    total6,
    total12,
    totalOther,
    totalAll: total6 + total12 + totalOther,
    flavorCount: flavors.size,
    presentationCount: snapshot.inventory.length
  };
}

function groupInventoryByFlavor() {
  const grouped = [];
  const byFlavor = new Map();

  snapshot.inventory.forEach((item) => {
    const key = String(item.flavor || '').trim().toLowerCase();
    if (!byFlavor.has(key)) {
      const entry = {
        key,
        flavor: item.flavor,
        accent: item.accent || '#A3E635',
        variants: []
      };
      byFlavor.set(key, entry);
      grouped.push(entry);
    }
    byFlavor.get(key).variants.push(item);
  });

  // Ordenar tamaños dentro de cada sabor (6 oz antes que 12 oz)
  grouped.forEach((g) => {
    g.variants.sort((a, b) => {
      const numA = parseInt(String(a.size || ''), 10) || 99;
      const numB = parseInt(String(b.size || ''), 10) || 99;
      return numA - numB;
    });
  });

  return grouped;
}

function getActiveGroups() {
  return snapshot.groups.filter((g) => g.status !== 'closed');
}

function getSelectedActiveGroup() {
  const activeGroups = getActiveGroups();
  if (activeGroups.length === 0) return null;
  const cfgId = snapshot.config?.activeGroupId;
  return activeGroups.find((g) => g.id === cfgId) || activeGroups[0];
}

function getGroupNameById(groupId, fallbackName = null) {
  if (!groupId) return fallbackName || 'Sin grupo';
  const found = snapshot.groups.find((g) => g.id === groupId);
  return found ? found.name : fallbackName || 'Feria eliminada';
}

function computeRevenueMetrics(salesList) {
  let cash = 0;
  let transfer = 0;
  let unpaidTotal = 0;
  let unitsDelivered = 0;
  let unitsPending = 0;
  let activeCount = 0;

  salesList.forEach((sale) => {
    if (sale.orderStatus === 'voided') return;
    activeCount += 1;
    const units = countUnitsInSale(sale);

    if (sale.paymentStatus === 'paid') {
      if (sale.paymentMethod === 'efectivo') cash += sale.total;
      else transfer += sale.total;
    } else {
      unpaidTotal += sale.total;
    }

    if (sale.orderStatus === 'pending') unitsPending += units;
    else unitsDelivered += units;
  });

  return {
    cash,
    transfer,
    collected: cash + transfer,
    unpaidTotal,
    unitsDelivered,
    unitsPending,
    totalUnits: unitsDelivered + unitsPending,
    activeCount
  };
}

function summarizePendingByFlavor(pendingSales) {
  const counts = new Map();
  pendingSales.forEach((sale) => {
    (sale.items || []).forEach((it) => {
      const label = `${it.flavor || it.name} ${it.size || ''}`.trim();
      counts.set(label, (counts.get(label) || 0) + Number(it.qty || 0));
    });
  });
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
}

// ---- Renderizado General ----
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

  document.getElementById('localModeBanner').classList.toggle('hidden', snapshot.mode !== 'local');

  const pendingCount = snapshot.sales.filter(
    (s) => s.saleType === 'pedido' && s.orderStatus === 'pending'
  ).length;
  const navBadge = document.getElementById('pendingNavBadge');
  navBadge.textContent = String(pendingCount);
  navBadge.classList.toggle('hidden', pendingCount === 0);

  document.getElementById('infoEngine').textContent =
    snapshot.mode === 'firebase' ? 'Firebase Firestore + IndexedDB' : 'IndexedDB Local';
  document.getElementById('infoUser').textContent =
    snapshot.user ? `${snapshot.user.displayName} (${snapshot.user.email})` : '—';
  document.getElementById('infoOnline').textContent =
    navigator.onLine ? 'Con conexión' : 'Sin internet (offline)';
  document.getElementById('infoGroupsCount').textContent = String(snapshot.groups.length);
  document.getElementById('infoSalesCount').textContent = String(
    snapshot.sales.filter((s) => s.orderStatus !== 'voided').length
  );
  document.getElementById('btnLogout').classList.toggle(
    'hidden',
    snapshot.mode !== 'firebase' || !snapshot.user
  );
}

// ---- TAB 1: VENDER (CUCHAREABLES) ----
function renderSellTab() {
  document.getElementById('modeFeriaBtn').classList.toggle('active', sellMode === 'feria');
  document.getElementById('modePedidoBtn').classList.toggle('active', sellMode === 'pedido');
  document.getElementById('feriaGroupBar').classList.toggle('hidden', sellMode !== 'feria');
  document.getElementById('normalModePill').classList.toggle('hidden', sellMode !== 'pedido');

  const kpiGrid = document.getElementById('sellKpiGrid');
  const stockDisp = getTotalAvailableStock();

  if (sellMode === 'feria') {
    const activeGroups = getActiveGroups();
    const sel = document.getElementById('activeGroupSelect');
    const selectedGroup = getSelectedActiveGroup();

    if (activeGroups.length === 0) {
      sel.innerHTML = `<option value="">— Crea una feria primero —</option>`;
      document.getElementById('feriaGroupDate').textContent = '';
      kpiGrid.innerHTML = `
        <div class="kpi-card kpi-warn" style="grid-column:span 2;text-align:center;">
          <div class="kpi-label" style="justify-content:center;">🎪 Sin feria activa</div>
          <div style="font-size:0.82rem;font-weight:800;margin-top:4px;">
            Toca <strong>+ Nueva</strong> arriba para crear un grupo de venta · Stock disp: <strong>${stockDisp}</strong>
          </div>
        </div>
      `;
    } else {
      sel.innerHTML = activeGroups
        .map(
          (g) =>
            `<option value="${escapeHtml(g.id)}" ${
              selectedGroup && g.id === selectedGroup.id ? 'selected' : ''
            }>${escapeHtml(g.name)}</option>`
        )
        .join('');
      document.getElementById('feriaGroupDate').textContent = selectedGroup?.dateLabel || '';

      const feriaSales = snapshot.sales.filter(
        (s) => s.saleType === 'feria' && s.groupId === selectedGroup.id && s.orderStatus !== 'voided'
      );
      const m = computeRevenueMetrics(feriaSales);
      kpiGrid.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">💵 Efectivo</div>
          <div class="kpi-value">${fmtCOP(m.cash)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">📲 Transferencia</div>
          <div class="kpi-value">${fmtCOP(m.transfer)}</div>
        </div>
        <div class="kpi-card kpi-total">
          <div>
            <div class="kpi-label">💰 ${escapeHtml(selectedGroup.name)}</div>
            <div class="kpi-sub">🍮 ${m.totalUnits} vendidos · 📦 ${stockDisp} en stock</div>
          </div>
          <div class="kpi-value">${fmtCOP(m.collected)}</div>
        </div>
      `;
    }
  } else {
    const normalSales = snapshot.sales.filter(
      (s) => s.saleType === 'pedido' && s.orderStatus !== 'voided'
    );
    const pendingList = normalSales.filter((s) => s.orderStatus === 'pending');
    const pendingUnits = pendingList.reduce((acc, s) => acc + countUnitsInSale(s), 0);
    const pendingUnpaid = pendingList
      .filter((s) => s.paymentStatus !== 'paid')
      .reduce((acc, s) => acc + s.total, 0);
    const m = computeRevenueMetrics(normalSales);

    kpiGrid.innerHTML = `
      <div class="kpi-card kpi-warn">
        <div class="kpi-label">⏳ Pedidos pend.</div>
        <div class="kpi-value">${pendingList.length} <span style="font-size:0.82rem;">(${pendingUnits} uds)</span></div>
        <div class="kpi-sub">Por cobrar: ${fmtCOP(pendingUnpaid)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">💰 Cobrado normal</div>
        <div class="kpi-value">${fmtCOP(m.collected)}</div>
        <div class="kpi-sub">🍮 ${m.unitsDelivered} entregados</div>
      </div>
    `;
  }

  renderCuchareablesGrid();
}

function renderCuchareablesGrid() {
  const container = document.getElementById('cuchareablesList');
  const grouped = groupInventoryByFlavor();

  if (grouped.length === 0) {
    container.innerHTML = `<div class="empty-state">${
      snapshot.inventoryLoaded
        ? 'No tienes sabores creados. Ve a la pestaña <strong>📦 Stock</strong> para agregar sabores.'
        : 'Cargando sabores de cuchareables...'
    }</div>`;
    return;
  }

  const isPedido = sellMode === 'pedido';

  container.innerHTML = grouped
    .map((group) => {
      const buttonsHtml = group.variants
        .map((v) => {
          const inCart = getCartQtyForProduct(v.id);
          const stockNum = Math.max(0, Number(v.stock || 0));
          const remaining = Math.max(0, stockNum - inCart);

          let badgeClass = '';
          let badgeText = '';
          let disabledAttr = '';

          if (isPedido) {
            badgeClass = 'preorder';
            badgeText = stockNum > 0 ? `Bajo pedido · Stock ${stockNum}` : 'Bajo pedido';
          } else {
            badgeClass = remaining === 0 ? 'out' : remaining <= 2 ? 'low' : '';
            badgeText = remaining === 0 ? 'Agotado' : `${remaining} disp.`;
            if (remaining <= 0) disabledAttr = 'disabled';
          }

          return `
            <button
              type="button"
              class="size-btn ${inCart > 0 ? 'in-cart' : ''}"
              data-add-cuch="${escapeHtml(v.id)}"
              ${disabledAttr}
            >
              ${inCart > 0 ? `<span class="cart-badge">${inCart}</span>` : ''}
              <div class="size-top">
                <span>${escapeHtml(v.size)}</span>
                <span class="size-price">${fmtCOP(v.price)}</span>
              </div>
              <span class="size-stock ${badgeClass}">${badgeText}</span>
            </button>
          `;
        })
        .join('');

      const singleClass = group.variants.length === 1 ? 'single-size' : '';

      return `
        <article class="flavor-card">
          <div class="flavor-head">
            <div class="flavor-name-wrap">
              <span class="flavor-dot" style="background:${escapeHtml(group.accent)}"></span>
              <span class="flavor-name">${escapeHtml(group.flavor)}</span>
            </div>
          </div>
          <div class="flavor-sizes ${singleClass}">${buttonsHtml}</div>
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
    `${totalQty} ${totalQty === 1 ? 'cuchareable' : 'cuchareables'} · ${sellMode === 'feria' ? 'Feria' : 'Pedido normal'}`;
  document.getElementById('cartTotalText').textContent = fmtCOP(totalAmount);
  document.getElementById('btnOpenCheckout').textContent =
    sellMode === 'feria' ? 'Cobrar Feria →' : 'Guardar Pedido →';
}

// ---- TAB 2: PEDIDOS PENDIENTES / NORMALES ----
function renderOrdersTab() {
  const normalSales = snapshot.sales.filter((s) => s.saleType === 'pedido');
  const pendingSales = normalSales.filter((s) => s.orderStatus === 'pending');
  const deliveredSales = normalSales.filter((s) => s.orderStatus !== 'pending');

  document.getElementById('ordersPendingBtn').classList.toggle('active', ordersFilter === 'pending');
  document.getElementById('ordersDeliveredBtn').classList.toggle('active', ordersFilter === 'delivered');
  document.getElementById('ordersPendingBtn').textContent = `⏳ Pendientes (${pendingSales.length})`;

  const pendingUnits = pendingSales.reduce((acc, s) => acc + countUnitsInSale(s), 0);
  const unpaidAmt = pendingSales
    .filter((s) => s.paymentStatus !== 'paid')
    .reduce((acc, s) => acc + s.total, 0);
  const prepaidAmt = pendingSales
    .filter((s) => s.paymentStatus === 'paid')
    .reduce((acc, s) => acc + s.total, 0);

  const summaryBox = document.getElementById('ordersSummaryBox');
  const prepBox = document.getElementById('prepBreakdownBox');
  const prepChips = document.getElementById('prepBreakdownChips');

  if (ordersFilter === 'pending') {
    summaryBox.innerHTML = `
      <div class="kpi-card kpi-warn">
        <div class="kpi-label">🍮 Por preparar</div>
        <div class="kpi-value">${pendingUnits} ${pendingUnits === 1 ? 'unidad' : 'unidades'}</div>
        <div class="kpi-sub">${pendingSales.length} pedidos abiertos</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">🔴 Por cobrar</div>
        <div class="kpi-value">${fmtCOP(unpaidAmt)}</div>
        <div class="kpi-sub">Ya pagado: ${fmtCOP(prepaidAmt)}</div>
      </div>
    `;

    const flavorTotals = summarizePendingByFlavor(pendingSales);
    if (flavorTotals.length > 0) {
      prepBox.classList.remove('hidden');
      prepChips.innerHTML = flavorTotals
        .map(([label, qty]) => `<span class="prep-chip">${qty}× ${escapeHtml(label)}</span>`)
        .join('');
    } else {
      prepBox.classList.add('hidden');
    }
    document.getElementById('btnCopyPrepList').classList.remove('hidden');
  } else {
    const m = computeRevenueMetrics(deliveredSales);
    summaryBox.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">💵 Efectivo</div>
        <div class="kpi-value">${fmtCOP(m.cash)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">📲 Transferencia</div>
        <div class="kpi-value">${fmtCOP(m.transfer)}</div>
      </div>
    `;
    prepBox.classList.add('hidden');
    document.getElementById('btnCopyPrepList').classList.add('hidden');
  }

  const list = ordersFilter === 'pending' ? pendingSales : deliveredSales;
  const container = document.getElementById('ordersList');

  if (list.length === 0) {
    container.innerHTML = `<div class="empty-state">${
      ordersFilter === 'pending'
        ? 'No tienes pedidos pendientes por entregar 🎉'
        : 'Aún no hay pedidos normales entregados.'
    }</div>`;
    return;
  }

  container.innerHTML = list.map((sale) => renderSaleCardHtml(sale)).join('');
}

// ---- TAB 3: STOCK DE CUCHAREABLES ----
function renderStockTab() {
  const { total6, total12, totalAll, flavorCount, presentationCount } = getStockBreakdownBySize();

  document.getElementById('stockKpiGrid').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">🍮 Total 6 oz</div>
      <div class="kpi-value">${total6} <span style="font-size:0.82rem;">uds</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">🍮 Total 12 oz</div>
      <div class="kpi-value">${total12} <span style="font-size:0.82rem;">uds</span></div>
    </div>
    <div class="kpi-card kpi-total">
      <div>
        <div class="kpi-label">📦 Stock Total General</div>
        <div class="kpi-sub">${flavorCount} ${flavorCount === 1 ? 'sabor' : 'sabores'} · ${presentationCount} ${presentationCount === 1 ? 'presentación' : 'presentaciones'}</div>
      </div>
      <div class="kpi-value">${totalAll} uds</div>
    </div>
  `;

  const container = document.getElementById('stockManagerList');
  const grouped = groupInventoryByFlavor();

  if (grouped.length === 0) {
    container.innerHTML = `<div class="empty-state">No tienes sabores en tu inventario. Toca <strong>+ Agregar nuevo sabor / tamaño</strong> o <strong>🔄 Lote base (36)</strong>.</div>`;
    return;
  }

  container.innerHTML = grouped
    .map((group) => {
      const hasMultiple = group.variants.length > 1;
      const variantsHtml = group.variants
        .map(
          (item) => `
          <div class="stock-variant-row">
            <div>
              <div style="font-weight:800;font-size:0.88rem;">${escapeHtml(item.size)}</div>
              <div style="font-size:0.73rem;color:#4B5563;font-weight:700;">${fmtCOP(item.price)}</div>
            </div>
            <div class="qty-controls">
              <button type="button" class="qty-btn" data-stock-dec="${escapeHtml(item.id)}" aria-label="Restar stock">−</button>
              <input type="number" min="0" max="999" class="qty-input" value="${item.stock}" data-stock-input="${escapeHtml(item.id)}" aria-label="Stock ${escapeHtml(item.flavor)} ${escapeHtml(item.size)}" />
              <button type="button" class="qty-btn" data-stock-inc="${escapeHtml(item.id)}" aria-label="Sumar stock">+</button>
              <button type="button" class="icon-del-btn" data-delete-product="${escapeHtml(item.id)}" title="Eliminar ${escapeHtml(item.flavor)} ${escapeHtml(item.size)}" aria-label="Eliminar presentación">🗑️</button>
            </div>
          </div>
        `
        )
        .join('');

      return `
        <article class="stock-flavor-card">
          <div class="stock-flavor-head">
            <div class="flavor-name-wrap">
              <span class="flavor-dot" style="background:${escapeHtml(group.accent)};flex-shrink:0;"></span>
              <span class="flavor-name">${escapeHtml(group.flavor)}</span>
            </div>
            ${
              hasMultiple
                ? `<button type="button" class="btn-del-flavor" data-delete-flavor="${escapeHtml(group.flavor)}">🗑️ Eliminar sabor</button>`
                : ''
            }
          </div>
          ${variantsHtml}
        </article>
      `;
    })
    .join('');
}

// ---- TAB 4: HISTORIAL (GENERAL / POR FERIA / SIN GRUPO) ----
function getHistoryFilteredSales() {
  if (histScope === 'general') return snapshot.sales;
  if (histScope === 'normal') return snapshot.sales.filter((s) => s.saleType === 'pedido');
  const feriaOnly = snapshot.sales.filter((s) => s.saleType === 'feria');
  if (histSelectedGroupId === 'ALL') return feriaOnly;
  return feriaOnly.filter((s) => s.groupId === histSelectedGroupId);
}

function renderHistoryTab() {
  document.querySelectorAll('[data-hist-scope]').forEach((b) => {
    b.classList.toggle('active', b.dataset.histScope === histScope);
  });

  const filterWrap = document.getElementById('histGroupFilterWrap');
  const breakdownEl = document.getElementById('histFeriasBreakdown');
  filterWrap.classList.toggle('hidden', histScope !== 'feria');

  if (histScope === 'feria') {
    const sel = document.getElementById('histGroupSelect');
    const options = [
      `<option value="ALL" ${histSelectedGroupId === 'ALL' ? 'selected' : ''}>Todas las ferias (${snapshot.groups.length})</option>`,
      ...snapshot.groups.map(
        (g) =>
          `<option value="${escapeHtml(g.id)}" ${
            histSelectedGroupId === g.id ? 'selected' : ''
          }>${escapeHtml(g.name)}${g.status === 'closed' ? ' (Cerrada)' : ''}</option>`
      )
    ];
    sel.innerHTML = options.join('');

    if (histSelectedGroupId === 'ALL' && snapshot.groups.length > 0) {
      breakdownEl.classList.remove('hidden');
      breakdownEl.innerHTML =
        `<div class="chip-group-label" style="margin:0 0 6px;">Resumen por feria (toca una para ver detalle)</div>` +
        snapshot.groups
          .map((g) => {
            const gSales = snapshot.sales.filter(
              (s) => s.saleType === 'feria' && s.groupId === g.id && s.orderStatus !== 'voided'
            );
            const m = computeRevenueMetrics(gSales);
            return `
              <div class="feria-summary-row" data-jump-group="${escapeHtml(g.id)}">
                <div>
                  <div style="font-weight:800;font-size:0.9rem;">🎪 ${escapeHtml(g.name)}</div>
                  <div class="sale-meta">${escapeHtml(g.dateLabel || '')} · 🍮 ${m.totalUnits} uds · ${m.activeCount} ventas</div>
                </div>
                <div style="text-align:right;">
                  <div style="font-family:'Fredoka',sans-serif;font-size:1.05rem;color:var(--purple-dark);">${fmtCOP(m.collected)}</div>
                  <span class="pill-badge ${g.status === 'closed' ? 'badge-closed' : 'badge-active'}">${g.status === 'closed' ? 'Cerrada' : 'Activa'}</span>
                </div>
              </div>
            `;
          })
          .join('');
    } else {
      breakdownEl.classList.add('hidden');
      breakdownEl.innerHTML = '';
    }
  } else {
    breakdownEl.classList.add('hidden');
    breakdownEl.innerHTML = '';
  }

  const list = getHistoryFilteredSales();
  const m = computeRevenueMetrics(list);
  const scopeTitle =
    histScope === 'general'
      ? 'Total General'
      : histScope === 'normal'
      ? 'Total Sin Grupo (Pedidos)'
      : histSelectedGroupId === 'ALL'
      ? 'Total Todas las Ferias'
      : getGroupNameById(histSelectedGroupId);

  document.getElementById('histKpiGrid').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">💵 Efectivo</div>
      <div class="kpi-value">${fmtCOP(m.cash)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">📲 Transferencia</div>
      <div class="kpi-value">${fmtCOP(m.transfer)}</div>
    </div>
    <div class="kpi-card kpi-total">
      <div>
        <div class="kpi-label">💰 ${escapeHtml(scopeTitle)}</div>
        <div class="kpi-sub">🍮 ${m.totalUnits} cuchareables · ${m.activeCount} ventas${m.unpaidTotal > 0 ? ` · 🔴 ${fmtCOP(m.unpaidTotal)} pend.` : ''}</div>
      </div>
      <div class="kpi-value">${fmtCOP(m.collected)}</div>
    </div>
  `;

  const container = document.getElementById('salesHistoryList');
  if (list.length === 0) {
    container.innerHTML = `<div class="empty-state">No hay ventas registradas en esta vista.</div>`;
    return;
  }

  container.innerHTML = list.map((sale) => renderSaleCardHtml(sale)).join('');
}

function renderSaleCardHtml(sale) {
  const isVoided = sale.orderStatus === 'voided';
  const isPending = sale.orderStatus === 'pending';
  const isPaid = sale.paymentStatus === 'paid';
  const dateObj = new Date(sale.createdAtMs || sale.createdAtISO);
  const timeStr = dateObj.toLocaleString('es-CO', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });

  const typeBadge =
    sale.saleType === 'feria'
      ? `<span class="pill-badge badge-feria">🎪 ${escapeHtml(getGroupNameById(sale.groupId, sale.groupName))}</span>`
      : `<span class="pill-badge badge-normal">📝 Sin grupo</span>`;

  let statusBadge = '';
  if (isVoided) statusBadge = `<span class="pill-badge badge-voided">Anulada</span>`;
  else if (isPending) statusBadge = `<span class="pill-badge badge-pending">⏳ Pendiente</span>`;

  let payBadge = '';
  if (!isVoided) {
    if (!isPaid) payBadge = `<span class="pill-badge badge-unpaid">🔴 Por pagar</span>`;
    else if (sale.paymentMethod === 'efectivo') payBadge = `<span class="pill-badge badge-efectivo">💵 Efectivo</span>`;
    else payBadge = `<span class="pill-badge badge-transferencia">📲 Transferencia</span>`;
  }

  const customerHtml =
    sale.customerName || sale.deliveryInfo
      ? `
        <div class="customer-box">
          ${sale.customerName ? `<div>👤 ${escapeHtml(sale.customerName)}</div>` : ''}
          ${sale.deliveryInfo ? `<div class="customer-sub">📍 ${escapeHtml(sale.deliveryInfo)}</div>` : ''}
        </div>
      `
      : '';

  const itemsHtml = (sale.items || [])
    .map(
      (it) =>
        `<li>${it.qty}× ${escapeHtml(it.name)} (${escapeHtml(it.size)}) · ${fmtCOP(it.price * it.qty)}</li>`
    )
    .join('');

  let actionsHtml = '';
  if (!isVoided) {
    if (isPending) {
      actionsHtml = `
        <div class="card-actions">
          <button type="button" class="btn btn-success btn-sm" data-deliver-sale="${escapeHtml(sale.id)}">✅ Entregar</button>
          ${
            !isPaid
              ? `<button type="button" class="btn btn-sky btn-sm" data-pay-sale="${escapeHtml(sale.id)}">💳 Pago</button>`
              : ''
          }
          <button type="button" class="btn btn-danger btn-sm" data-void-sale="${escapeHtml(sale.id)}">✕</button>
        </div>
      `;
    } else {
      actionsHtml = `
        <button type="button" class="btn btn-danger btn-sm" data-void-sale="${escapeHtml(sale.id)}">Anular</button>
      `;
    }
  } else {
    actionsHtml = `<span class="sale-meta">Anulada por ${escapeHtml(sale.voidedBy || '')}</span>`;
  }

  return `
    <article class="sale-card ${isVoided ? 'voided' : ''} ${isPending ? 'pending-card' : ''}">
      <div class="sale-top">
        <div class="badges-row">${typeBadge}${statusBadge}${payBadge}</div>
        <strong style="font-family:'Fredoka',sans-serif;font-size:1.12rem;white-space:nowrap;">${fmtCOP(sale.total)}</strong>
      </div>
      ${customerHtml}
      <ul class="sale-items-list">${itemsHtml}</ul>
      ${sale.note ? `<div class="sale-meta">📝 ${escapeHtml(sale.note)}</div>` : ''}
      <div class="sale-footer">
        <span class="sale-meta">🕒 ${escapeHtml(timeStr)} · 👤 ${escapeHtml(sale.sellerName || 'Local')}</span>
        ${actionsHtml}
      </div>
    </article>
  `;
}

// ---- TAB 5: GESTIÓN DE FERIAS ----
function renderGroupsManagerTab() {
  const container = document.getElementById('groupsManagerList');
  if (snapshot.groups.length === 0) {
    container.innerHTML = `<div class="empty-state" style="margin-bottom:12px;">Aún no has creado ningún grupo de venta o feria. Toca el botón morado de arriba para crear el primero.</div>`;
    return;
  }

  const activeId = getSelectedActiveGroup()?.id;

  container.innerHTML = snapshot.groups
    .map((g) => {
      const gSales = snapshot.sales.filter(
        (s) => s.saleType === 'feria' && s.groupId === g.id && s.orderStatus !== 'voided'
      );
      const m = computeRevenueMetrics(gSales);
      const isClosed = g.status === 'closed';
      const isSelected = !isClosed && g.id === activeId;

      return `
        <article class="group-card">
          <div class="sale-top">
            <div>
              <div style="font-family:'Fredoka',sans-serif;font-size:1.05rem;font-weight:700;">
                🎪 ${escapeHtml(g.name)}
              </div>
              <div class="sale-meta">
                ${g.dateLabel ? `📅 ${escapeHtml(g.dateLabel)}` : ''}${g.notes ? ` · ${escapeHtml(g.notes)}` : ''}
              </div>
            </div>
            <span class="pill-badge ${isClosed ? 'badge-closed' : 'badge-active'}">
              ${isClosed ? 'Cerrada' : isSelected ? 'En uso' : 'Activa'}
            </span>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0;font-size:0.86rem;font-weight:800;">
            <span>🍮 ${m.totalUnits} cuchareables · ${m.activeCount} ventas</span>
            <span style="font-family:'Fredoka',sans-serif;font-size:1.1rem;color:var(--purple-dark);">${fmtCOP(m.collected)}</span>
          </div>

          <div class="card-actions">
            ${
              !isClosed && !isSelected
                ? `<button type="button" class="btn btn-primary btn-sm" data-use-group="${escapeHtml(g.id)}">Usar para vender</button>`
                : ''
            }
            <button type="button" class="btn btn-sky btn-sm" data-view-group="${escapeHtml(g.id)}">Ver ventas</button>
            <button type="button" class="btn btn-sm" data-edit-group="${escapeHtml(g.id)}">Editar</button>
            <button type="button" class="btn btn-sm" data-toggle-group="${escapeHtml(g.id)}">${isClosed ? 'Reabrir' : 'Cerrar'}</button>
            ${
              gSales.length === 0
                ? `<button type="button" class="btn btn-danger btn-sm" data-delete-group="${escapeHtml(g.id)}">Borrar</button>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');
}

// ---- MODAL CHECKOUT ----
function renderCheckoutModal() {
  const listEl = document.getElementById('checkoutItemsList');
  const totalAmount = cart.reduce((s, c) => s + c.price * c.qty, 0);
  document.getElementById('checkoutTotal').textContent = fmtCOP(totalAmount);

  const isPedido = sellMode === 'pedido';
  document.getElementById('checkoutModalTitle').textContent = isPedido
    ? 'Registrar Pedido Normal'
    : 'Cobrar Venta en Feria';

  const ctxEl = document.getElementById('checkoutContextBadge');
  if (isPedido) {
    ctxEl.innerHTML = `<span class="pill-badge badge-normal">📝 Sin grupo · Bajo pedido</span>`;
  } else {
    const grp = getSelectedActiveGroup();
    ctxEl.innerHTML = grp
      ? `<span class="pill-badge badge-feria">🎪 Grupo: ${escapeHtml(grp.name)}</span>`
      : `<span class="pill-badge badge-unpaid">⚠️ Crea una feria primero</span>`;
  }

  document.getElementById('pedidoExtraFields').classList.toggle('hidden', !isPedido);

  const allowUnpaid = isPedido && checkoutOrderStatus === 'pending';
  const unpaidBtn = document.getElementById('payOptUnpaid');
  const payGrid = document.getElementById('paySelectorGrid');
  unpaidBtn.classList.toggle('hidden', !allowUnpaid);
  payGrid.classList.toggle('cols-3', allowUnpaid);

  if (!allowUnpaid && selectedPayMethod === 'pendiente') {
    selectedPayMethod = 'efectivo';
  }

  document.querySelectorAll('[data-order-status]').forEach((b) => {
    b.classList.toggle('active', b.dataset.orderStatus === checkoutOrderStatus);
  });
  document.querySelectorAll('[data-pay]').forEach((b) => {
    b.classList.toggle('active', b.dataset.pay === selectedPayMethod);
  });

  document.getElementById('btnConfirmSale').textContent =
    isPedido && checkoutOrderStatus === 'pending'
      ? '📌 Guardar pendiente'
      : '✅ Confirmar venta';

  if (cart.length === 0) {
    listEl.innerHTML = `<div class="empty-state">Tu pedido está vacío.</div>`;
    document.getElementById('btnConfirmSale').disabled = true;
    return;
  }
  document.getElementById('btnConfirmSale').disabled = false;

  listEl.innerHTML = cart
    .map(
      (item, idx) => `
      <div class="cart-line">
        <div>
          <div class="cart-line-info">${escapeHtml(item.name)} (${escapeHtml(item.size)})</div>
          <div class="cart-line-sub">${fmtCOP(item.price)} c/u</div>
        </div>
        <div class="qty-controls">
          <button type="button" class="qty-btn" data-cart-dec="${idx}">−</button>
          <strong style="min-width:22px;text-align:center;">${item.qty}</strong>
          <button type="button" class="qty-btn" data-cart-inc="${idx}">+</button>
        </div>
      </div>
    `
    )
    .join('');
}

function renderAll() {
  renderSyncStatus();
  renderSellTab();
  renderOrdersTab();
  renderStockTab();
  renderHistoryTab();
  renderGroupsManagerTab();
  renderFloatingCart();
  if (!document.getElementById('checkoutModal').classList.contains('hidden')) {
    renderCheckoutModal();
  }
}

// ---- Lógica del Carrito ----
function addCuchareableToCart(productId) {
  const prod = snapshot.inventory.find((p) => p.id === productId);
  if (!prod) return;

  if (sellMode === 'feria') {
    const inCart = getCartQtyForProduct(productId);
    if (inCart >= Number(prod.stock || 0)) {
      showToast('No hay más stock disponible de este sabor.');
      return;
    }
  }

  const existing = cart.find((c) => c.productId === productId);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      productId: prod.id,
      flavor: prod.flavor,
      name: `Cuchareable ${prod.flavor}`,
      size: prod.size,
      price: Number(prod.price),
      qty: 1
    });
  }
  renderCuchareablesGrid();
  renderFloatingCart();
}

// ---- Navegación ----
function switchTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll('.nav-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === tabName)
  );
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
  document.getElementById(`tab-${tabName}`).classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// ---- Eventos Modo Venta ----
document.querySelectorAll('[data-sell-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    sellMode = btn.dataset.sellMode;
    // Si pasa de Pedido Normal a Feria con items que exceden el stock, ajustar suavemente
    if (sellMode === 'feria' && cart.length > 0) {
      let trimmed = false;
      cart = cart
        .map((it) => {
          const prod = snapshot.inventory.find((p) => p.id === it.productId);
          const maxStock = prod ? Math.max(0, Number(prod.stock || 0)) : 0;
          if (it.qty > maxStock) {
            trimmed = true;
            return { ...it, qty: maxStock };
          }
          return it;
        })
        .filter((it) => it.qty > 0);
      if (trimmed) showToast('Carrito ajustado al stock disponible para feria');
    }
    renderSellTab();
    renderFloatingCart();
  });
});

document.getElementById('activeGroupSelect').addEventListener('change', async (e) => {
  const val = e.target.value;
  if (val) {
    await db.setActiveGroup(val);
    showToast('🎪 Grupo de venta seleccionado');
  }
});

// Delegación Cuchareables
document.getElementById('cuchareablesList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-add-cuch]');
  if (!btn || btn.disabled) return;
  addCuchareableToCart(btn.dataset.addCuch);
});

// ---- Modal Checkout ----
const checkoutModal = document.getElementById('checkoutModal');

document.getElementById('btnOpenCheckout').addEventListener('click', () => {
  if (sellMode === 'feria' && !getSelectedActiveGroup()) {
    showToast('Primero crea una Feria/Grupo o cambia a Pedido Normal');
    openGroupModal(null);
    return;
  }
  if (sellMode === 'pedido') {
    checkoutOrderStatus = 'pending';
    selectedPayMethod = 'pendiente';
    document.getElementById('checkoutDeductStock').checked = false;
  } else {
    checkoutOrderStatus = 'delivered';
    selectedPayMethod = 'efectivo';
  }
  renderCheckoutModal();
  checkoutModal.classList.remove('hidden');
});

document.getElementById('btnCloseCheckout').addEventListener('click', () => {
  checkoutModal.classList.add('hidden');
});
checkoutModal.addEventListener('click', (e) => {
  if (e.target === checkoutModal) checkoutModal.classList.add('hidden');
});

document.querySelectorAll('[data-order-status]').forEach((btn) => {
  btn.addEventListener('click', () => {
    checkoutOrderStatus = btn.dataset.orderStatus;
    if (checkoutOrderStatus === 'delivered' && selectedPayMethod === 'pendiente') {
      selectedPayMethod = 'efectivo';
    } else if (checkoutOrderStatus === 'pending') {
      selectedPayMethod = 'pendiente';
    }
    renderCheckoutModal();
  });
});

document.querySelectorAll('[data-pay]').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedPayMethod = btn.dataset.pay;
    renderCheckoutModal();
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
      renderCuchareablesGrid();
      renderFloatingCart();
    }
  } else if (inc) {
    const idx = Number(inc.dataset.cartInc);
    const item = cart[idx];
    if (!item) return;
    if (sellMode === 'feria') {
      const prod = snapshot.inventory.find((p) => p.id === item.productId);
      if (prod && getCartQtyForProduct(item.productId) >= Number(prod.stock || 0)) {
        showToast('Llegaste al stock máximo disponible.');
        return;
      }
    }
    item.qty += 1;
    renderCheckoutModal();
    renderCuchareablesGrid();
    renderFloatingCart();
  }
});

document.getElementById('btnClearCart').addEventListener('click', () => {
  cart = [];
  checkoutModal.classList.add('hidden');
  renderCuchareablesGrid();
  renderFloatingCart();
});

document.getElementById('btnConfirmSale').addEventListener('click', async () => {
  if (cart.length === 0) return;

  const isFeria = sellMode === 'feria';
  const activeGroup = isFeria ? getSelectedActiveGroup() : null;
  if (isFeria && !activeGroup) {
    showToast('Selecciona o crea una feria primero.');
    return;
  }

  const customerName = isFeria ? '' : document.getElementById('checkoutCustomer').value;
  const deliveryInfo = isFeria ? '' : document.getElementById('checkoutDelivery').value;
  const deductStock = isFeria ? true : document.getElementById('checkoutDeductStock').checked;
  const note = document.getElementById('checkoutNote').value;
  const itemsCopy = [...cart];

  const orderStatus = isFeria ? 'delivered' : checkoutOrderStatus;
  const paymentStatus = selectedPayMethod === 'pendiente' ? 'unpaid' : 'paid';
  const paymentMethod = paymentStatus === 'unpaid' ? 'pendiente' : selectedPayMethod;

  cart = [];
  document.getElementById('checkoutCustomer').value = '';
  document.getElementById('checkoutDelivery').value = '';
  document.getElementById('checkoutNote').value = '';
  checkoutModal.classList.add('hidden');
  renderFloatingCart();

  await db.recordSale({
    saleType: isFeria ? 'feria' : 'pedido',
    groupId: activeGroup ? activeGroup.id : null,
    groupName: activeGroup ? activeGroup.name : null,
    items: itemsCopy,
    orderStatus,
    paymentStatus,
    paymentMethod,
    customerName,
    deliveryInfo,
    note,
    deductStock
  });

  if (orderStatus === 'pending') {
    showToast('📌 Pedido pendiente guardado');
  } else if (isFeria) {
    showToast(`✅ Venta registrada en ${activeGroup.name}`);
  } else {
    showToast('✅ Venta normal registrada');
  }
});

// ---- Stock Manager ----
const stockEl = document.getElementById('stockManagerList');
stockEl.addEventListener('click', async (e) => {
  const dec = e.target.closest('[data-stock-dec]');
  if (dec) {
    await db.adjustStock(dec.dataset.stockDec, -1);
    return;
  }
  const inc = e.target.closest('[data-stock-inc]');
  if (inc) {
    await db.adjustStock(inc.dataset.stockInc, +1);
    return;
  }
  const delProd = e.target.closest('[data-delete-product]');
  if (delProd) {
    const prodId = delProd.dataset.deleteProduct;
    const prod = snapshot.inventory.find((p) => p.id === prodId);
    if (!prod) return;
    if (!confirm(`¿Eliminar "${prod.flavor} (${prod.size})"? Tu historial de ventas anteriores no se borrará.`)) {
      return;
    }
    cart = cart.filter((c) => c.productId !== prodId);
    await db.deleteProduct(prodId);
    renderFloatingCart();
    showToast(`🗑️ Eliminado ${prod.flavor} ${prod.size}`);
    return;
  }
  const delFlavor = e.target.closest('[data-delete-flavor]');
  if (delFlavor) {
    const flavorName = delFlavor.dataset.deleteFlavor;
    if (!confirm(`¿Eliminar por completo el sabor "${flavorName}" en todos sus tamaños? Tu historial de ventas anteriores no se borrará.`)) {
      return;
    }
    const key = flavorName.trim().toLowerCase();
    cart = cart.filter((c) => String(c.flavor || '').trim().toLowerCase() !== key);
    await db.deleteFlavor(flavorName);
    renderFloatingCart();
    showToast(`🗑️ Sabor "${flavorName}" eliminado`);
  }
});
stockEl.addEventListener('change', async (e) => {
  const inp = e.target.closest('[data-stock-input]');
  if (!inp) return;
  await db.setStock(inp.dataset.stockInput, inp.value);
  showToast('📦 Stock actualizado');
});

document.getElementById('btnResetInitialStock').addEventListener('click', async () => {
  if (!confirm('¿Restablecer los 5 sabores base al lote inicial (36 cuchareables)?')) return;
  await db.resetInitialStock();
  showToast('📦 Lote base (36) cargado');
});

document.getElementById('btnZeroStock').addEventListener('click', async () => {
  if (!confirm('¿Poner el stock de todos los sabores en 0 para empezar a contar un lote nuevo?')) return;
  await db.zeroAllStock();
  showToast('🧹 Stock puesto en 0');
});

// Modal Nuevo Sabor (con tamaños opcionales 6 oz / 12 oz)
const flavorModal = document.getElementById('flavorModal');
const include6Chk = document.getElementById('newFlavorInclude6');
const include12Chk = document.getElementById('newFlavorInclude12');

function syncSizeToggleUI() {
  const on6 = include6Chk.checked;
  const on12 = include12Chk.checked;
  document.getElementById('sizeBox6').classList.toggle('disabled-box', !on6);
  document.getElementById('sizeFields6').classList.toggle('hidden', !on6);
  document.getElementById('newFlavorPrice6').disabled = !on6;
  document.getElementById('newFlavorStock6').disabled = !on6;

  document.getElementById('sizeBox12').classList.toggle('disabled-box', !on12);
  document.getElementById('sizeFields12').classList.toggle('hidden', !on12);
  document.getElementById('newFlavorPrice12').disabled = !on12;
  document.getElementById('newFlavorStock12').disabled = !on12;
}

include6Chk.addEventListener('change', syncSizeToggleUI);
include12Chk.addEventListener('change', syncSizeToggleUI);

document.getElementById('btnOpenNewFlavorModal').addEventListener('click', () => {
  document.getElementById('flavorForm').reset();
  include6Chk.checked = true;
  include12Chk.checked = true;
  syncSizeToggleUI();
  flavorModal.classList.remove('hidden');
  setTimeout(() => document.getElementById('newFlavorName').focus(), 80);
});
document.getElementById('btnCloseFlavorModal').addEventListener('click', () => {
  flavorModal.classList.add('hidden');
});
flavorModal.addEventListener('click', (e) => {
  if (e.target === flavorModal) flavorModal.classList.add('hidden');
});

document.getElementById('flavorForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const flavor = document.getElementById('newFlavorName').value.trim();
  const include6 = include6Chk.checked;
  const include12 = include12Chk.checked;
  const price6 = Number(document.getElementById('newFlavorPrice6').value || 0);
  const stock6 = Number(document.getElementById('newFlavorStock6').value || 0);
  const price12 = Number(document.getElementById('newFlavorPrice12').value || 0);
  const stock12 = Number(document.getElementById('newFlavorStock12').value || 0);
  if (!flavor) return;

  if (!include6 && !include12) {
    showToast('Activa al menos un tamaño (6 oz o 12 oz)');
    return;
  }

  try {
    await db.addFlavor({ flavor, include6, include12, price6, price12, stock6, stock12 });
    flavorModal.classList.add('hidden');
    const createdSizes = [include6 ? '6 oz' : null, include12 ? '12 oz' : null].filter(Boolean).join(' y ');
    showToast(`🍮 "${flavor}" agregado (${createdSizes})`);
  } catch (err) {
    alert(err.message || err);
  }
});

// ---- Modal Crear / Editar Feria ----
const groupModal = document.getElementById('groupModal');

function openGroupModal(groupToEdit = null) {
  document.getElementById('groupEditId').value = groupToEdit ? groupToEdit.id : '';
  document.getElementById('groupModalTitle').textContent = groupToEdit
    ? '✏️ Editar Feria / Grupo'
    : '🎪 Nueva Feria / Grupo';
  document.getElementById('groupNameInput').value = groupToEdit ? groupToEdit.name : '';
  document.getElementById('groupDateInput').value = groupToEdit
    ? groupToEdit.dateLabel || getTodayDateISO()
    : getTodayDateISO();
  document.getElementById('groupNotesInput').value = groupToEdit ? groupToEdit.notes || '' : '';
  groupModal.classList.remove('hidden');
  setTimeout(() => document.getElementById('groupNameInput').focus(), 80);
}

document.getElementById('btnQuickNewGroup').addEventListener('click', () => openGroupModal(null));
document.getElementById('btnOpenNewGroupModal').addEventListener('click', () => openGroupModal(null));
document.getElementById('btnCloseGroupModal').addEventListener('click', () => {
  groupModal.classList.add('hidden');
});
groupModal.addEventListener('click', (e) => {
  if (e.target === groupModal) groupModal.classList.add('hidden');
});

document.getElementById('groupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const editId = document.getElementById('groupEditId').value;
  const name = document.getElementById('groupNameInput').value.trim();
  const dateLabel = document.getElementById('groupDateInput').value.trim();
  const notes = document.getElementById('groupNotesInput').value.trim();
  if (!name) return;

  groupModal.classList.add('hidden');
  if (editId) {
    await db.updateGroup(editId, { name, dateLabel, notes });
    showToast('✏️ Grupo actualizado');
  } else {
    await db.createGroup({ name, dateLabel, notes });
    sellMode = 'feria';
    showToast(`🎪 "${name}" creado y activo`);
  }
});

// ---- Modal Cobrar / Entregar Pedido Pendiente ----
const collectPayModal = document.getElementById('collectPayModal');

function openCollectPayModal(sale, mode) {
  collectTargetSaleId = sale.id;
  collectMode = mode;
  document.getElementById('collectPayTitle').textContent =
    mode === 'deliver' ? 'Entregar y cobrar pedido' : 'Registrar pago anticipado';
  document.getElementById('collectPayDesc').textContent =
    `${sale.customerName ? sale.customerName + ' · ' : ''}Total: ${fmtCOP(sale.total)}. Elige cómo pagó:`;
  collectPayModal.classList.remove('hidden');
}

document.getElementById('btnCloseCollectPay').addEventListener('click', () => {
  collectPayModal.classList.add('hidden');
});
collectPayModal.addEventListener('click', (e) => {
  if (e.target === collectPayModal) collectPayModal.classList.add('hidden');
});

async function finalizeCollectPay(method) {
  const sale = snapshot.sales.find((s) => s.id === collectTargetSaleId);
  collectPayModal.classList.add('hidden');
  if (!sale) return;
  if (collectMode === 'deliver') {
    await db.deliverOrder(sale, method);
    showToast(`✅ Pedido entregado (${method === 'efectivo' ? 'Efectivo' : 'Transferencia'})`);
  } else {
    await db.markOrderPaid(sale, method);
    showToast(`💳 Pago registrado (${method === 'efectivo' ? 'Efectivo' : 'Transferencia'})`);
  }
}

document.getElementById('btnCollectCash').addEventListener('click', () => finalizeCollectPay('efectivo'));
document.getElementById('btnCollectTransfer').addEventListener('click', () => finalizeCollectPay('transferencia'));

// ---- Acciones en tarjetas de Pedidos e Historial ----
async function handleSaleCardAction(e) {
  const deliverBtn = e.target.closest('[data-deliver-sale]');
  if (deliverBtn) {
    const sale = snapshot.sales.find((s) => s.id === deliverBtn.dataset.deliverSale);
    if (!sale) return;
    if (sale.paymentStatus === 'paid') {
      await db.deliverOrder(sale, sale.paymentMethod);
      showToast('✅ Pedido marcado como entregado');
    } else {
      openCollectPayModal(sale, 'deliver');
    }
    return;
  }

  const payBtn = e.target.closest('[data-pay-sale]');
  if (payBtn) {
    const sale = snapshot.sales.find((s) => s.id === payBtn.dataset.paySale);
    if (!sale) return;
    openCollectPayModal(sale, 'pay-only');
    return;
  }

  const voidBtn = e.target.closest('[data-void-sale]');
  if (voidBtn) {
    const sale = snapshot.sales.find((s) => s.id === voidBtn.dataset.voidSale);
    if (!sale) return;
    const stockNote = sale.stockDeducted ? ' y devolver los cuchareables al stock' : '';
    const label = sale.orderStatus === 'pending' ? 'cancelar este pedido pendiente' : 'anular esta venta';
    if (!confirm(`¿Seguro que deseas ${label} de ${fmtCOP(sale.total)}${stockNote}?`)) return;
    await db.voidSale(sale);
    showToast(sale.stockDeducted ? '↩️ Anulada y stock restaurado' : '↩️ Registro anulado');
  }
}

document.getElementById('ordersList').addEventListener('click', handleSaleCardAction);
document.getElementById('salesHistoryList').addEventListener('click', handleSaleCardAction);

// ---- Filtros Pedidos & Copiar lista de preparación ----
document.getElementById('ordersPendingBtn').addEventListener('click', () => {
  ordersFilter = 'pending';
  renderOrdersTab();
});
document.getElementById('ordersDeliveredBtn').addEventListener('click', () => {
  ordersFilter = 'delivered';
  renderOrdersTab();
});

document.getElementById('btnCopyPrepList').addEventListener('click', async () => {
  const pendingSales = snapshot.sales.filter(
    (s) => s.saleType === 'pedido' && s.orderStatus === 'pending'
  );
  if (pendingSales.length === 0) {
    showToast('No hay pedidos pendientes para copiar');
    return;
  }
  const totalUnits = pendingSales.reduce((acc, s) => acc + countUnitsInSale(s), 0);
  const flavorSummary = summarizePendingByFlavor(pendingSales).map(
    ([label, qty]) => `• ${qty}× ${label}`
  );

  const orderLines = pendingSales.map((s, idx) => {
    const who = s.customerName || `Pedido #${idx + 1}`;
    const pay = s.paymentStatus === 'paid' ? `Pagado (${s.paymentMethod})` : `Por pagar ${fmtCOP(s.total)}`;
    const itemsTxt = (s.items || [])
      .map((it) => `   • ${it.qty}× ${it.flavor || it.name} ${it.size}`)
      .join('\n');
    const deliv = s.deliveryInfo ? `\n   📍 ${s.deliveryInfo}` : '';
    const note = s.note ? `\n   📝 ${s.note}` : '';
    return `${idx + 1}. *${who}* — ${pay}\n${itemsTxt}${deliv}${note}`;
  });

  const text = [
    `🍮 *PEDIDOS PENDIENTES DOLCE MOOD*`,
    `Total: *${pendingSales.length} pedidos (${totalUnits} cuchareables)*`,
    ``,
    `🥣 *Resumen para preparar:*`,
    ...flavorSummary,
    ``,
    `📋 *Detalle por cliente:*`,
    ...orderLines
  ].join('\n');

  try {
    await navigator.clipboard.writeText(text);
    showToast('📋 Lista de preparación copiada');
  } catch (_) {
    prompt('Copia la lista de preparación:', text);
  }
});

// ---- Filtros Historial & Resumen WhatsApp ----
document.querySelectorAll('[data-hist-scope]').forEach((btn) => {
  btn.addEventListener('click', () => {
    histScope = btn.dataset.histScope;
    renderHistoryTab();
  });
});

document.getElementById('histGroupSelect').addEventListener('change', (e) => {
  histSelectedGroupId = e.target.value;
  renderHistoryTab();
});

document.getElementById('histFeriasBreakdown').addEventListener('click', (e) => {
  const row = e.target.closest('[data-jump-group]');
  if (!row) return;
  histSelectedGroupId = row.dataset.jumpGroup;
  renderHistoryTab();
});

document.getElementById('btnCopyWhatsapp').addEventListener('click', async () => {
  const list = getHistoryFilteredSales();
  const m = computeRevenueMetrics(list);
  const title =
    histScope === 'general'
      ? 'GENERAL (Ferias + Normales)'
      : histScope === 'normal'
      ? 'VENTAS NORMALES (Sin Grupo)'
      : histSelectedGroupId === 'ALL'
      ? 'TODAS LAS FERIAS'
      : `FERIA: ${getGroupNameById(histSelectedGroupId)}`;

  const extraLines = [];
  if (histScope === 'general' && snapshot.groups.length > 0) {
    extraLines.push('', '🎪 *Desglose por Feria:*');
    snapshot.groups.forEach((g) => {
      const gs = snapshot.sales.filter(
        (s) => s.saleType === 'feria' && s.groupId === g.id && s.orderStatus !== 'voided'
      );
      const gm = computeRevenueMetrics(gs);
      extraLines.push(`• ${g.name}: ${fmtCOP(gm.collected)} (${gm.totalUnits} uds)`);
    });
    const normSales = snapshot.sales.filter(
      (s) => s.saleType === 'pedido' && s.orderStatus !== 'voided'
    );
    const nm = computeRevenueMetrics(normSales);
    extraLines.push(`• Sin grupo (Pedidos): ${fmtCOP(nm.collected)} (${nm.totalUnits} uds)`);
  }

  const sb = getStockBreakdownBySize();
  const stockLines = snapshot.inventory.map(
    (p) => `• ${p.flavor} ${p.size}: ${p.stock} disp.`
  );

  const summary = [
    `🍮 *RESUMEN DOLCE MOOD — ${title}*`,
    `💵 Efectivo: *${fmtCOP(m.cash)}*`,
    `📲 Transferencia: *${fmtCOP(m.transfer)}*`,
    `💰 *TOTAL RECAUDADO: ${fmtCOP(m.collected)}*`,
    ...(m.unpaidTotal > 0 ? [`🔴 Pendiente por cobrar: ${fmtCOP(m.unpaidTotal)}`] : []),
    `📦 Cuchareables vendidos: *${m.totalUnits}* (${m.activeCount} ventas)`,
    ...extraLines,
    ``,
    `📦 *Stock restante (${sb.totalAll} uds · 6 oz: ${sb.total6} | 12 oz: ${sb.total12}):*`,
    ...stockLines
  ].join('\n');

  try {
    await navigator.clipboard.writeText(summary);
    showToast('📋 Resumen copiado para WhatsApp');
  } catch (_) {
    prompt('Copia este resumen:', summary);
  }
});

// ---- Acciones Tab Gestión de Ferias ----
document.getElementById('groupsManagerList').addEventListener('click', async (e) => {
  const useBtn = e.target.closest('[data-use-group]');
  if (useBtn) {
    await db.setActiveGroup(useBtn.dataset.useGroup);
    sellMode = 'feria';
    switchTab('sell');
    showToast('🎪 Grupo activado para vender');
    return;
  }

  const viewBtn = e.target.closest('[data-view-group]');
  if (viewBtn) {
    histScope = 'feria';
    histSelectedGroupId = viewBtn.dataset.viewGroup;
    switchTab('history');
    renderHistoryTab();
    return;
  }

  const editBtn = e.target.closest('[data-edit-group]');
  if (editBtn) {
    const g = snapshot.groups.find((x) => x.id === editBtn.dataset.editGroup);
    if (g) openGroupModal(g);
    return;
  }

  const toggleBtn = e.target.closest('[data-toggle-group]');
  if (toggleBtn) {
    const g = snapshot.groups.find((x) => x.id === toggleBtn.dataset.toggleGroup);
    if (!g) return;
    const nextStatus = g.status === 'closed' ? 'active' : 'closed';
    await db.updateGroup(g.id, { status: nextStatus });
    showToast(nextStatus === 'closed' ? '🔒 Feria cerrada (sigue en historial)' : '🔓 Feria reabierta');
    return;
  }

  const delBtn = e.target.closest('[data-delete-group]');
  if (delBtn) {
    const g = snapshot.groups.find((x) => x.id === delBtn.dataset.deleteGroup);
    if (!g) return;
    if (!confirm(`¿Eliminar el grupo "${g.name}"?`)) return;
    await db.deleteGroup(g.id);
    showToast('🗑️ Grupo eliminado');
  }
});

// ---- Respaldo JSON ----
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
        text: 'Copia de seguridad de cuchareables, ferias y pedidos de Dolce Mood',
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
    const countGroups = Array.isArray(parsed.groups) ? parsed.groups.length : 0;
    if (!confirm(`Se encontró un respaldo con ${countGroups} ferias y ${countSales} ventas. ¿Deseas restaurarlo?`)) {
      return;
    }
    await db.importBackupPayload(parsed);
    showToast('✅ Respaldo restaurado correctamente');
  } catch (err) {
    alert('No se pudo cargar el archivo JSON: ' + (err.message || err));
  }
});

// ---- Login / Logout ----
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

window.addEventListener('online', () => {
  renderSyncStatus();
  showToast('🌐 Conexión recuperada · Sincronizando');
});
window.addEventListener('offline', () => {
  renderSyncStatus();
  showToast('📴 Modo offline · Tus cambios se guardan local');
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('SW registration skipped:', err);
    });
  });
}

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
