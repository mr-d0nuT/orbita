# Órbita Android Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Un APK de Android firmado que lleva dentro la interfaz Órbita y el motor sing-box (libbox 1.14.7), conecta una VPN real con un toque, prueba y renueva servidores continuamente, y se compila, prueba en emulador y publica en GitHub Actions.

**Architecture:** Proyecto Gradle Kotlin en `android/` (paquete `io.github.mrd0nut.orbita`). La web del repo se copia a `assets/www/` y se sirve con `WebViewAssetLoader`; un puente `addWebMessageListener` conecta la interfaz con `OrbitaVpnService` (VpnService + `CommandServer` + `PlatformInterface` portados de SFA) y con el `Explorer` (pruebas reales en segundo plano). libbox.aar se compila en CI desde sing-box v1.14.7.

**Tech Stack:** Kotlin, Android Gradle Plugin, androidx (webkit 1.18.0, work, core), libbox (io.nekohasekai.libbox), GitHub Actions (ubuntu-24.04, Go 1.26.11, Temurin 17, NDK r28 `28.0.13004108`, gradle/actions/setup-gradle, reactivecircus/android-emulator-runner@v2.38.0).

**Spec:** `docs/superpowers/specs/2026-12-04-orbita-android-design.md` (+ spec web `2026-11-30-orbita-design.md`). **Hechos verificados de libbox 1.14.7:** `docs/superpowers/specs/notas-libbox-1.14.7.md`, config de ejemplo validada `notas-libbox-1.14.7/config-ejemplo.json`, código de referencia de SFA en `notas-libbox-1.14.7/sfa-referencia/` y Go de libbox en `notas-libbox-1.14.7/libbox-go/` — leer antes de tocar Kotlin.

## Global Constraints

- Se trabaja en el worktree `/Users/mr_donut/orbita-android`, rama `feat/android` (sale de `feat/orbita-v1`). Nunca push a `main`. Push a `feat/android` permitido para que corra CI.
- **No hay Android SDK, Java, Gradle ni Go en el Mac:** todo lo de Android se compila y prueba SOLO en GitHub Actions. Ciclo: commit → `git push origin feat/android` → `gh run watch` → leer logs con `gh run view --log-failed`.
- `runs-on: ubuntu-24.04` (no `ubuntu-latest`). sing-box **v1.14.7** clonado con `--depth 1 --branch v1.14.7`; Go `1.26.11`; gomobile/gobind `github.com/sagernet/gomobile/...@v0.1.13`; NDK `28.0.13004108` (instalar con sdkmanager); JDK Temurin 17. Compilar libbox por ABI (`-platform android/arm64` y `android/amd64`) y unir con `go run ./cmd/internal/merge_aar`; quitar la compilación legacy. Cachear el AAR por versión.
- `applicationId`/paquete `io.github.mrd0nut.orbita`, `minSdk 24`, `targetSdk 35`, Java 17. ABIs `arm64-v8a` y `x86_64` (el emulador necesita x86_64); APKs: `orbita-<versión>-arm64-v8a.apk` y `orbita-<versión>-x86_64.apk`.
- Firma release con los secretos `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (PKCS#12, `storeType "pkcs12"`). Nunca imprimir secretos en logs.
- Licencia del repo: **GPL-3.0** (`LICENSE` en la raíz, texto oficial). Mantener los avisos de copyright de SFA en los archivos portados de él.
- La interfaz en español, el aspecto de la dirección A; todo dato de fuentes por `textContent`. La web fuera del APK debe seguir funcionando igual (todos los tests `npm test` en verde).
- Puente: SOLO `WebViewCompat.addWebMessageListener` con origen `https://appassets.androidplatform.net`; re-comprobar `sourceOrigin` y `isMainFrame`; prohibido `addJavascriptInterface`; bloquear navegación a otros orígenes en `shouldOverrideUrlLoading` (enlaces externos → navegador del sistema).
- Servicio VPN: `foregroundServiceType="systemExempted"`, permisos `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SYSTEM_EXEMPTED`, `POST_NOTIFICATIONS`, `INTERNET`, `ACCESS_NETWORK_STATE`, `CHANGE_NETWORK_STATE`. `Libbox.setup()` una vez por proceso antes del `CommandServer`.
- Config sing-box: sintaxis 1.14 de `config-ejemplo.json` (sin campos retirados: nada de `sniff` en entradas, ni `inet4_address`, ni DNS `address:`); `route.default_domain_resolver` obligatorio; `prefer_ipv4`.
- Motor vivo con moderación: segundo plano con WorkManager ≥ 15 min, solo con red, nada con batería baja / ahorro; en datos móviles lotes pequeños.

## Review Focus

1. **Permiso de VPN denegado o revocado** (el usuario pulsa «Cancelar», otra VPN toma el control, `onRevoke`): la interfaz vuelve a «Sin proteger» con un mensaje claro, sin quedarse en «Conectando…». → test en Task 3.
2. **Ningún candidato funciona** tras conectar (todos los URLTest fallan o el país de salida no coincide): el servicio no se queda «Conectado» sin tráfico; propone el siguiente escalón o desconecta. → test en Task 4.
3. **Cambio de red** (Wi-Fi ↔ datos, modo avión) con el túnel activo: sigue funcionando o se recupera solo. → comprobación en Task 5 (emulador: `svc wifi disable/enable`).
4. **Proceso matado por el sistema** (sin memoria / app quitada de recientes): la notificación y el tile reflejan el estado real al volver. → Task 3.
5. **Enlaces hostiles** en las listas (campos enormes, caracteres raros, puertos inválidos): nunca rompen la config entera de sing-box; se descartan uno a uno. → test en Task 2.

---

### Task 1: Licencia, esqueleto Android y motor compilado en CI

**Files:** Create `LICENSE`, `android/settings.gradle.kts`, `android/build.gradle.kts`, `android/app/build.gradle.kts`, `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/java/io/github/mrd0nut/orbita/MainActivity.kt`, `.github/workflows/android.yml`

**Interfaces — Produces:** workflow `android.yml` con jobs `libbox` (artefacto `libbox-aar`, caché por versión) y `apk` (artefacto `orbita-apk`); `android/app/libs/libbox.aar` resuelto en CI (no se commitea el AAR: añadir a `.gitignore`).

- [ ] **Step 1:** Crear el worktree: `git -C /Users/mr_donut/orbita worktree add /Users/mr_donut/orbita-android -b feat/android feat/orbita-v1`.
- [ ] **Step 2:** `LICENSE` = GPL-3.0 oficial; README: línea de licencia.
- [ ] **Step 3:** Proyecto Gradle mínimo (sin wrapper: CI usa `gradle/actions/setup-gradle` con versión fijada compatible con el AGP elegido). `MainActivity` muestra un WebView vacío y llama a `Libbox.setup()` con `basePath=filesDir`, `workingPath=getExternalFilesDir(null)`, `tempPath=cacheDir` y escribe `Libbox.version()` en el log (prueba de que el AAR enlaza).
- [ ] **Step 4:** `android.yml`: `on: push` (ramas `feat/android`, rutas `android/**`, `js/**`, `css/**`, `index.html`, `.github/workflows/android.yml`), `workflow_dispatch`, y `push: tags: ['android-v*']`. Job `libbox` según Global Constraints. Job `apk`: descarga el AAR, `assembleRelease` firmado (si faltan secretos, debug) y sube los APK.
- [ ] **Step 5:** Push y `gh run watch` hasta verde. Anotar en el informe: tiempo del job libbox (frío y con caché), tamaño del AAR y de cada APK.
- [ ] **Step 6:** Commit(s) `build(android): …`.

### Task 2: ConfigBuilder (enlaces → config sing-box) con tests JVM

**Files:** Create `android/app/src/main/java/io/github/mrd0nut/orbita/core/ShareLink.kt`, `.../core/ConfigBuilder.kt`, `android/app/src/test/java/.../ConfigBuilderTest.kt`; fixtures: reutilizar `tests/fixtures/links.txt` (copiado a `src/test/resources` en el build).

**Interfaces — Produces:**
- `ShareLink.parse(line: String): ShareLink?` (mismas reglas que `js/shared/links.js`: vless/vmess/ss/trojan/hysteria2, `hy2://`, mayúsculas, ≤ 4096, puertos válidos, SIP002 con `%3D`).
- `ConfigBuilder.vpn(servers: List<ShareLink>, opts: VpnOpts): String` (JSON con tun + `urltest` `auto` + DNS + reglas, como `config-ejemplo.json`) y `ConfigBuilder.probe(servers, basePort: Int): String` (sin tun: una entrada `mixed` por servidor para el Explorador).
- `ConfigBuilder.outbound(s: ShareLink, tag: String): JSONObject?` — mismas validaciones que `robot/singbox.mjs` (lista blanca de uTLS fp, `pbk` base64url de 32 bytes, `sid` hex par ≤ 16; `null` si no es representable).

- [ ] **Step 1: Tests que fallan** (JUnit en JVM, corren en el job `apk` con `./gradlew testReleaseUnitTest` o `gradle test`): cada protocolo del fixture → `type` correcto; reality con `public_key`; fp `unsafe` → `chrome` en reality y sin utls en TLS normal; pbk inválido → `null`; línea de 5000 caracteres → `null`; `vpn()` produce `final: "auto"`, `default_domain_resolver`, tags únicos, y con un enlace hostil entre 5 buenos sigue dando 5 salidas.
- [ ] **Step 2:** Implementar; CI en verde; además validar en el Mac la salida de `vpn()` generada por el test (volcada como artefacto) con `sing-box check -c` (sing-box 1.14.6 está en el Mac por Homebrew).
- [ ] **Step 3:** Commit `feat(android): share links and sing-box config builder`.

### Task 3: Servicio VPN nativo (libbox) + tile + notificación

**Files:** Create `.../vpn/OrbitaVpnService.kt`, `.../vpn/Platform.kt` (PlatformInterface), `.../vpn/DefaultNetworkMonitor.kt`, `.../vpn/LocalResolver.kt`, `.../vpn/Status.kt` (CommandClient de grupos/estado), `.../vpn/OrbitaTile.kt`, `.../vpn/Notifier.kt`; Modify `AndroidManifest.xml`.

**Interfaces — Produces:** `VpnController.start(ctx, configJson: String, meta: ConnMeta)` / `stop(ctx)`; `StateFlow<VpnState>` con `{ phase: Idle|Connecting|Connected|Error, cc, activeTag, delays: Map<tag, ms>, upBytes, downBytes, error }`; `ConnMeta = { cc: String, countryName: String }`.

- [ ] **Step 1:** Portar de `sfa-referencia/` (VPNService.openTun, PlatformInterfaceWrapper, BoxService, DefaultNetworkMonitor/Listener, LocalResolver, TileService, ServiceNotification, CommandClient) lo mínimo para 1.14.7: los 26 métodos de `PlatformInterface` (stubs donde SFA los deja sin uso), `CommandServer` + `startOrReloadService`, `DefaultNetworkMonitor.start()` antes de arrancar, `protect()` solo en `autoDetectInterfaceControl`, cierre limpio del `ParcelFileDescriptor`, `onRevoke` → parar.
- [ ] **Step 2:** Notificación en primer plano «Órbita · Conectado desde <bandera> <país> · <ms> ms» con acción «Desconectar»; tile de Ajustes rápidos (si falta permiso, abre la actividad).
- [ ] **Step 3:** Tests: unit tests JVM de la traducción `TunOptions`→decisiones del Builder que se puedan aislar; el resto se verifica en el emulador (Task 5). Incluir el caso Review Focus 1 (prepare ≠ null / revocado → `Idle` + error legible) y 4 (al recrear la actividad, el estado se lee del servicio).
- [ ] **Step 4:** CI verde. Commit `feat(android): VPN service with libbox, tile and notification`.

### Task 4: Interfaz en WebView + puente + motor vivo (Explorador)

**Files:** Create `.../web/WebShell.kt` (WebView + `WebViewAssetLoader` + puente), `.../web/Bridge.kt`, `.../explore/Explorer.kt`, `.../explore/ExploreWorker.kt` (WorkManager); Modify `android/app/build.gradle.kts` (tarea que copia `index.html`, `css/`, `js/`, `vendor/`, `icons/`, `fuentes.json` a `assets/www/`); Create `js/app/native.js`; Modify `js/app/main.js`, `js/app/ui/*.js` según haga falta; tests `tests/native-bridge.test.mjs`.

**Interfaces:**
- Mensajes JS→nativo (JSON por `NativeBridge.postMessage`): `{t:'connect', cc, links:[raw…], name}`, `{t:'disconnect'}`, `{t:'status'}`, `{t:'explore', cc?, links:[raw…]}`, `{t:'openExternal', url}`.
- Nativo→JS: `{t:'state', phase, cc, activeTag, delays, up, down, error}`, `{t:'explore', results:[{fp?, raw, ok, ms, exitCc, t}]}`, `{t:'exit', ip, cc}`.
- `js/app/native.js`: `isNative(): boolean`, `nativeConnect({cc, best})`, `nativeDisconnect()`, `onNative(handler)`. Con puente presente: el planeta conecta/desconecta de verdad (sin Hiddify/portapapeles/onboarding), el circuito y el Cerebro muestran latencias en vivo y los resultados del Explorador; los resultados del Explorador se guardan en la memoria del motor (mensaje `verified`/nuevo `probeResult` al worker). Sin puente: comportamiento web idéntico al actual.

- [ ] **Step 1:** WebShell con `WebViewAssetLoader` (origen https, `domStorageEnabled`, sin service worker), guarda contra URIs opacas (bug de webkit 1.18), navegación externa al navegador. Verificar en emulador (Task 5) que el worker de módulo y IndexedDB funcionan.
- [ ] **Step 2:** Puente seguro (Global Constraints) + `js/app/native.js` + cambios de UI; tests JS del adaptador con un puente simulado; `npm test` verde.
- [ ] **Step 3:** **Explorador (motor vivo, spec §7):** fuera de conexión arranca una instancia sin tun (`ConfigBuilder.probe`) y prueba lotes por proxy local (latencia + `1.1.1.1/cdn-cgi/trace` para el país real); conectado, refresca con `URLTest("auto")` y cada ~30 min renueva candidatos (reload en caliente si mejora claramente o cae el actual); `ExploreWorker` periódico con las restricciones de Global Constraints. Si libbox no admite dos instancias a la vez, documentarlo y usar solo la del servicio cuando esté conectado. Caso Review Focus 2: si tras conectar ningún candidato pasa o el país no coincide, `nextRung` o desconectar con mensaje.
- [ ] **Step 4:** CI verde. Commits `feat(android): web shell and bridge`, `feat(android): live explorer`.

### Task 5: Prueba en emulador, versión y publicación

**Files:** Create `android/app/src/androidTest/java/.../VpnE2ETest.kt`; Modify `.github/workflows/android.yml` (jobs `e2e` y `release`), `README.md`.

- [ ] **Step 1:** Job `e2e` (KVM udev, `reactivecircus/android-emulator-runner@v2.38.0`, API 34 `google_apis` x86_64): instalar el APK x86_64 y el de tests, `pm grant` notificaciones, `appops set io.github.mrd0nut.orbita ACTIVATE_VPN allow`; el test: descarga `opinion.json` + listas, elige ≥ 10 servidores con `ok:true` de un país ≠ país del runner, conecta, espera `Connected`, pide `https://1.1.1.1/cdn-cgi/trace` y comprueba `loc` == país esperado (o al menos ≠ país del runner y tráfico subiendo por el túnel); desconecta; Review Focus 3 (`svc wifi disable/enable` con el túnel activo → sigue o se recupera). Además, abrir la actividad y comprobar por `adb logcat` que el WebView carga, el worker arranca y no hay errores JS.
- [ ] **Step 2:** Job `release` (solo en etiqueta `android-v*` o `workflow_dispatch` con entrada `release: true`, y solo si `e2e` pasa): crea el GitHub Release `android-vX.Y.Z` con los APK y notas de instalación en español.
- [ ] **Step 3:** README: sección «📱 Descargar para Android» → `https://github.com/mr-d0nuT/orbita/releases/latest` con los pasos (permitir instalar apps desconocidas, aviso de Play Protect, permiso de VPN la primera vez).
- [ ] **Step 4:** Commit; el controlador decide la etiqueta y lanza la publicación.
