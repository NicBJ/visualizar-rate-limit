# Visualizar-Rate-Limit!

![Banner de visualizar-r-l](banner_visualizar.png)

Una CLI liviana para ver los rate limits de Codex sin salir de la terminal. Si eres de los que revisan su uso con `tmux`, `weechat` o cualquier terminal de la vieja escuela, este mini panel te da dos barras limpias y un `watch` para mantener el pulso del consumo.

## Qué se ve

![Ejemplo de uso de visualizar-r-l](example.png)

1. **Dos ventanas**: carga de 5h y semanal con porcentajes coloreados (verde/amarillo/rojo según urgencia).
2. **Reset automático**: el parser extrae etiquetas como `Reset:` y muestra cuándo se renueva cada cuota.
3. **Modo `watch`**: refresca el panel cada `45s` y usa la sesión de Chrome que ya tienes abierta para evitar bloqueos anti-bot.

De momento solo funciona con `chatgpt.com/codex/settings/usage`. Próximamente integraré otras plataformas (Anthropic, Gemini, etc.) manteniendo el mismo enfoque simple y terminal-first.

## Instalación

### Desde npm

```bash
npm install -g visualizar-rate-limit
```

Este es el camino recomendado en Linux, macOS, Windows `cmd` y PowerShell. `npm` crea el comando `visualizar-r-l` con el shim correcto para cada sistema.

### Desde git

```bash
git clone git@github.com:NicBJ/visualizar-rate-limit.git
cd visualizar-rate-limit
./scripts/install.sh
```

La ruta desde git está pensada para entornos con `bash` disponibles, por ejemplo Linux, macOS o WSL.

## Flujo básico

1. `visualizar-r-l login`: abre Chrome en background con DevTools remoto y deja la página de usage cargada.
2. `visualizar-r-l`: muestra las barras una vez.
3. `visualizar-r-l watch`: monitorea cada 45 segundos.

Rodea `watch` con `VRL_REFRESH_SECONDS=15` si necesitas un refresco más agresivo.

## Comandos útiles

```
visualizar-r-l login
visualizar-r-l status
visualizar-r-l stop
visualizar-r-l watch
visualizar-r-l raw
visualizar-r-l debug
visualizar-r-l doctor
```

`status` y `stop` controlan la sesión en background; `doctor` verifica dependencias; `debug` imprime trazas en caso de parsing extraño.

## Personalización

- `CHROME_BIN`: forzar un binario distinto.
- `VRL_PROFILE_DIR`: guarda sesiones en otra carpeta.
- `VRL_DEBUG_PORT`: cambia el puerto DevTools si 9223 está en uso.
- `VRL_REFRESH_SECONDS`: intervalo del modo `watch`.

## Próximos pasos

1. Añadir soporte para Anthropic y Gemini (manteniendo extractor basado en sesión real).
2. Agregar tests que validen el parser con HTML de ejemplo.
3. Publicar releases en npm y crear un `CHANGELOG.md`.
