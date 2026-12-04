# Órbita para Android — diseño

*04/12/2026 · camino B aprobado por el usuario («Apruebo»): APK instalable, final, que funcione sola, sin Hiddify ni otras apps.*

## 1. Qué es y por qué

El usuario quiere **una app de Android instalable (APK) que lo haga todo ella misma**: elegir país, conectar con un toque y navegar desde ese país, gratis. La web (camino A) no puede crear una VPN; una app nativa sí. Sigue valiendo todo lo del diseño de la web (`2026-11-30-orbita-design.md`): mismos usos (aparecer en otro país, plataformas de vídeo, saltar censura), misma inspiración Orbot/Tor, mismo aspecto (dirección A «Astrolabio»), mismo cerebro.

**Petición expresa del usuario (04/12):** la app debe ser **«viva» e inteligente y buscar servidores continuamente**, para tener siempre opciones frescas.

## 2. Objetivos, no-objetivos y anti-objetivos

**Objetivos**
- Un único APK: interfaz Órbita + motor VPN dentro. Un toque para conectar (Android pide el permiso de VPN una sola vez).
- **Motor vivo:** descarga, prueba y renueva servidores sin parar — al abrir, mientras está abierta, mientras está conectada y, con moderación, en segundo plano — y cambia sola al mejor si el actual empeora o cae.
- **Pruebas reales en el propio teléfono:** túnel de punta a punta, latencia, país real de salida (lo que antes solo podía hacer el robot).
- Seguir conectado con la pantalla apagada (servicio en primer plano con notificación), desconectar desde la notificación y desde un **botón de Ajustes rápidos**.
- Compilado, probado en un Android virtual y publicado por GitHub Actions; descarga desde GitHub Releases.

**No-objetivos**
- iPhone/Mac nativos (necesitan pagar a Apple).
- Tor y VPN Gate dentro del motor (sing-box no habla OpenVPN; Tor embebido engorda la app): siguen como «otras vías» con Orbot y OpenVPN for Android.
- Google Play.

**Anti-objetivos**
- Una app que dice «Conectado» sin que el tráfico salga por el país (la app verifica siempre la IP/país de salida real).
- Gastar batería o datos sin control en segundo plano.
- Recoger datos del usuario.

## 3. Restricciones

- **Sin SDK de Android ni Java en el Mac:** todo se compila en GitHub Actions (las máquinas `ubuntu-latest` traen Android SDK, NDK y Java). Repo público → minutos gratis.
- **Motor:** sing-box **v1.14.7** (fijada), compilado como librería Android «libbox» (gomobile) en el propio CI y cacheado por versión.
- **Licencia:** sing-box es GPL-3.0 → el repo de Órbita pasa a **GPL-3.0** (archivo `LICENSE`). Aprobado por el usuario.
- **Firma:** clave de firma propia (PKCS#12 creada con openssl en el Mac) guardada como secretos de GitHub; copia de seguridad fuera del repo en `~/orbita-firma/`. Aprobado por el usuario.
- **Robot y web siguen igual** (el APK reutiliza la segunda opinión del robot y las mismas fuentes).
- Datos de la versión exacta de libbox (API `PlatformInterface`, comandos, config 1.14): ver `docs/superpowers/specs/notas-libbox-1.14.7.md` (investigación verificada contra el código en esa etiqueta).

## 4. Caminos considerados

| Camino | A favor | En contra |
|---|---|---|
| **Kotlin propio + libbox + interfaz web en WebView (elegido)** | Un solo APK, motor oficial, reutiliza toda la interfaz y el cerebro ya revisados | Hay que escribir la capa nativa de VPN (PlatformInterface) |
| Bifurcar Hiddify o SFA y rehacer su interfaz | Motor y VPN ya resueltos | Flutter/Compose ajenos; meter el globo y el cerebro sería rehacerlo todo |
| Capacitor (como FREE-NAVIGATE) | Familiar | Añade cadena npm; su Android no tenía motor; no aporta nada sobre un WebView propio |

## 5. Arquitectura

```
 ┌──────────────── APK io.github.mrd0nut.orbita ────────────────┐
 │ WebView (https://appassets.androidplatform.net/)            │
 │   Interfaz Órbita (la misma de la web) + motor JS (listas,   │
 │   memoria, puntuación) ── puente seguro ──┐                  │
 │                                           ▼                  │
 │ Kotlin: Bridge · OrbitaVpnService (VpnService + libbox)      │
 │         · Explorer (pruebas reales en segundo plano)         │
 │         · QS Tile · Notificación                             │
 └──────────────────────────────────────────────────────────────┘
```

- **Interfaz:** los archivos de la web se copian en `assets/www/` al compilar (una sola fuente). Se cargan con `WebViewAssetLoader` (origen https, así funcionan los módulos, el worker, IndexedDB y el portapapeles). Sin service worker dentro de la app.
- **Puente JS↔nativo:** `WebViewCompat.addWebMessageListener` limitado al origen `https://appassets.androidplatform.net`. Mensajes: `connect {cc, servers[]}`, `disconnect`, `status`, `explore {cc?}`; eventos de vuelta: estado (conectando/conectado/desconectado/error), servidor activo, latencias en vivo del grupo, país e IP de salida, tráfico, resultados del explorador.
- **La interfaz detecta el puente** y entonces el planeta «CONECTAR» conecta de verdad (sin pasos de Hiddify, sin portapapeles); fuera del APK todo sigue como en la web.

## 6. Motor VPN (OrbitaVpnService)

- `VpnService` en primer plano (Android 14+: tipo de servicio correcto), notificación «Órbita · Conectado desde 🇩🇪 Alemania · 41 ms» con botón «Desconectar».
- Config sing-box 1.14: entrada `tun` (ruta automática), salidas = los mejores candidatos del país (hasta ~30) en un grupo **`urltest`** (prueba continua y elige el más rápido), DNS cifrado por el túnel, `direct` para lo local.
- **Verificación:** al conectar y periódicamente, comprueba la salida real (`1.1.1.1/cdn-cgi/trace`); si el país no es el elegido, marca esos servidores y pasa al siguiente escalón (spec web §7.3).
- Desconexión limpia, `onRevoke`, reconexión al cambiar de red, compatible con «VPN siempre activa» del sistema.
- **Botón de Ajustes rápidos** (TileService) para conectar/desconectar desde la cortina.

## 7. Motor vivo (petición del usuario)

- **Siempre buscando:** mientras la app está abierta, el motor JS refresca las listas (espejos) y sondea como en la web; además el **Explorador nativo** hace pruebas reales: levanta una instancia de sing-box sin VPN (entrada local) y prueba de punta a punta lotes de candidatos — funciona, latencia, país real de salida — igual que el robot, pero desde el teléfono del usuario.
- **Mientras está conectado:** el grupo `urltest` re-prueba los servidores activos cada pocos minutos y cambia solo al mejor; cada ~30 min el Explorador trae candidatos frescos y, si el conjunto mejora claramente o el actual cae, **renueva la lista en caliente** (reinicio del servicio de < 2 s, sin perder el permiso).
- **En segundo plano sin conectar:** tarea periódica de Android (WorkManager, mínimo 15 min, solo con red; en datos móviles, lotes pequeños; nada con batería baja o ahorro activado) que mantiene fresco un banco de servidores probados por país.
- Todo lo aprendido va a la memoria local (la misma idea de la web: lo que te funcionó a ti pesa más). El Cerebro muestra «última búsqueda hace X min · N probados · M nuevos».

## 8. Compilación, pruebas y publicación (GitHub Actions)

- `android.yml`: (1) compila libbox.aar de sing-box v1.14.7 (cacheado); (2) copia la web a assets y compila el APK firmado (`arm64-v8a` y universal); (3) **prueba en un emulador Android**: instala, concede el permiso de VPN sin interfaz (`appops`), conecta con servidores reales de la segunda opinión del robot y comprueba que la IP/país de salida cambian; (4) si todo pasa, crea un **Release** con el APK.
- Se lanza a mano o con etiquetas `android-v*` (no en cada commit, para no gastar).
- El README gana «📱 Descargar para Android» → último Release, con los pasos de instalación (permitir apps de fuera de Play, aviso de Play Protect).

## 9. Pruebas y verificación

- Tests unitarios Kotlin (JVM) de: traducción enlaces → salidas sing-box (reutilizando las reglas del `toOutbound` del robot), construcción de la config, decisión de renovar candidatos.
- Tests JS existentes + nuevos del puente (simulado).
- Prueba instrumentada en emulador (§8) = la prueba de «funciona de verdad».
- El usuario lo prueba en su teléfono; lista de comprobación final.

## 10. Lo que queda a criterio del constructor

Intervalos exactos y tamaños de lote del motor vivo, estructura de paquetes Kotlin, `minSdk` (≥ 26 recomendado), detalles de la notificación y del tile, mientras se cumpla este documento.
