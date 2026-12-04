import {
  firebaseConfig,
  isFirebaseConfigured,
  getSellerDisplayName
} from './firebase-config.js';

export const ARROZ_PRICE = 12000;
export const ARROZ_TOPPINGS = [
  'Queso',
  'Coco',
  'Uvas pasas',
  'Chocorramo',
  'Leche Klim',
  'Gansito',
  'Bocadillo'
];
export const ARROZ_SALSAS = ['Arequipe', 'Leche condensada'];

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getTodayDateISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Normaliza ventas nuevas y cualquier venta previa guardada en versiones anteriores
export function normalizeSale(raw) {
  if (!raw) return null;
  const orderStatus =
    raw.orderStatus || (raw.status === 'voided' ? 'voided' : 'delivered');
  const paymentMethod = raw.paymentMethod || 'efectivo';
  const paymentStatus =
    raw.paymentStatus || (paymentMethod === 'pendiente' ? 'unpaid' : 'paid');
  const saleType = raw.saleType || (raw.groupId ? 'feria' : 'pedido');

  const items = (raw.items || []).map((it) => {
    const toppings = Array.isArray(it.toppings)
      ? it.toppings
      : it.topping
      ? [it.topping]
      : [];
    const salsas = Array.isArray(it.salsas)
      ? it.salsas
      : it.salsa
      ? [it.salsa]
      : [];
    return {
      type: it.type || 'arroz',
      name: it.name || 'Arroz con Leche',
      size: it.size || '12 oz',
      price: Number(it.price || ARROZ_PRICE),
      qty: Number(it.qty || 1),
      toppings,
      salsas
    };
  });

  return {
    id: raw.id,
    saleType, // 'feria' | 'pedido'
    groupId: raw.groupId || null,
    groupName: raw.groupName || null,
    items,
    total: Number(raw.total || 0),
    customerName: raw.customerName || '',
    deliveryInfo: raw.deliveryInfo || '',
    note: raw.note || '',
    orderStatus, // 'pending' | 'delivered' | 'voided'
    paymentStatus, // 'paid' | 'unpaid'
    paymentMethod, // 'efectivo' | 'transferencia' | 'pendiente'
    sellerEmail: raw.sellerEmail || 'local',
    sellerName: raw.sellerName || 'Local',
    createdAtMs: Number(raw.createdAtMs || Date.parse(raw.createdAtISO || '') || Date.now()),
    createdAtISO: raw.createdAtISO || new Date().toISOString(),
    deliveredAtMs: raw.deliveredAtMs || null,
    deliveredBy: raw.deliveredBy || null,
    paidAtMs: raw.paidAtMs || null,
    voidedAtMs: raw.voidedAtMs || null,
    voidedBy: raw.voidedBy || null
  };
}

// =========================================================================
// MOTOR LOCAL: IndexedDB nativo (respaldo si no hay Firebase configurado)
// =========================================================================
const IDB_NAME = 'DolceMoodLocalDB_v3';
const IDB_VERSION = 1;

function openLocalIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('sales')) {
        db.createObjectStore('sales', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function idbPutMany(db, storeName, items) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    items.forEach((item) => store.put(item));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbClearAndPut(db, storeName, items) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    items.forEach((item) => store.put(item));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// =========================================================================
// CONTROLADOR UNIFICADO DE BASE DE DATOS (Firebase Firestore o Local IDB)
// =========================================================================
export class DolceMoodDB {
  constructor() {
    this.mode = isFirebaseConfigured() ? 'firebase' : 'local';
    this.fb = null;
    this.app = null;
    this.auth = null;
    this.firestore = null;
    this.localDb = null;
    this.user = null;
    this.unsubs = [];

    this.state = {
      sales: [],
      groups: [],
      config: { id: 'config', docType: 'config', activeGroupId: null, businessName: 'Dolce Mood' },
      syncStatus: this.mode === 'firebase' ? 'connecting' : 'local',
      hasPendingWrites: false,
      lastUpdated: null
    };

    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.getSnapshot());
    return () => this.listeners.delete(fn);
  }

  getSnapshot() {
    return {
      mode: this.mode,
      user: this.user,
      sales: [...this.state.sales]
        .map(normalizeSale)
        .filter(Boolean)
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)),
      groups: [...this.state.groups].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)),
      config: { ...this.state.config },
      syncStatus: this.state.syncStatus,
      hasPendingWrites: this.state.hasPendingWrites,
      lastUpdated: this.state.lastUpdated
    };
  }

  emit() {
    this.state.lastUpdated = new Date().toISOString();
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  async initAuth(onAuthChange) {
    if (this.mode === 'local') {
      this.localDb = await openLocalIDB();
      await this.reloadLocalState();
      this.user = { email: 'modo.local@dolcemood', displayName: 'Local (IndexedDB)' };
      onAuthChange(this.user);
      return;
    }

    const [appMod, authMod, fsMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js')
    ]);

    this.fb = { ...appMod, ...authMod, ...fsMod };
    this.app = this.fb.initializeApp(firebaseConfig);
    this.auth = this.fb.getAuth(this.app);

    try {
      await this.fb.setPersistence(this.auth, this.fb.browserLocalPersistence);
    } catch (_) {}

    try {
      this.firestore = this.fb.initializeFirestore(this.app, {
        localCache: this.fb.persistentLocalCache({
          tabManager: this.fb.persistentSingleTabManager({ forceOwnership: true })
        })
      });
    } catch (_) {
      this.firestore = this.fb.getFirestore(this.app);
    }

    this.fb.onAuthStateChanged(this.auth, async (fbUser) => {
      this.stopFirestoreListeners();
      if (fbUser) {
        this.user = {
          uid: fbUser.uid,
          email: fbUser.email,
          displayName: getSellerDisplayName(fbUser.email)
        };
        await this.startFirestoreSync();
        onAuthChange(this.user);
      } else {
        this.user = null;
        this.state.syncStatus = 'signed-out';
        onAuthChange(null);
      }
    });
  }

  async login(email, password) {
    if (this.mode !== 'firebase') return;
    await this.fb.signInWithEmailAndPassword(this.auth, email.trim(), password);
  }

  async logout() {
    if (this.mode !== 'firebase') return;
    this.stopFirestoreListeners();
    await this.fb.signOut(this.auth);
  }

  stopFirestoreListeners() {
    this.unsubs.forEach((u) => {
      try { u(); } catch (_) {}
    });
    this.unsubs = [];
  }

  async startFirestoreSync() {
    const { collection, onSnapshot } = this.fb;

    let pendingSales = false;
    let pendingMeta = false;

    const updateSyncBadge = (fromCache) => {
      this.state.hasPendingWrites = pendingSales || pendingMeta;
      if (!navigator.onLine) {
        this.state.syncStatus = 'offline';
      } else if (this.state.hasPendingWrites) {
        this.state.syncStatus = 'pending';
      } else if (fromCache) {
        this.state.syncStatus = 'cached';
      } else {
        this.state.syncStatus = 'synced';
      }
    };

    const unsubSales = onSnapshot(
      collection(this.firestore, 'sales'),
      { includeMetadataChanges: true },
      (snapshot) => {
        pendingSales = snapshot.metadata.hasPendingWrites;
        const list = [];
        snapshot.forEach((d) => list.push({ id: d.id, ...d.data() }));
        this.state.sales = list;
        updateSyncBadge(snapshot.metadata.fromCache);
        this.emit();
      },
      (err) => {
        console.error('Firestore sales error:', err);
        this.state.syncStatus = 'error';
        this.emit();
      }
    );

    // Colección `meta`: guarda tanto `config` como los grupos de venta (`grp_...`)
    // Así funciona de inmediato con las reglas de Firestore ya publicadas.
    const unsubMeta = onSnapshot(
      collection(this.firestore, 'meta'),
      { includeMetadataChanges: true },
      (snapshot) => {
        pendingMeta = snapshot.metadata.hasPendingWrites;
        const groups = [];
        let cfg = { id: 'config', docType: 'config', activeGroupId: null, businessName: 'Dolce Mood' };
        snapshot.forEach((d) => {
          const data = { id: d.id, ...d.data() };
          if (d.id === 'config') {
            cfg = { ...cfg, ...data };
          } else if (data.docType === 'group' || d.id.startsWith('grp_')) {
            groups.push({
              id: d.id,
              docType: 'group',
              name: data.name || 'Feria sin nombre',
              dateLabel: data.dateLabel || '',
              notes: data.notes || '',
              status: data.status || 'active',
              createdAtMs: Number(data.createdAtMs || 0),
              createdBy: data.createdBy || 'Local'
            });
          }
        });
        this.state.config = cfg;
        this.state.groups = groups;
        updateSyncBadge(snapshot.metadata.fromCache);
        this.emit();
      },
      (err) => {
        console.error('Firestore meta error:', err);
        this.state.syncStatus = 'error';
        this.emit();
      }
    );

    this.unsubs.push(unsubSales, unsubMeta);
  }

  // ---- Operaciones Local IndexedDB ----
  async reloadLocalState() {
    const [sales, metaDocs] = await Promise.all([
      idbGetAll(this.localDb, 'sales'),
      idbGetAll(this.localDb, 'meta')
    ]);
    this.state.sales = sales;
    const groups = [];
    let cfg = { id: 'config', docType: 'config', activeGroupId: null, businessName: 'Dolce Mood' };
    metaDocs.forEach((doc) => {
      if (doc.id === 'config') cfg = { ...cfg, ...doc };
      else if (doc.docType === 'group' || String(doc.id).startsWith('grp_')) groups.push(doc);
    });
    this.state.config = cfg;
    this.state.groups = groups;
    this.state.syncStatus = 'local';
    this.emit();
  }

  // ---- GESTIÓN DE GRUPOS DE VENTA (FERIAS) ----
  async createGroup({ name, dateLabel, notes }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Escribe un nombre para el grupo o feria.');

    const now = Date.now();
    const id = makeId('grp');
    const groupDoc = {
      id,
      docType: 'group',
      name: cleanName,
      dateLabel: (dateLabel || getTodayDateISO()).trim(),
      notes: (notes || '').trim(),
      status: 'active',
      createdAtMs: now,
      createdBy: this.user?.displayName || 'Local'
    };

    const nextConfig = {
      ...this.state.config,
      id: 'config',
      docType: 'config',
      activeGroupId: id,
      updatedAt: now
    };

    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      const batch = writeBatch(this.firestore);
      batch.set(doc(this.firestore, 'meta', id), groupDoc);
      batch.set(doc(this.firestore, 'meta', 'config'), nextConfig, { merge: true });
      batch.commit().catch((err) => console.error('Create group error:', err));
      return groupDoc;
    }

    await idbPutMany(this.localDb, 'meta', [groupDoc, nextConfig]);
    await this.reloadLocalState();
    return groupDoc;
  }

  async updateGroup(groupId, patch) {
    const existing = this.state.groups.find((g) => g.id === groupId);
    if (!existing) return;
    const updated = {
      ...existing,
      ...patch,
      updatedAt: Date.now()
    };

    if (this.mode === 'firebase') {
      const { doc, setDoc } = this.fb;
      setDoc(doc(this.firestore, 'meta', groupId), updated, { merge: true }).catch((err) =>
        console.error('Update group error:', err)
      );
      return;
    }

    await idbPutMany(this.localDb, 'meta', [updated]);
    await this.reloadLocalState();
  }

  async deleteGroup(groupId) {
    if (this.mode === 'firebase') {
      const { doc, deleteDoc } = this.fb;
      deleteDoc(doc(this.firestore, 'meta', groupId)).catch((err) =>
        console.error('Delete group error:', err)
      );
      if (this.state.config.activeGroupId === groupId) {
        await this.setActiveGroup(null);
      }
      return;
    }

    await idbDelete(this.localDb, 'meta', groupId);
    if (this.state.config.activeGroupId === groupId) {
      await this.setActiveGroup(null);
    }
    await this.reloadLocalState();
  }

  async setActiveGroup(groupId) {
    const nextConfig = {
      ...this.state.config,
      id: 'config',
      docType: 'config',
      activeGroupId: groupId || null,
      updatedAt: Date.now()
    };

    if (this.mode === 'firebase') {
      const { doc, setDoc } = this.fb;
      setDoc(doc(this.firestore, 'meta', 'config'), nextConfig, { merge: true }).catch((err) =>
        console.error('Set active group error:', err)
      );
      return;
    }

    await idbPutMany(this.localDb, 'meta', [nextConfig]);
    await this.reloadLocalState();
  }

  // ---- GESTIÓN DE VENTAS Y PEDIDOS PENDIENTES ----
  async recordSale({
    saleType, // 'feria' | 'pedido'
    groupId = null,
    groupName = null,
    items,
    orderStatus = 'delivered', // 'pending' | 'delivered'
    paymentStatus = 'paid', // 'paid' | 'unpaid'
    paymentMethod = 'efectivo', // 'efectivo' | 'transferencia' | 'pendiente'
    customerName = '',
    deliveryInfo = '',
    note = ''
  }) {
    const now = Date.now();
    const saleId = makeId('sale');
    const total = items.reduce((sum, it) => sum + Number(it.price) * Number(it.qty), 0);

    const saleDoc = {
      id: saleId,
      saleType,
      groupId: saleType === 'feria' ? groupId : null,
      groupName: saleType === 'feria' ? groupName : null,
      items: items.map((it) => ({
        type: 'arroz',
        name: it.name || 'Arroz con Leche',
        size: it.size || '12 oz',
        price: Number(it.price),
        qty: Number(it.qty),
        toppings: Array.isArray(it.toppings) ? it.toppings : [],
        salsas: Array.isArray(it.salsas) ? it.salsas : []
      })),
      total,
      customerName: String(customerName || '').trim(),
      deliveryInfo: String(deliveryInfo || '').trim(),
      note: String(note || '').trim(),
      orderStatus,
      status: orderStatus === 'voided' ? 'voided' : 'active',
      paymentStatus,
      paymentMethod: paymentStatus === 'unpaid' ? 'pendiente' : paymentMethod,
      sellerEmail: this.user?.email || 'local',
      sellerName: this.user?.displayName || 'Local',
      createdAtMs: now,
      createdAtISO: new Date(now).toISOString(),
      deliveredAtMs: orderStatus === 'delivered' ? now : null,
      deliveredBy: orderStatus === 'delivered' ? this.user?.displayName || 'Local' : null,
      paidAtMs: paymentStatus === 'paid' ? now : null
    };

    if (this.mode === 'firebase') {
      const { doc, setDoc } = this.fb;
      setDoc(doc(this.firestore, 'sales', saleId), saleDoc).catch((err) =>
        console.error('Record sale error:', err)
      );
      return saleDoc;
    }

    await idbPutMany(this.localDb, 'sales', [saleDoc]);
    await this.reloadLocalState();
    return saleDoc;
  }

  async deliverOrder(sale, paymentMethodIfUnpaid = null) {
    if (!sale || sale.orderStatus === 'voided') return;
    const now = Date.now();
    const patch = {
      orderStatus: 'delivered',
      deliveredAtMs: now,
      deliveredBy: this.user?.displayName || 'Local'
    };

    if (sale.paymentStatus !== 'paid') {
      patch.paymentStatus = 'paid';
      patch.paymentMethod = paymentMethodIfUnpaid || 'efectivo';
      patch.paidAtMs = now;
    }

    if (this.mode === 'firebase') {
      const { doc, updateDoc } = this.fb;
      updateDoc(doc(this.firestore, 'sales', sale.id), patch).catch((err) =>
        console.error('Deliver order error:', err)
      );
      return;
    }

    await idbPutMany(this.localDb, 'sales', [{ ...sale, ...patch }]);
    await this.reloadLocalState();
  }

  async markOrderPaid(sale, paymentMethod) {
    if (!sale || sale.orderStatus === 'voided') return;
    const now = Date.now();
    const patch = {
      paymentStatus: 'paid',
      paymentMethod: paymentMethod || 'transferencia',
      paidAtMs: now
    };

    if (this.mode === 'firebase') {
      const { doc, updateDoc } = this.fb;
      updateDoc(doc(this.firestore, 'sales', sale.id), patch).catch((err) =>
        console.error('Mark paid error:', err)
      );
      return;
    }

    await idbPutMany(this.localDb, 'sales', [{ ...sale, ...patch }]);
    await this.reloadLocalState();
  }

  async voidSale(sale) {
    if (!sale || sale.orderStatus === 'voided') return;
    const now = Date.now();
    const patch = {
      orderStatus: 'voided',
      status: 'voided',
      voidedAtMs: now,
      voidedBy: this.user?.displayName || 'Local'
    };

    if (this.mode === 'firebase') {
      const { doc, updateDoc } = this.fb;
      updateDoc(doc(this.firestore, 'sales', sale.id), patch).catch((err) =>
        console.error('Void sale error:', err)
      );
      return;
    }

    await idbPutMany(this.localDb, 'sales', [{ ...sale, ...patch }]);
    await this.reloadLocalState();
  }

  // ---- Respaldo / Restauración JSON ----
  exportBackupPayload() {
    const snap = this.getSnapshot();
    return {
      app: 'Dolce Mood PWA',
      schemaVersion: 3,
      exportedAt: new Date().toISOString(),
      mode: snap.mode,
      config: snap.config,
      groups: snap.groups,
      sales: snap.sales
    };
  }

  async importBackupPayload(payload) {
    if (!payload || !Array.isArray(payload.sales)) {
      throw new Error('El archivo JSON no tiene una estructura válida de Dolce Mood.');
    }

    const groups = Array.isArray(payload.groups) ? payload.groups : [];
    const safeCfg = payload.config
      ? { id: 'config', docType: 'config', ...payload.config }
      : { id: 'config', docType: 'config', activeGroupId: null, businessName: 'Dolce Mood' };

    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      const allOps = [
        { col: 'meta', id: 'config', data: safeCfg },
        ...groups.map((g) => ({ col: 'meta', id: g.id, data: { ...g, docType: 'group' } })),
        ...payload.sales.map((s) => ({ col: 'sales', id: s.id, data: s }))
      ];
      for (let i = 0; i < allOps.length; i += 400) {
        const chunk = allOps.slice(i, i + 400);
        const batch = writeBatch(this.firestore);
        chunk.forEach((op) => {
          batch.set(doc(this.firestore, op.col, op.id), op.data, { merge: true });
        });
        await batch.commit();
      }
      return;
    }

    await idbClearAndPut(this.localDb, 'meta', [safeCfg, ...groups]);
    await idbClearAndPut(this.localDb, 'sales', payload.sales);
    await this.reloadLocalState();
  }
}
