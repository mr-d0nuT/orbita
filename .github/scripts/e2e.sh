#!/usr/bin/env bash
# Prueba de punta a punta de Órbita en el emulador (la lanza android-emulator-runner).
# Entradas (entorno): APK (debug x86_64), LINKS (enlaces reales), E2E_ENV (EXPECT_CC, RUNNER_LOC, RUNNER_IP, MODE), OUT (carpeta de artefactos).
# Todo lo que se comprueba sale por logcat de la propia app (build debug): estado, país/IP de salida desde dentro del túnel,
# latencias, recuperación tras cortar la red, desconexión y la web cargada en el WebView.
set -uo pipefail

PKG=io.github.mrd0nut.orbita
OUT=${OUT:-e2e-out}
mkdir -p "$OUT"
LOG="$OUT/logcat.txt"; SNAP="$OUT/.snap"; : > "$LOG"
set -a; . "${E2E_ENV:?}"; set +a
RESULTS="$OUT/evidencia.txt"; : > "$RESULTS"

say() { echo "[e2e] $*"; }
evidence() { echo "$*" | tee -a "$RESULTS"; }

snap() { adb logcat -d -v time > "$SNAP" 2>/dev/null; }
phase_begin() { adb logcat -c; }
phase_end() { snap; { echo "===== $1"; cat "$SNAP"; } >> "$LOG"; }
last() { grep -E -- "$1" "$SNAP" | tail -1; }
# wait_log <regex> <segundos> [<regex que aborta>]
wait_log() {
  local re=$1 secs=$2 abort=${3:-} end=$((SECONDS + secs)) n=0
  while (( SECONDS < end )); do
    snap
    if grep -Eq -- "$re" "$SNAP"; then return 0; fi
    if [[ -n "$abort" ]] && grep -Eq -- "$abort" "$SNAP"; then return 2; fi
    n=$((n + 1)); (( n % 5 == 0 )) && try_accept_dialog
    sleep 2
  done
  return 1
}
shot() { adb exec-out screencap -p > "$OUT/$1" 2>/dev/null || true; }
debug_cmd() { adb shell am start -n "$PKG/.MainActivity" --es orbita.debug "$@" > /dev/null; }

# Plan B si el pre-consentimiento (appops) no basta: pulsar «Aceptar» en el aviso de VPN del sistema.
try_accept_dialog() {
  adb shell dumpsys window 2>/dev/null | grep -q 'com.android.vpndialogs' || return 0
  say "aparece el aviso de VPN del sistema: se acepta con la interfaz"
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 || return 0
  adb pull /sdcard/ui.xml "$OUT/ui-consent.xml" > /dev/null 2>&1 || return 0
  local xy
  xy=$(python3 - "$OUT/ui-consent.xml" <<'PY'
import re, sys
x = open(sys.argv[1], encoding='utf-8').read()
for m in re.finditer(r'<node[^>]*>', x):
    n = m.group(0)
    if re.search(r'text="(OK|Aceptar|Accept)"', n):
        b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n)
        if b:
            a = list(map(int, b.groups())); print((a[0] + a[2]) // 2, (a[1] + a[3]) // 2); break
PY
)
  [[ -n "$xy" ]] && adb shell input tap $xy
}

fail() {
  echo "::error::E2E: $*"
  evidence "FALLO: $*"
  exit 1
}

finish() {
  local code=$?
  shot "shot-final.png"
  snap; { echo "===== final"; cat "$SNAP"; } >> "$LOG"
  adb shell dumpsys connectivity 2>/dev/null | grep -i -E 'vpn|VPN' | head -30 > "$OUT/dumpsys-vpn.txt" || true
  adb shell ip addr 2>/dev/null > "$OUT/ip-addr.txt" || true
  rm -f "$SNAP"
  exit $code
}
trap finish EXIT

adb logcat -G 16M > /dev/null 2>&1 || true

# ---------------------------------------------------------------- instalar y preparar
say "instalar $APK"
adb install -r -t "$APK" || fail "no se pudo instalar el APK"
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS || say "aviso: no se pudo conceder notificaciones"
adb shell appops set "$PKG" ACTIVATE_VPN allow || fail "appops ACTIVATE_VPN"
adb shell appops get "$PKG" ACTIVATE_VPN | tee -a "$RESULTS"
adb shell settings put global window_animation_scale 0 || true
adb shell settings put global transition_animation_scale 0 || true
adb shell settings put global animator_duration_scale 0 || true

# ---------------------------------------------------------------- 1. la interfaz (WebView, módulo worker, sin errores JS)
say "abrir la interfaz"
phase_begin
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null || fail "no arranca la actividad"
wait_log 'OrbitaWeb.*page probe' 90 || { phase_end ui; fail "la página no llegó a cargarse (no hay 'page probe')"; }
snap
shot "shot-start.png"
phase_end "ui"
evidence "$(grep -E 'libbox ' "$LOG" | head -1)"
evidence "$(grep -E 'OrbitaWeb.*page finished' "$LOG" | head -1)"
evidence "$(grep -E 'OrbitaWeb.*page probe' "$LOG" | tail -1)"
grep -q 'OrbitaWeb.*asset ok /index.html' "$LOG" || fail "no se sirvió /index.html desde los assets"
grep -q 'OrbitaWeb.*asset ok /js/engine/worker.js' "$LOG" || fail "no se pidió el worker del motor (js/engine/worker.js): el módulo worker no arrancó"
evidence "$(grep -E 'OrbitaWeb.*asset ok /js/engine/worker.js' "$LOG" | head -1)"
if grep -E 'OrbitaWeb.*asset MISS' "$LOG"; then fail "faltan recursos web dentro del APK (asset MISS)"; fi
if grep -E 'OrbitaWeb.*console ERROR|render process gone|Uncaught' "$LOG"; then fail "errores de JavaScript o del WebView (ver arriba)"; fi
grep -E 'OrbitaWeb.*page probe' "$LOG" | tail -1 | grep -q 'sin #status' && fail "la página no tiene #status: no pintó"
evidence "JS: sin errores en consola; todos los recursos servidos (sin 'asset MISS')"

# ---------------------------------------------------------------- 2. conectar
say "poner la configuración con los enlaces reales ($N_LINKS, modo $MODE, esperado '${EXPECT_CC:-cualquiera}', runner $RUNNER_LOC)"
adb shell "run-as $PKG sh -c 'cat > files/debug-config.txt'" < "$LINKS" || fail "no se pudo escribir debug-config.txt"
got=$(adb shell "run-as $PKG sh -c 'wc -l < files/debug-config.txt'" | tr -d '\r ')
[[ "$got" -ge 1 ]] || fail "debug-config.txt vacío"
say "debug-config.txt: $got líneas"

phase_begin
if [[ -n "${EXPECT_CC:-}" ]]; then debug_cmd connect --es cc "$EXPECT_CC" --es name "$EXPECT_CC"; else debug_cmd connect --es cc ZZ --es name Mezcla; fi
wait_log 'OrbitaVpn.*state phase=Connected' 120 'OrbitaVpn.*state phase=(Idle|Error)|OrbitaDebug.*config de depuración' ; rc=$?
phase_end "connect"
if [[ $rc -ne 0 ]]; then
  grep -E 'OrbitaVpn|OrbitaDebug|sing-box' "$LOG" | tail -40
  fail "no llegó a 'Connected' (rc=$rc)"
fi
evidence "$(grep -E 'OrbitaVpn.*state phase=Connected' "$LOG" | head -1)"
grep -E 'OrbitaDebug.*enlaces en' "$LOG" | head -1 | tee -a "$RESULTS" || true
adb shell dumpsys connectivity 2>/dev/null | grep -i -E 'VPN' | head -5 | tee -a "$RESULTS" || true

# ---------------------------------------------------------------- 3. país y IP de salida DESDE DENTRO del túnel
check_exit() {   # imprime la línea 'exit loc=… ip=…' o nada
  phase_begin
  debug_cmd exit
  if wait_log 'OrbitaDebug.*exit (loc=|error=)' 75; then
    local l; l=$(last 'OrbitaDebug.*exit (loc=|error=)')
    phase_end "exit"
    echo "$l"
  else
    phase_end "exit"
  fi
}
exit_line=$(check_exit)
[[ -n "$exit_line" ]] || fail "la comprobación de salida no respondió"
evidence "$exit_line"
loc=$(sed -E 's/.*exit loc=([A-Za-z]*).*/\1/' <<< "$exit_line" | tr 'a-z' 'A-Z')
ip=$(sed -E 's/.* ip=([^ ]*).*/\1/' <<< "$exit_line")
[[ "$exit_line" == *"loc="* && -n "$loc" && "$loc" != "NULL" ]] || fail "no se pudo leer la traza por el túnel: $exit_line"
shot "shot.png"
if [[ -n "${EXPECT_CC:-}" && "$loc" == "$EXPECT_CC" ]]; then
  evidence "PASS salida: país $loc == esperado $EXPECT_CC (runner: $RUNNER_LOC, ip del runner distinta: $([[ "$ip" != "$RUNNER_IP" ]] && echo sí || echo NO))"
  [[ "$ip" != "$RUNNER_IP" ]] || fail "la IP de salida es la del runner"
elif [[ "$loc" != "$RUNNER_LOC" && "$ip" != "$RUNNER_IP" ]]; then
  evidence "PASS salida (más débil): país $loc != runner $RUNNER_LOC e IP distinta, aunque el esperado era '${EXPECT_CC:-cualquiera}'"
else
  fail "el tráfico NO sale por el túnel: loc=$loc ip=$ip, runner loc=$RUNNER_LOC ip=$RUNNER_IP"
fi
EXIT_LOC=$loc

# ---------------------------------------------------------------- 4. URLTest
phase_begin
debug_cmd urltest
wait_log 'OrbitaDebug.*urltest total=' 40 || { phase_end urltest; fail "no hubo resultado de urltest"; }
ut=$(last 'OrbitaDebug.*urltest total=')
phase_end "urltest"
evidence "$ut"
measured=$(sed -E 's/.*measured=([0-9]+).*/\1/' <<< "$ut")
[[ "$measured" -ge 1 ]] || fail "urltest sin ninguna latencia medida"

# ---------------------------------------------------------------- 5. cambio de red con el túnel activo (Review Focus 3)
say "cortar Wi-Fi y datos con el túnel activo"
phase_begin
adb shell svc wifi disable; adb shell svc data disable
sleep 10
adb shell dumpsys connectivity 2>/dev/null | grep -i -E 'NetworkAgentInfo.*(WIFI|CELLULAR)' | head -3 > "$OUT/red-cortada.txt" || true
say "restaurar la red"
adb shell svc wifi enable; adb shell svc data enable
sleep 5
recovered=""
end=$((SECONDS + 90))
while (( SECONDS < end )); do
  l=$(check_exit)
  if [[ "$l" == *"exit loc="* ]]; then
    l2=$(sed -E 's/.*exit loc=([A-Za-z]*).*/\1/' <<< "$l" | tr 'a-z' 'A-Z')
    if [[ "$l2" == "$EXIT_LOC" ]]; then recovered="$l"; break; fi
    say "tras la red: salida $l2 (esperaba $EXIT_LOC), se reintenta"
  fi
  sleep 3
done
phase_begin; debug_cmd status; sleep 3; snap; st=$(last 'OrbitaDebug.*estado:'); phase_end "status-tras-red"
evidence "$st"
[[ -n "$recovered" ]] || fail "tras cortar y restaurar la red el túnel no volvió a dar salida en 90 s"
evidence "RECUPERADO tras cambio de red: $recovered"
[[ "$st" == *"phase=Connected"* ]] || fail "tras el cambio de red el estado no es Connected: $st"

# ---------------------------------------------------------------- 6. desconectar
phase_begin
debug_cmd disconnect
wait_log 'OrbitaVpn.*state phase=Idle' 40 || { phase_end disconnect; fail "no volvió a Idle tras desconectar"; }
phase_end "disconnect"
evidence "$(grep -E 'OrbitaVpn.*state phase=Idle' "$LOG" | tail -1)"
sleep 3
l=$(check_exit)
evidence "sin túnel: $l (runner loc=$RUNNER_LOC)"
shot "shot-idle.png"
say "OK"
evidence "E2E COMPLETO"
