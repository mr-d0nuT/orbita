# Órbita

**Navega desde otro país, gratis.** Eliges un país en el globo y Órbita busca, prueba y te da los servidores gratuitos más rápidos para ti.

## 👉 Entrar

### **[mr-d0nut.github.io/orbita](https://mr-d0nut.github.io/orbita/)**

> La app está en construcción. Mientras tanto puedes ver el diseño aquí:
> **[vista previa del diseño](https://mr-d0nut.github.io/orbita/design/direccion-a.html)**

## Instalarla en tu dispositivo

- **iPhone / iPad:** ábrela en Safari → botón Compartir → «Añadir a pantalla de inicio».
- **Android:** ábrela en Chrome → menú ⋮ → «Instalar app».
- **Mac:** en Safari, menú Archivo → «Añadir al Dock» (o en Chrome, el icono de instalar de la barra de direcciones).

Para conectarte, Órbita te pasa los servidores a una app gratuita: **Hiddify** (iPhone, Mac y Android). También sirven Karing, v2rayNG, OpenVPN (para VPN Gate) y Orbot (para Tor).

## Cómo funciona

- Descarga listas públicas de servidores gratuitos desde varias fuentes y espejos (si una cae, sigue con las demás).
- **Prueba los servidores desde tu propio dispositivo** al abrirse y mientras está abierta, y recuerda los que te funcionaron.
- Un robot comprueba periódicamente (se programa cada hora, pero GitHub lo frena y suele salir una vez al día), de punta a punta, qué servidores funcionan de verdad, desde qué país salen y si Netflix o YouTube los bloquean.
- Sin cuentas, sin analítica: todo se decide en tu dispositivo.

## Aviso

Los servidores son de desconocidos: pueden ver qué webs visitas, no el contenido de las webs con candado (https). No los uses para el banco ni para nada sensible.

## Para desarrolladores

- `npm test` (Node 22): pruebas del motor, la interfaz pura y el robot. Sin compilación ni dependencias.
- Tras cambiar cualquier archivo de la app (HTML, CSS, JS, iconos, `vendor/`), ejecuta `node scripts/sw-hash.mjs`: regenera la lista y el nombre de caché de `sw.js` (una prueba falla si se olvida). Sube además `?v=N` en `index.html` para el navegador.
- Robot: `node robot/run.mjs --out out --prev prev [--dry]` (`--dry` solo cuenta candidatos y comprobaciones previstas).

## Licencia

Órbita se distribuye bajo la licencia GPL-3.0 (ver [LICENSE](LICENSE)). La versión Android incluye sing-box (libbox) (GPL-3.0 con cláusulas adicionales; ver su repositorio).
