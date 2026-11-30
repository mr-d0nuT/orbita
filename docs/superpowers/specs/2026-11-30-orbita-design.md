# Órbita — diseño

*30/11/2026 · camino A (app web + apps cliente gratuitas); camino B (app Android propia) después, si A va bien.*

## 1. Qué es y por qué

Una app con la sencillez de 1.1.1.1 (un botón grande, un estado claro) para **navegar desde otro país, gratis y sin límite**, eligiendo el país y escogiendo sola los servidores más rápidos. Funciona en **Mac, iPhone y Android**. El usuario la quiere «completa y profesional» y que «vuele la cabeza»: el diseño importa tanto como el motor.

**Tres usos, los tres pedidos por el usuario:**
1. **Aparecer en otro país** (webs y contenidos de otros países).
2. **Ver plataformas de vídeo** de otro país.
3. **Saltar la censura** (gente en países con bloqueos).

**Inspiración: Orbot y la red Tor.** En Tor no hay un servidor central que decida por ti: cada cliente descarga el directorio de nodos (desde varios espejos), los prueba él mismo y construye su propio camino; si le bloquean, prueba otras vías (puentes, Snowflake) automáticamente. Órbita hace lo mismo:
- **La propia app descarga las listas y prueba los servidores** cada vez que se abre y, mientras sigue abierta, en segundo plano.
- **Descarga desde varios espejos** y guarda la última lista buena en el dispositivo: si una fuente o un espejo desaparece o está bloqueado, sigue funcionando.
- **Conexión inteligente** al estilo «Smart Connect» de Orbot: si una vía no funciona, pasa sola a la siguiente.

## 2. Objetivos, no-objetivos y anti-objetivos

**Objetivos**
- Elegir país (o «Automático») y conectar con el menor número de toques posible.
- La app prueba los servidores **ella misma**, desde donde está el usuario (que es lo que importa para la censura: lo que funciona desde EE. UU. puede estar bloqueado en Irán).
- Varias vías por país: VPN moderna (Hiddify), VPN Gate (OpenVPN) y Tor (Orbot).
- La parte «1.1.1.1»: DNS cifrado gratuito (Cloudflare, variantes antimalware/familia, bloqueo de anuncios).
- Estado verificable: la app comprueba la IP y el país de salida reales y muestra «Conectado desde 🇩🇪 Alemania».
- Transparencia: panel «Cerebro» con fuentes vivas, servidores probados, cuándo y cómo se eligió el mejor.

**No-objetivos (en esta fase)**
- Crear el túnel dentro de la propia app (camino B: una app Android con el motor dentro, como Orbot lleva Tor dentro).
- Servidores de pago, cuentas, registro.
- Proxies HTTP/SOCKS públicos: solo funcionaba 1 de cada 10 con HTTPS y muchos son máquinas pirateadas. **Se excluyen.**

**Anti-objetivos**
- Copiar la marca, el logo o los colores de Cloudflare/1.1.1.1.
- Mandar al usuario a servidores de desconocidos sin avisar del riesgo.
- Recoger datos del usuario: sin analítica, sin cuentas; las pruebas y la memoria se quedan en el dispositivo.
- Una app que deja de funcionar porque desaparece una fuente, un espejo o nuestro propio repositorio.

## 3. Restricciones (verificadas el 30/11/2026)

- **Una web no puede crear una VPN.** Entrega los servidores a apps cliente gratuitas.
- **Lo que un navegador puede probar y lo que no.** Puede medir si un servidor responde y cuánto tarda (una petición `https://host:puerto` cronometrada: ≈ conexión TCP + saludo TLS), solo para servidores con TLS y en puertos que el navegador permite (Chrome bloquea, entre otros, 995 y 1723). **No puede** hablar los protocolos VPN, así que no puede comprobar que el túnel funciona de punta a punta, ni el país real de salida, ni si una plataforma de vídeo lo bloquea. Eso solo lo puede hacer algo con el motor VPN dentro: el robot (§6) o la app nativa (camino B).
- **Segundo plano:** en iPhone una app web se congela al salir de ella; en Android y Mac sigue mientras esté abierta (aunque sea en otra pestaña). «De fondo» = mientras la app siga abierta; al volver a ella se repite la prueba rápida. El segundo plano de verdad llega con el camino B.
- **Fuentes que una web puede leer directamente (CORS `*`, verificado):** las listas de GitHub (`raw.githubusercontent.com`) y Onionoo (Tor). **VPN Gate no** (sin CORS): solo la puede leer el robot.
- **Cliente principal: Hiddify** (gratis, código abierto, motor sing-box). App Store `id6596777532` (iPhone y Mac), Google Play `app.hiddify.com`, DMG en GitHub. Dos formas de pasarle servidores (verificado en su código):
  - **Portapapeles:** Hiddify tiene «añadir desde el portapapeles» y acepta enlaces `vless://…` sueltos, uno por línea. No necesita que alojemos nada.
  - **Suscripción por URL:** `hiddify://import/<url>#<nombre>` (Android: `intent://import/<url>#Intent;scheme=hiddify;package=app.hiddify.com;S.browser_fallback_url=<tienda>;end`). Pide confirmación; Hiddify la vuelve a descargar cada X horas. Metadatos en las 10 primeras líneas: `#profile-title: …`, `#profile-update-interval: 1`.
  - Hiddify prueba los servidores que recibe y se queda con el más rápido.
- **Tor:** ninguna app de Tor acepta el país desde un enlace. Se elige dentro de Orbot («Limit Exit Countries» en iPhone/Mac; selector o «Exit Nodes» en Android). Orbot iPhone/Mac se abre con `https://orbot.app/rc/start`; Orbot Android no se puede abrir desde una web. Para censura, Orbot ofrece Snowflake y puentes obfs4.
- **Detección del túnel (CORS verificado):** `https://1.1.1.1/cdn-cgi/trace` (ip, `loc=`), respaldo `https://api.country.is/` y `https://ipwho.is/`.
- **Red de este Mac:** solo deja salir por los puertos 53, 80, 443 y 8080 (afecta a las pruebas de desarrollo, no a los usuarios).
- **Sin Xcode completo ni SDK de Android** en el Mac: nada nativo en esta fase.
- **GitHub:** cuenta `mr-d0nuT`; la app se publica en GitHub Pages como las demás. GitHub desactivó una de las repos de origen; por eso **la app no depende de nada nuestro alojado** salvo sus propios archivos.

## 4. Caminos considerados

| Camino | Qué es | A favor | En contra |
|---|---|---|---|
| **A (elegido)** | App web que descarga y prueba ella misma + Hiddify/OpenVPN/Orbot como clientes | 0 €, funciona hoy en los tres, toda la inteligencia es nuestra y vive en el dispositivo | 3–4 toques la primera vez; el navegador solo mide respuesta y latencia; sin segundo plano en iPhone |
| B (siguiente) | A + app Android propia con el motor dentro (como Orbot con Tor) | Un toque; pruebas reales de túnel, país y vídeo en el propio móvil, en segundo plano | Mucho más trabajo; instalación fuera de Google Play |
| C (descartado) | Apps nativas propias en los tres | Un toque en todos | 99 $/año a Apple + Xcode completo |

**Dentro de A, el robot de apoyo (§6) — el usuario eligió A1 el 30/11/2026:**
- **A1, con robot de apoyo (ELEGIDO):** la app hace todo lo de §7 y, además, lee una «segunda opinión» que publica un robot en GitHub Actions: lo que el navegador no puede comprobar (túnel de punta a punta, país real de salida, plataformas de vídeo) y la lista de VPN Gate. Si GitHub cierra el robot, la app sigue funcionando sin esa segunda opinión.
- **A2, sin robot:** cero riesgo con GitHub. Se pierde hasta el camino B: VPN Gate, el país de salida comprobado (se usa la etiqueta de la lista) y la comprobación de plataformas de vídeo.

## 5. Arquitectura

```
 Espejos de las fuentes (GitHub raw, jsDelivr…) ─┐
 Onionoo (Tor) ──────────────────────────────────┤
 Segunda opinión del robot (solo A1) ────────────┤
                                                 ▼
          App web (GitHub Pages) · Web Worker «motor»
          1 descargar (con respaldo de espejos)  2 normalizar + deduplicar
          3 probar desde el dispositivo  4 memoria local (IndexedDB)
          5 puntuar y elegir  6 entregar a Hiddify / OpenVPN / Orbot
                                                 │
                    1.1.1.1/cdn-cgi/trace ◄──────┘ «¿desde qué país salgo?» (cierra el ciclo)
```

- **Repo:** `mr-d0nuT/orbita`, público. `main` = la app (GitHub Pages). En A1, la rama `data` = salida del robot, **un único commit que se sustituye en cada pasada**.
- **Stack:** sin paso de compilación, como el resto de apps del usuario: HTML + CSS + JS plano, Web Worker, service worker, manifest, IndexedDB. Librerías vendorizadas. Robot (A1) en Node 20+ con el binario oficial de sing-box (versión fijada).
- **El código que entiende los enlaces (`vless/vmess/ss/trojan/hysteria2`) es un único módulo** que usan la app, el robot y los tests.

## 6. El robot de apoyo (solo en A1)

Su papel es el de las «autoridades de medición» de Tor: mide lo que el cliente no puede y publica **solo veredictos**, no realoja configuraciones de terceros (menos exposición con las normas de GitHub).

- **Cada 60 min**, Node + sing-box en GitHub Actions. Presupuesto ≤ 15 min por pasada.
- Descarga las mismas fuentes que la app (`fuentes.json` compartido).
- Prueba de punta a punta los ~25 mejores candidatos por país (más los que funcionaron antes): `generate_204` (funciona y latencia) y `1.1.1.1/cdn-cgi/trace` (**IP y país reales de salida**). Si la salida es de Cloudflare (ASN 13335), se marca «país no fiable».
- **Plataformas de vídeo:** a través de los que funcionan, comprueba si Netflix (catálogo completo o solo originales), YouTube y otras (lista a criterio del constructor) responden sin bloqueo. Exige además una velocidad mínima para vídeo (descarga de prueba suficiente, p. ej. 5–10 MB, de `speed.cloudflare.com/__down`).
- **VPN Gate:** copia su lista (proyecto académico, bajo riesgo) y la publica para que la app la lea.
- **Salida (rama `data`):** `opinion.json` (versionado `"schema": 1`): por huella de servidor (hash de protocolo+host+puerto+credencial) → funciona, país real, latencia, velocidad, plataformas OK, fecha. `vpngate.json` + `ovpn/<id>.ovpn`. `status.json` (fuentes vivas, probados, duración). Se lee también por jsDelivr como espejo.
- Si una pasada sale mal, **no se sobrescribe** la última buena. El workflow tiene que seguir activo pasados 60 días (GitHub desactiva los programados sin actividad): el constructor lo resuelve.

## 7. La app web

### 7.1 El motor (Web Worker)

**Al abrir:**
1. Pinta al instante con lo último guardado (IndexedDB + service worker).
2. Descarga en paralelo las fuentes de `fuentes.json`. Fuentes iniciales: 0xRadikal/Free-v2ray-Configs (por países), SoliSpirit/v2ray-configs (por países), barry-far/V2ray-Config, MatinGhanbari/v2ray-configs, mahdibland/V2RayAggregator, Onionoo; en A1 también la segunda opinión y VPN Gate. **Cada fuente con varios espejos** (raw.githubusercontent → jsDelivr → otros que el constructor verifique): si uno falla o está bloqueado, prueba el siguiente, como los espejos del directorio de Tor. `fuentes.json` se puede actualizar sin tocar el código.
3. Normaliza y deduplica. País: el de la segunda opinión si existe (A1); si no, la etiqueta de la fuente; los servidores detrás de Cloudflare se marcan «país sin confirmar».
4. **Prueba desde el dispositivo:** primero los candidatos del país elegido (o de los países candidatos en «Automático»), luego el resto poco a poco. Para cada uno con TLS en un puerto permitido: `fetch('https://host:puerto/', {mode:'no-cors', cache:'no-store'})` con timeout, cronometrando hasta la respuesta o el error. Un error instantáneo = no medible; timeout = no responde. Concurrencia moderada para no saturar la red ni la batería.
5. **Memoria local («consenso propio»):** para cada servidor guarda en IndexedDB las últimas mediciones, si respondió y si **después de conectar** de verdad se salió por el país esperado (ver 7.3). Lo que te funcionó a ti pesa mucho.
6. **Mientras la app sigue abierta:** repite las pruebas cada pocos minutos (más espaciadas con batería baja o pestaña oculta) y, al volver a la app, hace una prueba rápida del país elegido.

**Puntuación** (fórmula a criterio del constructor, con este orden de peso): funcionó de verdad en este dispositivo > segunda opinión del robot (A1) > respuesta y latencia medidas aquí > estabilidad en la memoria local > protocolo según el modo (abajo).

**Modo censura (automático):** si la app detecta bloqueos (fuentes que solo llegan por espejos, muchas pruebas fallidas) o el usuario lo activa, prioriza los protocolos difíciles de bloquear: VLESS-Reality y Trojan/VLESS con TLS en el 443, incluidos los que van detrás de Cloudflare (difíciles de bloquear aunque su país no sea fiable), luego Hysteria2; relega Shadowsocks y VMess sin TLS. Si nada funciona, la conexión inteligente baja a Tor con Snowflake (abajo).

### 7.2 Pantalla principal (espíritu 1.1.1.1, identidad propia)

- Un botón/interruptor enorme en el centro y un estado de una línea («Sin proteger · sales por España» / «Conectado desde 🇩🇪 Alemania»).
- **El circuito**, inspirado en Tor Browser: Tú (🇪🇸) → Servidor (🇩🇪, protocolo, ms) → Internet.
- Selector de país: bandera, nombre, servidores que responden ahora, latencia medida, vías disponibles (⚡ VPN · 🛡 VPN Gate · 🧅 Tor) y, en A1, insignias de vídeo (Netflix, YouTube…). «Automático» primero. Filtro «para vídeo».
- Detrás, un **globo 3D** con los servidores vivos y un arco desde tu país al elegido; las pruebas en curso se ven como pulsos en el globo («el cerebro trabajando»). Se carga después del primer pintado, respeta «reducir movimiento» y tiene versión ligera para móviles lentos.
- **Dirección visual elegida por el usuario (30/11): la «A»** (`design/direccion-a.html`): globo de puntos a pantalla completa, marcador «TÚ», arco discontinuo con pulsos. La esfera «CONECTAR» (planeta con anillo y satélite animado) es un botón **pequeño a la izquierda de la fila «CIRCUITO PREVISTO»** (≥ 56 px en móvil); el globo queda libre en el centro.
- **El globo es interactivo** (petición del usuario, 30/11):
  - Tocar un punto de servidores (o su país) **lo selecciona al instante**: el arco salta allí con una animación y se actualizan el país elegido y el estado. Zonas táctiles ≥ 32 px.
  - **Zoom:** pellizco en el móvil, rueda o trackpad en el Mac, y botones +/−.
  - **Girar arrastrando** con el ratón o el dedo a derecha e izquierda, con inercia, y botón «centrar» que vuelve a tu posición.
- Claro y oscuro.

### 7.3 Conectar y conexión inteligente

**«Automático»:** la app elige en el dispositivo el mejor país excluyendo el país real del usuario (el `loc` del trace sin conectar), combinando latencia medida, puntuación y servidores vivos; con el filtro «para vídeo», solo países con plataformas confirmadas (A1). Se muestra («Automático → 🇫🇷 Francia»).

**Entrega a Hiddify:**
- Primera vez en el dispositivo: guía que detecta la plataforma y ofrece instalar Hiddify (enlace a su tienda).
- **Por defecto, portapapeles:** al pulsar el botón, la app copia los ~10 mejores enlaces del país **probados por el propio dispositivo** y abre Hiddify, con una indicación de dos pasos («+» → «desde el portapapeles» → conectar). No depende de nada alojado. Cada vez que se abre Órbita puede refrescar la selección.
- **Opción «siempre al día»:** suscripción por URL a la lista del país en la fuente original (o a su espejo), para que Hiddify se actualice solo cada hora aunque no abras Órbita. Hiddify descarta por su cuenta los que no funcionan.

**Cerrar el ciclo:** al volver a la app (`visibilitychange`) comprueba la IP. Si el país coincide → «Conectado» con animación y se anota en la memoria local qué funcionó. Si sale por otro país (p. ej. Hiddify sigue con un perfil anterior), lo dice y ofrece reimportar.

**Conexión inteligente (escalera, como el Smart Connect de Orbot):** si tras conectar no se sale por el país esperado o no hay conexión, la app propone el siguiente paso sin que el usuario tenga que pensar: otro lote de servidores del mismo país → protocolos anticensura → VPN Gate (A1) → Tor.

**VPN Gate (A1):** Android → `openvpn://import-profile/https://…/ovpn/<id>.ovpn` (OpenVPN for Android); iPhone/Mac → descargar el `.ovpn` para OpenVPN Connect. Siempre con «descargar archivo» de respaldo.

**Tor:** salidas por país en directo (Onionoo); instrucciones para elegir el país en Orbot; en iPhone/Mac, botón que abre Orbot. Para censura, instrucciones para activar Snowflake.

**Desconectar:** abre Hiddify (u Orbot) con la indicación.

### 7.4 DNS (la parte 1.1.1.1)

- Opciones: Cloudflare 1.1.1.1, 1.1.1.2 (bloquea malware), 1.1.1.3 (malware + adultos), AdGuard (anuncios), Quad9.
- iPhone/Mac: perfil `.mobileconfig` de DNS cifrado (DoH) generado por la app, con los pasos para instalarlo (iPhone: Ajustes → Perfil descargado → Instalar, antes de 8 min). Aviso: Apple lo marca como obsoleto desde iOS/macOS 27, aunque sigue instalándose a mano.
- Android: instrucciones de DNS privado con botón de copiar el nombre del servidor.

### 7.5 Panel «Cerebro», avisos y otros

- **Cerebro:** fuentes vivas o caídas (y por qué espejo llegaron), servidores conocidos / probados / que responden, últimas pruebas, por qué se eligió cada servidor, en A1 la hora de la última segunda opinión.
- **Aviso de riesgo, corto y claro:** los servidores son de desconocidos; pueden ver qué webs visitas, no el contenido de las webs con candado (https). No usar para el banco ni nada sensible. VPN Gate guarda registros. Usarlos con plataformas de vídeo puede ir contra sus condiciones.
- Interfaz en español. Distintivo del dónut del usuario (fragmento autónomo, como en sus otras 12 apps). Sin analítica, sin cuentas.

## 8. Pruebas y verificación

- Tests unitarios (`node:test`): parseo de cada protocolo y del CSV de VPN Gate, deduplicado y huellas, puntuación, modo censura, elección de «Automático», respaldo de espejos, generación del texto para el portapapeles y del `.mobileconfig`; en A1, la lógica de «no sobrescribir la última buena».
- El motor se prueba en el navegador integrado con las fuentes reales (escritorio y tamaño móvil, claro/oscuro), incluido simular la caída de una fuente o de un espejo.
- En A1, el robot se ejecuta de verdad en GitHub Actions y se revisa `status.json`.
- **En dispositivos reales lo comprueba el usuario:** pasar servidores a Hiddify en iPhone y Android, que aparece «Conectado», y que el perfil DNS se instala.

## 9. Sin verificar todavía (el constructor lo comprueba o deja una alternativa)

- Que Hiddify lea los metadatos (`#profile-title`) también en lo pegado desde el portapapeles, y si al abrirse detecta solo el portapapeles.
- Que los enlaces `hiddify://` funcionen desde la app instalada en la pantalla de inicio del iPhone (si no, abrir en Safari).
- Que la medición por `fetch` distinga bien «no responde» de «puerto bloqueado por el navegador» en Safari, Chrome y Firefox.
- Que Safari instale un `.mobileconfig` generado como Blob.
- Que OpenVPN Connect acepte `openvpn://import-profile/` con un `.ovpn` normal (A1).
- Qué espejos de GitHub (jsDelivr y otros) sirven las listas con CORS y con poca caché.

## 10. Lo que queda a criterio del constructor

La fórmula exacta de puntuación, la concurrencia y los intervalos de las pruebas, la estructura de archivos, la librería del globo (vendorizada), las animaciones, los textos, la lista de plataformas de vídeo del robot y el orden de las secciones secundarias, siempre dentro de este documento.
