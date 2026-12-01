# Órbita · dirección visual (Task 8)

**Estado (30/11/2026):** el usuario eligió la dirección **A «Astrolabio»** («esta sí»). La B «Nebulosa» (holograma oscuro, salto al hiperespacio) quedó descartada y se sacó de `design/`. Todo lo de abajo describe A tal como está en `direccion-a.html`, con las peticiones del usuario ya incorporadas: el globo manda, tocar un punto elige su país, zoom grande, arrastrar con inercia, «centrar», el planeta-botón pequeño a la izquierda del circuito, un estado «Conectado» vistoso y su logo del dónut como «O».

Abrir: `design/direccion-a.html` (funciona sin red). La barra superior negra es de la maqueta, no de la app: pantallas 1–5, tema (Auto/Claro/Oscuro) y movimiento (normal/quieto). También acepta enlaces directos: `#pantalla=conectado|paises|cerebro|aviso`, `#tema=oscuro`, `#mov=reducido`, `#pais=TR`.

Capturas en `design/capturas/` (375 px y escritorio, claro y oscuro, zoom 12×, pantalla baja 557×412 y movimiento reducido).

---

## Dirección A · «Astrolabio»

**Concepto (3 líneas)**
1. Un instrumento de precisión de porcelana y tinta: el globo punteado es el protagonista y casi un objeto físico, con su anillo de astrolabio graduado.
2. Conectar es un eclipse: la luna (el satélite azul) entra en espiral, tapa el planeta, aparece la corona y sale el planeta verde jade con su órbita encendida.
3. Calma y confianza: pocas palabras, el estado en una línea, todo lo que decide el «cerebro» se puede ver.

**Paleta**

| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--bg` | `#F3F1EC` | `#0D0F13` | fondo (papel / noche) |
| `--surface-solid` | `#FFFFFF` | `#171A21` | hojas, tarjetas |
| `--ink` | `#15171C` | `#EEEBE4` | texto |
| `--ink-2` | `#575B65` | `#A3A7B0` | texto secundario |
| `--ink-3` | `#8A8E97` | `#6F737D` | etiquetas |
| `--accent` (cobalto) | `#2B46D4` | `#93A5FF` | interacción, servidores que responden, satélite |
| `--ok` (jade) | `#0B8A66` | `#43D4A3` | conectado |
| `--on-1 / --on-2` | `#1CC08F / #0B8A66` | `#6DEBC0 / #22A57E` | planeta conectado |
| `--risk` | `#A4243B` | `#F27D90` | aviso, fuentes caídas |
| `--g-sea-1 / -2` | `#FFFFFF / #E2DDD2` | `#20252F / #0B0D11` | esfera de porcelana |
| `--g-land` | `#2E3139` | `#E2DED5` | puntos de tierra (con alfa por profundidad) |

Sin naranja en ningún sitio. Ni logo ni tipografía de Cloudflare.

**Tipografía:** solo fuentes del sistema. Serif (`ui-serif`, «New York» en Apple) para la línea de estado, los nombres de país y las cifras grandes. Sans del sistema para la interfaz. Mono (`ui-monospace`) para protocolos y el registro de pruebas. Etiquetas en versalitas con tracking de 0,15–0,2 em. Cifras tabulares.

**Logo:** la «O» de «Órbita» es la imagen del dónut con la mano (`logo-donut-mano.png`, recortada y embebida a 96 px), sin tilde, como pidió el usuario. Se lee dónut + «rbita». En la maqueta es `<img id="logo-donut" alt="Órbita">`, de unas dos veces la altura de mayúscula (anillo de ≈ 31 px), centrado ópticamente con las letras. La mano cuelga por debajo de la línea base sin chocar con nada a 375 px. Es el único elemento con «donut» en el id, a propósito: el script del distintivo lo busca.

**Movimiento** (curva `cubic-bezier(.2,.8,.2,1)`):
- **En reposo:** el globo se balancea ±5° cada 7 s, salen pulsos de prueba (anillos cobalto sobre la esfera, grises si no responde, unos 2 por segundo) y el satélite orbita el planeta-botón por delante y por detrás del disco. Una luz recorre el arco discontinuo Tú → servidor.
- **Conectar (2,75 s):** el satélite entra en espiral (0,9 s), eclipse con corona (0,6 s), destello «anillo de diamante» (0,35 s), y el planeta queda jade con la órbita inclinada (0,9 s). En paralelo se dibuja el arco. Al final, un paquete de luz recorre el arco y estalla en el país de destino con 3 ondas y chispas, y del planeta sale una onda de choque. Los textos acompañan: «Copiando los 10 mejores… → Abriendo Hiddify… → ¿Por qué país sales? → Conectado desde 🇩🇪 Alemania».
- **Conectado:** el planeta muestra la Tierra punteada girando despacio con un borde de atmósfera cobalto y un aura que respira. Dentro pone «CONECTADO» y, debajo, la bandera del país de salida. La órbita es más brillante e inclinada, y el satélite va más rápido con estela de cometa.
- **Movimiento reducido** (`prefers-reduced-motion` o el botón «Quieto»): sin animaciones. Globo quieto, versión brillante estática del estado conectado y fundidos de 0,2 s.

**Interacción con el globo** (verificada en el navegador integrado: clics y rueda reales, y un barrido automático que pasa el ratón y hace clic en cada punto visible en reposo, tras arrastrar, a 4,7× y a 12×, con 0 fallos):
- **Tocar o hacer clic en un punto, o en el país de debajo:** se elige ese país al instante. El arco se vuelve a trazar, y se actualizan el chip, el circuito y el subtítulo, con un aviso flotante. Zona táctil de 48 px con el dedo y 32 px con el ratón, cursor de mano y anillo con «País · ms» al pasar por encima. Todo punto dibujado se puede elegir. Los controles de verdad (botones, chip) siempre tienen prioridad.
- **Zoom** de 0,8× a 12×, hacia el cursor o el centro del pellizco. Rueda o trackpad suaves, botones +/− con pasos de ×1,6, doble clic o doble toque ×2, y teclado (+/−, flechas). Al acercarse los puntos se hacen más finos (de 2° a 0,25°) y aparecen las costas en trazo fino. Puntos, etiquetas y pulsos mantienen su tamaño en pantalla.
- **Arrastrar:** gira con inercia suave (izquierda/derecha y una inclinación limitada). El botón «centrar» vuelve a tu posición con zoom 1.
- El planeta CONECTAR es un botón aparte (≥ 56 px en el móvil) y el globo nunca se traga sus toques.

**Composición:** en el móvil, el globo entero va en el centro, debajo el estado en una línea, luego la fila del planeta-botón con el circuito, y el chip de país. En escritorio apaisado, el globo grande a la izquierda y los mandos a la derecha. Cabe en cualquier altura: en pantallas bajas se esconden primero el pie, luego el subtítulo y los detalles del circuito. El globo se recorta por detrás, pero el estado y el chip siempre se ven.

**Para `css/tokens.css` (Task 9):** los colores de la tabla, los radios (26 hojas · 22 chip · 16 tarjetas · 12 botones · 99 pastillas), las sombras `--shadow-s / -m / -orb`, la curva de arriba y las duraciones (0,2 / 0,35 / 0,55 / 0,9 s, más la secuencia de 2,75 s).

---

## Librería del globo para la app real

El aspecto elegido (esfera punteada de porcelana, arco, pulsos, tocar para elegir, zoom 12×) ya funciona en la maqueta con unas 400 líneas de Canvas 2D propio y cero dependencias. Para la app recomiendo **seguir con Canvas 2D propio y apoyarse en `d3-geo` y en datos reales de Natural Earth**, no en un motor 3D.

| Candidata | Tamaño (gzip, aprox.; *medir*) | Puntos, arco y pulsos | Tocar país / zoom 12× | Licencia | Veredicto |
|---|---|---|---|---|---|
| **Canvas 2D propio + `d3-geo` + `topojson-client` + `world-atlas`** | código ≈ 15–20 KB + datos `land-110m` ≈ 20–30 KB (y `countries-110m` ≈ 35 KB para «tocar el país»; `land-50m` cargado al hacer zoom alto) | sí, todo propio (`geoInterpolate` para el arco, `geoCircle` para los pulsos) | sí: `geoContains` para saber el país tocado y proyección ortográfica con recorte correcto | ISC · ISC · ISC + Natural Earth (dominio público) | **Elegida.** Control total del estilo y muy ligera, sin WebGL (sin pérdidas de contexto). La maqueta demuestra el aspecto. |
| `cobe` | ≈ 5 KB | puntos sí; arco, pulsos y selección no (habría que superponer otro lienzo) | sin selección y zoom muy limitado | MIT | No: lo importante (tocar, zoom, arco) habría que hacerlo aparte igualmente. |
| `globe.gl` + `three` | ≈ 250–350 KB (three ≈ 150–170 KB + three-globe + dependencias) | sí (`arcs`, `points`, `rings`, etiquetas) | sí (OrbitControls, clics) | MIT | No: roza o pasa el límite de 300 KB, es WebGL pesado en un móvil medio y cuesta igualar el estilo porcelana. |

Detalles para el constructor:
- Los continentes de la maqueta están **trazados a mano** y son aproximados (se reconocen bien, y «TÚ» cae en España). En la app hay que sustituirlos por Natural Earth (`land-110m`, y `50m` solo con el zoom alto). La máscara de puntos se genera al cargar a partir de los polígonos, igual que en la maqueta, o se precalcula y se guarda en el service worker.
- Rendimiento: con unos 5.000 puntos visibles va fluido en escritorio. **Falta medirlo en un móvil Android medio.** Si cuesta, hay tres salidas: bajar la densidad, cachear los puntos como sprite, o dibujar en un `OffscreenCanvas` desde un worker.
- Mantener las reglas de la maqueta: lo que se dibuja se puede tocar, las pruebas se calculan con las posiciones proyectadas del fotograma actual (en px CSS), la capa de gestos ocupa toda la app con los controles reales por encima, y `overflow: clip` en el contenedor para que nada lo desplace.

## Sin verificar

- Dispositivos reales: rendimiento, pellizco y doble toque en iPhone (Safari) y en Android medio. Lo probado: Chrome de escritorio, el navegador integrado y Chrome sin ventana con emulación de 375 px, en claro, oscuro y movimiento reducido, sin errores de consola.
- Los tamaños de las librerías de la tabla son aproximados: hay que medirlos con `npm pack` y `gzip -9` antes de vendorizar.
- Safari antiguo: `color-mix()` y `overflow: clip` piden Safari 16 o posterior.
- Las banderas emoji no se ven en Windows (en Mac, iPhone y Android sí).
