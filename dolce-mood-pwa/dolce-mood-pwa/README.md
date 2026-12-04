# Dolce Mood — PWA de Inventario y Ventas (2 iPhones en Tiempo Real + Offline)

Aplicación web instalable (PWA) para llevar el control de **Cuchareables** (con inventario en vivo) y **Arroz con Leche** (solo conteo de vasos vendidos), caja en **Efectivo / Transferencia** y sincronización en tiempo real entre dos iPhones mediante **Firebase Firestore** con caché offline en **IndexedDB**.

---

## Estructura del proyecto

```text
dolce-mood-pwa/
├── index.html          # Interfaz móvil optimizada para iPhone 16 Pro
├── styles.css          # Estilo visual del catálogo Dolce Mood
├── app.js              # Lógica de ventas, carrito, stock, historial y respaldo JSON
├── db.js               # Motor NoSQL (Firebase Firestore + IndexedDB offline / Modo local)
├── firebase-config.js  # Aquí pegas tus claves de Firebase (único archivo a editar)
├── firestore.rules     # Reglas de seguridad para restringir el acceso a solo 2 correos
├── manifest.json       # Configuración de app instalable en pantalla de inicio
├── sw.js               # Service Worker para que la app abra sin internet
└── icons/              # Íconos PNG para iOS (180px, 192px, 512px)
```

---

## Paso 1: Crear tu base de datos gratis en Firebase (5 minutos desde Windows)

1. Entra a [https://console.firebase.google.com](https://console.firebase.google.com) con tu cuenta de Google y haz clic en **Crear un proyecto** (ejemplo: `dolce-mood-pos`). Puedes desactivar Google Analytics.
2. **Activa Firestore Database (NoSQL):**
   - En el menú izquierdo entra a **Compilación → Firestore Database** y pulsa **Crear base de datos**.
   - Elige la ubicación más cercana (por ejemplo `us-east1` o `nam5`) y arranca en **Modo de producción**.
   - Ve a la pestaña **Reglas (Rules)**, pega el contenido de `firestore.rules`, reemplaza los dos correos por el tuyo y el de tu pareja, y haz clic en **Publicar**.
3. **Crea los 2 usuarios (Authentication):**
   - Ve a **Compilación → Authentication → Comenzar**.
   - Activa el proveedor **Correo electrónico/contraseña** (solo la primera casilla).
   - En la pestaña **Usuarios**, haz clic en **Agregar usuario** dos veces: crea una cuenta para ti y otra para tu pareja. (Nadie más podrá registrarse ni entrar).
4. **Obtén las credenciales web:**
   - Toca el ícono de engranaje (**Configuración del proyecto**) → baja a **Tus apps** → clic en el ícono **`</>` (Web)**.
   - Ponle nombre `Dolce Mood Web` y registra la app.
   - Copia los valores de `firebaseConfig` (`apiKey`, `authDomain`, `projectId`, etc.) y pégalos en el archivo **`firebase-config.js`**. También puedes actualizar `SELLER_NAMES` con sus nombres cortos.

---

## Paso 2: Publicarla gratis en GitHub Pages (desde Windows)

1. Crea un repositorio nuevo en GitHub (por ejemplo `dolce-mood-app`).
2. Sube todo el contenido que está **dentro** de la carpeta `dolce-mood-pwa` a la rama `main` (puedes subirlos con Git desde Windows o con *Add file → Upload files*).
3. En el repositorio, ve a **Settings → Pages**.
4. En **Build and deployment**, selecciona:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` y carpeta `/ (root)` → **Save**.
5. En 1 minuto GitHub te dará tu enlace HTTPS: `https://tu-usuario.github.io/dolce-mood-app/`.

> **Seguridad:** En Firebase, el `apiKey` del cliente es público por diseño; lo que protege realmente tus datos son las reglas de `firestore.rules` + los dos correos autorizados en Authentication.

---

## Paso 3: Instalar en ambos iPhones

1. Abre tu enlace de GitHub Pages en **Safari** (no en Chrome ni en modo privado) en ambos iPhones.
2. Toca el botón **Compartir** (cuadro con flecha hacia arriba) → **Agregar a inicio** (*Add to Home Screen*).
3. Abre la app desde el nuevo ícono **Dolce Mood** en la pantalla de inicio e inicia sesión cada uno con su correo y contraseña.

### Cómo funciona el modo offline
- Después de iniciar sesión una vez con internet, tanto la interfaz (`sw.js`) como la base de datos (`IndexedDB`) quedan guardadas dentro de cada iPhone.
- Si alguno pierde señal, puede seguir vendiendo normalmente: el indicador superior cambia a **Offline (Local)** y al volver internet sincroniza las ventas y descuenta el inventario de forma atómica sin sobrescribir lo que vendió el otro.
