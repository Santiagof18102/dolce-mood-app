# Dolce Mood v3 — Arroz con Leche (Ferias + Pedidos Pendientes)

PWA sincronizada en tiempo real entre dos iPhones con Firebase Firestore + caché offline en IndexedDB.

## Novedades de esta versión
1. **Solo Arroz con Leche (12 oz):** Se eliminaron los cuchareables y el inventario por sabor.
2. **Grupos de venta para Ferias:** Crea grupos/ferias (ej. *Feria Parque Madrid*) para registrar ventas rápidas y ver el total recaudado por cada feria.
3. **Ventas normales sin grupo (Pedidos pendientes):** Registra pedidos con nombre del cliente, datos de entrega, estado *Pendiente / Entregado* y pago *Por pagar / Efectivo / Transferencia*.
4. **Historial flexible:** Consulta totales en **General**, **Por Feria** (con resumen comparativo) o **Sin Grupo (Pedidos)**, con copia rápida para WhatsApp.
5. **Compatible con tus reglas actuales de Firebase:** Ya incluye tus claves configuradas en `firebase-config.js` y usa únicamente las colecciones `sales` y `meta`.
