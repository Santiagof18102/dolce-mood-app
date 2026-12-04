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

function getTodayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}-T1`;
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// =========================================================================
// MOTOR LOCAL: IndexedDB nativo (funciona sin configurar Firebase)
// =========================================================================
const IDB_NAME = 'DolceMoodLocalDB';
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
    this.fb = null; // módulos cargados dinámicamente de Firebase v11
    this.app = null;
    this.auth = null;
    this.firestore = null;
    this.localDb = null;
    this.user = null;
    this.unsubs = [];

    this.state = {
      inventory: [],
      sales: [],
      meta: { id: 'config', currentDayKey: getTodayKey(), businessName: 'Dolce Mood' },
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
      inventory: [...this.state.inventory].sort((a, b) => (a.order || 99) - (b.order || 99)),
      sales: [...this.state.sales].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)),
      meta: { ...this.state.meta },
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

    // Carga dinámica de Firebase v11 (ESM) — queda cacheada por sw.js para arranque offline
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
    } catch (_) {
      // Fallback automático del navegador si restringe persistencia
    }

    // Firestore con caché offline persistente en IndexedDB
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
    const { collection, doc, onSnapshot, getDocs, setDoc, writeBatch } = this.fb;

    // Verificar si hace falta sembrar inventario inicial (solo la primera vez que se conecta)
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
        batch.set(
          doc(this.firestore, 'meta', 'config'),
          { id: 'config', currentDayKey: getTodayKey(), businessName: 'Dolce Mood', initializedAt: Date.now() },
          { merge: true }
        );
        await batch.commit();
      }
    } catch (err) {
      // Si está offline al primer arranque, los listeners leerán la caché local
      console.warn('Seed check deferred:', err?.message || err);
    }

    let pendingInv = false;
    let pendingSales = false;

    const updateSyncBadge = (fromCache) => {
      this.state.hasPendingWrites = pendingInv || pendingSales;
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
      doc(this.firestore, 'meta', 'config'),
      { includeMetadataChanges: true },
      async (snap) => {
        if (snap.exists()) {
          this.state.meta = { id: 'config', ...snap.data() };
        } else {
          const defMeta = { id: 'config', currentDayKey: getTodayKey(), businessName: 'Dolce Mood' };
          this.state.meta = defMeta;
          try {
            await setDoc(doc(this.firestore, 'meta', 'config'), defMeta, { merge: true });
          } catch (_) {}
        }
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
    const meta = await idbGetAll(this.localDb, 'meta');
    if (meta.length === 0) {
      await idbPutMany(this.localDb, 'meta', [
        { id: 'config', currentDayKey: getTodayKey(), businessName: 'Dolce Mood', initializedAt: Date.now() }
      ]);
    }
  }

  async reloadLocalState() {
    const [inventory, sales, metaArr] = await Promise.all([
      idbGetAll(this.localDb, 'inventory'),
      idbGetAll(this.localDb, 'sales'),
      idbGetAll(this.localDb, 'meta')
    ]);
    this.state.inventory = inventory;
    this.state.sales = sales;
    if (metaArr[0]) this.state.meta = metaArr[0];
    this.state.syncStatus = 'local';
    this.emit();
  }

  // ---- ACCIONES DE NEGOCIO (Atómicas y compatibles con modo Offline) ----
  async recordSale({ items, paymentMethod, note }) {
    const now = Date.now();
    const saleId = makeId('sale');
    const total = items.reduce((sum, it) => sum + it.price * it.qty, 0);

    const saleDoc = {
      id: saleId,
      items: items.map((it) => ({
        type: it.type, // 'cuchareable' | 'arroz'
        productId: it.productId,
        name: it.name,
        size: it.size,
        price: it.price,
        qty: it.qty,
        topping: it.topping || null,
        salsa: it.salsa || null
      })),
      total,
      paymentMethod, // 'efectivo' | 'transferencia'
      note: (note || '').trim(),
      sellerEmail: this.user?.email || 'local',
      sellerName: this.user?.displayName || 'Local',
      status: 'active',
      dayKey: this.state.meta.currentDayKey || getTodayKey(),
      createdAtMs: now,
      createdAtISO: new Date(now).toISOString()
    };

    // Agrupar descuentos por productId para cuchareables
    const stockDeductions = {};
    items.forEach((it) => {
      if (it.type === 'cuchareable') {
        stockDeductions[it.productId] = (stockDeductions[it.productId] || 0) + it.qty;
      }
    });

    if (this.mode === 'firebase') {
      const { writeBatch, doc, increment } = this.fb;
      const batch = writeBatch(this.firestore);

      batch.set(doc(this.firestore, 'sales', saleId), saleDoc);
      Object.entries(stockDeductions).forEach(([prodId, qty]) => {
        batch.update(doc(this.firestore, 'inventory', prodId), {
          stock: increment(-qty),
          updatedAt: now
        });
      });

      // writeBatch funciona tanto online como 100% offline con caché IndexedDB
      batch.commit().catch((err) => console.error('Batch sale sync error:', err));
      return saleDoc;
    }

    // Modo Local IndexedDB
    const updatedInv = this.state.inventory.map((prod) => {
      const dec = stockDeductions[prod.id] || 0;
      if (!dec) return prod;
      return { ...prod, stock: Math.max(0, prod.stock - dec), updatedAt: now };
    });
    await idbPutMany(this.localDb, 'inventory', updatedInv);
    await idbPutMany(this.localDb, 'sales', [saleDoc]);
    await this.reloadLocalState();
    return saleDoc;
  }

  async voidSale(sale) {
    if (!sale || sale.status === 'voided') return;
    const now = Date.now();
    const stockRestores = {};
    (sale.items || []).forEach((it) => {
      if (it.type === 'cuchareable') {
        stockRestores[it.productId] = (stockRestores[it.productId] || 0) + it.qty;
      }
    });

    if (this.mode === 'firebase') {
      const { writeBatch, doc, increment } = this.fb;
      const batch = writeBatch(this.firestore);
      batch.update(doc(this.firestore, 'sales', sale.id), {
        status: 'voided',
        voidedAtMs: now,
        voidedBy: this.user?.displayName || 'Usuario'
      });
      Object.entries(stockRestores).forEach(([prodId, qty]) => {
        batch.update(doc(this.firestore, 'inventory', prodId), {
          stock: increment(qty),
          updatedAt: now
        });
      });
      batch.commit().catch((err) => console.error('Batch void sync error:', err));
      return;
    }

    const updatedInv = this.state.inventory.map((prod) => {
      const inc = stockRestores[prod.id] || 0;
      if (!inc) return prod;
      return { ...prod, stock: prod.stock + inc, updatedAt: now };
    });
    const updatedSale = {
      ...sale,
      status: 'voided',
      voidedAtMs: now,
      voidedBy: this.user?.displayName || 'Local'
    };
    await idbPutMany(this.localDb, 'inventory', updatedInv);
    await idbPutMany(this.localDb, 'sales', [updatedSale]);
    await this.reloadLocalState();
  }

  async adjustStock(productId, delta) {
    const prod = this.state.inventory.find((p) => p.id === productId);
    if (!prod) return;
    const nextStock = Math.max(0, prod.stock + delta);
    const actualDelta = nextStock - prod.stock;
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

    await idbPutMany(
      this.localDb,
      'inventory',
      INITIAL_INVENTORY.map((item) => ({ ...item, stock: item.initialStock, updatedAt: now }))
    );
    await this.reloadLocalState();
  }

  async startNewShift(resetStockToo = false) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const nextDayKey = `${y}-${m}-${d}-${hh}${mm}`;

    const newMeta = {
      ...this.state.meta,
      id: 'config',
      currentDayKey: nextDayKey,
      shiftStartedAt: Date.now()
    };

    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      const batch = writeBatch(this.firestore);
      batch.set(doc(this.firestore, 'meta', 'config'), newMeta, { merge: true });
      if (resetStockToo) {
        INITIAL_INVENTORY.forEach((item) => {
          batch.set(
            doc(this.firestore, 'inventory', item.id),
            { ...item, stock: item.initialStock, updatedAt: Date.now() },
            { merge: true }
          );
        });
      }
      batch.commit().catch((err) => console.error('New shift error:', err));
      return nextDayKey;
    }

    await idbPutMany(this.localDb, 'meta', [newMeta]);
    if (resetStockToo) {
      await idbPutMany(
        this.localDb,
        'inventory',
        INITIAL_INVENTORY.map((item) => ({ ...item, stock: item.initialStock, updatedAt: Date.now() }))
      );
    }
    await this.reloadLocalState();
    return nextDayKey;
  }

  // ---- Respaldo / Restauración JSON ----
  exportBackupPayload() {
    const snap = this.getSnapshot();
    return {
      app: 'Dolce Mood PWA',
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      mode: snap.mode,
      meta: snap.meta,
      inventory: snap.inventory,
      sales: snap.sales
    };
  }

  async importBackupPayload(payload) {
    if (!payload || !Array.isArray(payload.inventory) || !Array.isArray(payload.sales)) {
      throw new Error('El archivo JSON no tiene una estructura válida de Dolce Mood.');
    }

    const safeMeta = payload.meta && payload.meta.currentDayKey
      ? { id: 'config', ...payload.meta }
      : { id: 'config', currentDayKey: getTodayKey(), businessName: 'Dolce Mood' };

    if (this.mode === 'firebase') {
      const { writeBatch, doc } = this.fb;
      // Firestore admite hasta 500 operaciones por batch
      const allOps = [
        { col: 'meta', id: 'config', data: safeMeta },
        ...payload.inventory.map((it) => ({ col: 'inventory', id: it.id, data: it })),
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

    await idbClearAndPut(this.localDb, 'inventory', payload.inventory);
    await idbClearAndPut(this.localDb, 'sales', payload.sales);
    await idbClearAndPut(this.localDb, 'meta', [safeMeta]);
    await this.reloadLocalState();
  }
}
