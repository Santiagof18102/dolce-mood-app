import {
  firebaseConfig,
  isFirebaseConfigured,
  getSellerDisplayName
} from './firebase-config.js';

export const FLAVOR_ACCENTS = [
  '#A3E635',
  '#6EE7B7',
  '#FACC15',
  '#FDE68A',
  '#D6A175',
  '#FB7185',
  '#C084FC',
  '#60A5FA',
  '#FDBA74'
];

export const INITIAL_INVENTORY = [
  { id: 'limon-6',     flavor: 'Limón',    size: '6 oz',  price: 7000,  stock: 6, initialStock: 6, accent: '#A3E635', order: 1 },
  { id: 'limon-12',    flavor: 'Limón',    size: '12 oz', price: 12000, stock: 3, initialStock: 3, accent: '#A3E635', order: 2 },
  { id: 'pistacho-6',  flavor: 'Pistacho', size: '6 oz',  price: 7000,  stock: 5, initialStock: 5, accent: '#6EE7B7', order: 3 },
  { id: 'pistacho-12', flavor: 'Pistacho', size: '12 oz', price: 12000, stock: 1, initialStock: 1, accent: '#6EE7B7', order: 4 },
  { id: 'maracuya-6',  flavor: 'Maracuyá', size: '6 oz',  price: 7000,  stock: 5, initialStock: 5, accent: '#FACC15', order: 5 },
  { id: 'maracuya-12', flavor: 'Maracuyá', size: '12 oz', price: 12000, stock: 2, initialStock: 2, accent: '#FACC15', order: 6 },
  { id: 'klim-6',      flavor: 'Klim',     size: '6 oz',  price: 7000,  stock: 5, initialStock: 5, accent: '#FDE68A', order: 7 },
  { id: 'klim-12',     flavor: 'Klim',     size: '12 oz', price: 12000, stock: 2, initialStock: 2, accent: '#FDE68A', order: 8 },
  { id: 'cafe-6',      flavor: 'Café',     size: '6 oz',  price: 7000,  stock: 5, initialStock: 5, accent: '#D6A175', order: 9 },
  { id: 'cafe-12',     flavor: 'Café',     size: '12 oz', price: 12000, stock: 2, initialStock: 2, accent: '#D6A175', order: 10 }
];

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function slugify(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'sabor';
}

function getTodayDateISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeSale(raw) {
  if (!raw) return null;
  const orderStatus =
    raw.orderStatus || (raw.status === 'voided' ? 'voided' : 'delivered');
  const paymentMethod = raw.paymentMethod || 'efectivo';
  const paymentStatus =
    raw.paymentStatus || (paymentMethod === 'pendiente' ? 'unpaid' : 'paid');
  const saleType = raw.saleType || (raw.groupId ? 'feria' : 'pedido');

  // Ventas antiguas de v1/v2 descontaban stock si tenían cuchareables
  const defaultDeducted =
    typeof raw.stockDeducted === 'boolean'
      ? raw.stockDeducted
      : saleType === 'feria';

  const items = (raw.items || []).map((it) => ({
    type: it.type || 'cuchareable',
    productId: it.productId || '',
    flavor: it.flavor || String(it.name || '').replace(/^Cuchareable\s+/i, '').trim() || 'Cuchareable',
    name: it.name || 'Cuchareable',
    size: it.size || '6 oz',
    price: Number(it.price || 7000),
    qty: Number(it.qty || 1)
  }));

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
    stockDeducted: defaultDeducted,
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
const IDB_NAME = 'DolceMoodLocalDB_v4';
const IDB_VERSION = 1;

function openLocalIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('inventory')) {
        db.createObjectStore('inventory', { keyPath: 'id' });
      }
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
      inventory: [],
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
      inventory: [...this.state.inventory].sort((a, b) => (a.order || 999) - (b.order || 999)),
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
      await this.seedLocalIfEmpty();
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
    const { collection, doc, onSnapshot, getDocs, writeBatch } = this.fb;

    // Sembrar inventario base solo si la colección inventory está vacía
    try {
      const invSnap = await getDocs(collection(this.firestore, 'inventory'));
      if (invSnap.empty) {
        const batch = writeBatch(this.firestore);
        INITIAL_INVENTORY.forEach((item) => {
          batch.set(doc(this.firestore, 'inventory', item.id), {
            ...item,
            updatedAt: Date.now()
          });
        });
        await batch.commit();
      }
    } catch (err) {
      console.warn('Seed check deferred:', err?.message || err);
    }

    let pendingInv = false;
    let pendingSales = false;
    let pendingMeta = false;

    const updateSyncBadge = (fromCache) => {
      this.state.hasPendingWrites = pendingInv || pendingSales || pendingMeta;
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

    const unsubInv = onSnapshot(
      collection(this.firestore, 'inventory'),
      { includeMetadataChanges: true },
      (snapshot) => {
        pendingInv = snapshot.metadata.hasPendingWrites;
        const list = [];
        snapshot.forEach((d) => list.push({ id: d.id, ...d.data() }));
        if (list.length > 0) {
          this.state.inventory = list;
        }
        updateSyncBadge(snapshot.metadata.fromCache);
        this.emit();
      },
      (err) => {
        console.error('Firestore inventory error:', err);
        this.state.syncStatus = 'error';
        this.emit();
      }
    );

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

    this.unsubs.push(unsubInv, unsubSales, unsubMeta);
  }

  // ---- Operaciones Local IndexedDB ----
  async seedLocalIfEmpty() {
    const inv = await idbGetAll(this.localDb, 'inventory');
    if (inv.length === 0) {
      await idbPutMany(
        this.localDb,
        'inventory',
        INITIAL_INVENTORY.map((i) => ({ ...i, updatedAt: Date.now() }))
      );
    }
  }

  async reloadLocalState() {
    const [inventory, sales, metaDocs] = await Promise.all([
      idbGetAll(this.localDb, 'inventory'),
      idbGetAll(this.localDb, 'sales'),
      idbGetAll(this.localDb, 'meta')
    ]);
    this.state.inventory = inventory;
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

  // ---- INVENTARIO DE CUCHAREABLES ----
  async adjustStock(productId, delta) {
    const prod = this.state.inventory.find((p) => p.id === productId);
    if (!prod) return;
    const nextStock = Math.max(0, Number(prod.stock || 0) + delta);
    const actualDelta = nextStock - Number(prod.stock || 0);
    if (actualDelta === 0) return;

    const now = Date.now();
    if (this.mode === 'firebase') {
      const { doc, updateDoc, increment } = this.fb;
      updateDoc(doc(this.firestore, 'inventory', productId), {
        stock: increment(actualDelta),
        updatedAt: now
      }).catch((err) => console.error('Adjust stock error:', err));
      return;
    }

    await idbPutMany(this.localDb, 'inventory', [{ ...prod, stock: nextStock, updatedAt: now }]);
    await this.reloadLocalState();
  }

  async setStock(productId, exactValue) {
    const prod = this.state.inventory.find((p) => p.id === productId);
    if (!prod) return;
    const safeVal = Math.max(0, parseInt(exactValue, 10) || 0);
    const now = Date.now();

    if (this.mode === 'firebase') {
      const { doc, updateDoc } = this.fb;
      updateDoc(doc(this.firestore, 'inventory', productId), {
        stock: safeVal,
        updatedAt: now
      }).catch((err) => console.error('Set stock error:', err));
      return;
    }

    await idbPutMany(this.localDb, 'inventory', [{ ...prod, stock: safeVal, updatedAt: now }]);
    await this.reloadLocalState();
  }

  async addFlavor({ flavor, price6, price12, stock6, stock12, accent }) {
    const cleanName = String(flavor || '').trim();
    if (!cleanName) throw new Error('Escribe el nombre del sabor.');

    const baseSlug = slugify(cleanName);
    const maxOrder = this.state.inventory.reduce((m, p) => Math.max(m, Number(p.order || 0)), 10);
    const now = Date.now();
    const color = accent || FLAVOR_ACCENTS[this.state.inventory.length % FLAVOR_ACCENTS.length];

    const newItems = [];
    if (Number(price6) > 0) {
      const id6 = this.state.inventory.some((p) => p.id === `${baseSlug}-6`)
        ? `${baseSlug}-6-${Date.now().toString(36).slice(-3)}`
        : `${baseSlug}-6`;
      newItems.push({
        id: id6,
        flavor: cleanName,
        size: '6 oz',
        price: Math.round(Number(price6)),
        stock: Math.max(0, parseInt(stock6, 10) || 0),
        initialStock: Math.max(0, parseInt(stock6, 10) || 0),
        accent: color,
        order: maxOrder + 1,
        custom: true,
        updatedAt: now
      });
    }
    if (Number(price12) > 0) {
      const id12 = this.state.inventory.some((p) => p.id === `${baseSlug}-12`)
        ? `${baseSlug}-12-${Date.now().toString(36).slice(-3)}`
        : `${baseSlug}-12`;
      newItems.push({
        id: id12,
        flavor: cleanName,
        size: '12 oz',
        price: Math.round(Number(price12)),
        stock: Math.max(0, parseInt(stock12, 10) || 0),
        initialStock: Math.max(0, parseInt(stock12, 10) || 0),
        accent: color,
        order: maxOrder + 2,
        custom: true,
        updatedAt: now
      });
    }

    if (newItems.length === 0) throw new Error('Indica al menos un precio válido (6 oz o 12 oz).');

    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      const batch = writeBatch(this.firestore);
      newItems.forEach((it) => batch.set(doc(this.firestore, 'inventory', it.id), it));
      batch.commit().catch((err) => console.error('Add flavor error:', err));
      return newItems;
    }

    await idbPutMany(this.localDb, 'inventory', newItems);
    await this.reloadLocalState();
    return newItems;
  }

  async resetInitialStock() {
    const now = Date.now();
    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      const batch = writeBatch(this.firestore);
      INITIAL_INVENTORY.forEach((item) => {
        batch.set(
          doc(this.firestore, 'inventory', item.id),
          { ...item, stock: item.initialStock, updatedAt: now },
          { merge: true }
        );
      });
      batch.commit().catch((err) => console.error('Reset stock error:', err));
      return;
    }

    const byId = new Map(this.state.inventory.map((i) => [i.id, i]));
    INITIAL_INVENTORY.forEach((item) => {
      byId.set(item.id, { ...item, stock: item.initialStock, updatedAt: now });
    });
    await idbPutMany(this.localDb, 'inventory', Array.from(byId.values()));
    await this.reloadLocalState();
  }

  async zeroAllStock() {
    const now = Date.now();
    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      const batch = writeBatch(this.firestore);
      this.state.inventory.forEach((item) => {
        batch.update(doc(this.firestore, 'inventory', item.id), {
          stock: 0,
          updatedAt: now
        });
      });
      batch.commit().catch((err) => console.error('Zero stock error:', err));
      return;
    }

    await idbPutMany(
      this.localDb,
      'inventory',
      this.state.inventory.map((i) => ({ ...i, stock: 0, updatedAt: now }))
    );
    await this.reloadLocalState();
  }

  // ---- GESTIÓN DE GRUPOS DE VENTA (FERIAS) ----
  async createGroup({ name, dateLabel, notes }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Escribe un nombre para la feria o grupo.');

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
    const updated = { ...existing, ...patch, updatedAt: Date.now() };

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

  // ---- VENTAS EN FERIA & PEDIDOS PENDIENTES ----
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
    note = '',
    deductStock = true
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
        type: 'cuchareable',
        productId: it.productId,
        flavor: it.flavor,
        name: it.name,
        size: it.size,
        price: Number(it.price),
        qty: Number(it.qty)
      })),
      total,
      customerName: String(customerName || '').trim(),
      deliveryInfo: String(deliveryInfo || '').trim(),
      note: String(note || '').trim(),
      orderStatus,
      status: orderStatus === 'voided' ? 'voided' : 'active',
      paymentStatus,
      paymentMethod: paymentStatus === 'unpaid' ? 'pendiente' : paymentMethod,
      stockDeducted: Boolean(deductStock),
      sellerEmail: this.user?.email || 'local',
      sellerName: this.user?.displayName || 'Local',
      createdAtMs: now,
      createdAtISO: new Date(now).toISOString(),
      deliveredAtMs: orderStatus === 'delivered' ? now : null,
      deliveredBy: orderStatus === 'delivered' ? this.user?.displayName || 'Local' : null,
      paidAtMs: paymentStatus === 'paid' ? now : null
    };

    const stockDeductions = {};
    if (deductStock) {
      items.forEach((it) => {
        if (it.productId) {
          stockDeductions[it.productId] = (stockDeductions[it.productId] || 0) + Number(it.qty || 0);
        }
      });
    }

    if (this.mode === 'firebase') {
      const { writeBatch, doc, increment } = this.fb;
      const batch = writeBatch(this.firestore);
      batch.set(doc(this.firestore, 'sales', saleId), saleDoc);
      Object.entries(stockDeductions).forEach(([prodId, qty]) => {
        if (this.state.inventory.some((p) => p.id === prodId)) {
          batch.update(doc(this.firestore, 'inventory', prodId), {
            stock: increment(-qty),
            updatedAt: now
          });
        }
      });
      batch.commit().catch((err) => console.error('Record sale error:', err));
      return saleDoc;
    }

    if (deductStock) {
      const updatedInv = this.state.inventory.map((prod) => {
        const dec = stockDeductions[prod.id] || 0;
        if (!dec) return prod;
        return { ...prod, stock: Math.max(0, Number(prod.stock || 0) - dec), updatedAt: now };
      });
      await idbPutMany(this.localDb, 'inventory', updatedInv);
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

    const stockRestores = {};
    if (sale.stockDeducted) {
      (sale.items || []).forEach((it) => {
        if (it.productId) {
          stockRestores[it.productId] = (stockRestores[it.productId] || 0) + Number(it.qty || 0);
        }
      });
    }

    if (this.mode === 'firebase') {
      const { writeBatch, doc, increment } = this.fb;
      const batch = writeBatch(this.firestore);
      batch.update(doc(this.firestore, 'sales', sale.id), patch);
      Object.entries(stockRestores).forEach(([prodId, qty]) => {
        if (this.state.inventory.some((p) => p.id === prodId)) {
          batch.update(doc(this.firestore, 'inventory', prodId), {
            stock: increment(qty),
            updatedAt: now
          });
        }
      });
      batch.commit().catch((err) => console.error('Void sale error:', err));
      return;
    }

    if (sale.stockDeducted) {
      const updatedInv = this.state.inventory.map((prod) => {
        const inc = stockRestores[prod.id] || 0;
        if (!inc) return prod;
        return { ...prod, stock: Number(prod.stock || 0) + inc, updatedAt: now };
      });
      await idbPutMany(this.localDb, 'inventory', updatedInv);
    }
    await idbPutMany(this.localDb, 'sales', [{ ...sale, ...patch }]);
    await this.reloadLocalState();
  }

  // ---- Respaldo / Restauración JSON ----
  exportBackupPayload() {
    const snap = this.getSnapshot();
    return {
      app: 'Dolce Mood PWA',
      schemaVersion: 4,
      exportedAt: new Date().toISOString(),
      mode: snap.mode,
      config: snap.config,
      groups: snap.groups,
      inventory: snap.inventory,
      sales: snap.sales
    };
  }

  async importBackupPayload(payload) {
    if (!payload || !Array.isArray(payload.sales)) {
      throw new Error('El archivo JSON no tiene una estructura válida de Dolce Mood.');
    }

    const groups = Array.isArray(payload.groups) ? payload.groups : [];
    const inventory = Array.isArray(payload.inventory) ? payload.inventory : [];
    const safeCfg = payload.config
      ? { id: 'config', docType: 'config', ...payload.config }
      : { id: 'config', docType: 'config', activeGroupId: null, businessName: 'Dolce Mood' };

    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      const allOps = [
        { col: 'meta', id: 'config', data: safeCfg },
        ...groups.map((g) => ({ col: 'meta', id: g.id, data: { ...g, docType: 'group' } })),
        ...inventory.map((it) => ({ col: 'inventory', id: it.id, data: it })),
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

    if (inventory.length > 0) await idbClearAndPut(this.localDb, 'inventory', inventory);
    await idbClearAndPut(this.localDb, 'meta', [safeCfg, ...groups]);
    await idbClearAndPut(this.localDb, 'sales', payload.sales);
    await this.reloadLocalState();
  }
}
