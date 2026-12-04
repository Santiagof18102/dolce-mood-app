# Dolce Mood v4 — Cuchareables (Ferias + Pedidos Pendientes + Stock)

PWA sincronizada en tiempo real entre dos iPhones con Firebase Firestore + caché offline en IndexedDB.

## Qué incluye esta versión
1. **100% Cuchareables (sin Arroz con Leche):** Sabores Limón, Pistacho, Maracuyá, Klim y Café en 6 oz ($7.000) y 12 oz ($12.000), más opción para agregar nuevos sabores desde la app.
2. **Grupos de venta para Ferias:** Crea grupos/ferias, descuenta automáticamente del stock en vivo y consulta el total vendido por cada feria.
3. **Ventas normales sin grupo (Bajo pedido / Pendientes):** Registra pedidos de cualquier sabor sin bloqueo de stock, con cliente, entrega, pago (Por pagar / Efectivo / Transferencia), resumen automático a preparar por sabor y lista lista para copiar a WhatsApp.
4. **Historial General, Por Feria y Sin Grupo:** Totales globales, comparativo entre ferias y desglose de ventas normales.
5. **Listo para subir a GitHub Pages:** Ya incluye tus claves configuradas en `firebase-config.js` y usa únicamente `inventory`, `sales` y `meta` (100% compatible con tus reglas actuales de Firestore).
