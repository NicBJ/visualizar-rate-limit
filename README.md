# Visualizar-Rate-Limit!

![Banner de visualizar-r-l](banner_visualizar.png)

Una CLI liviana para ver los rate limits de **Codex** y **Claude/Anthropic** sin salir de la terminal. Si eres de los que revisan su uso con `tmux`, `weechat` o cualquier terminal de la vieja escuela, este mini panel te da barras limpias y un `watch` para mantener el pulso del consumo.

## Qué se ve

![Ejemplo de uso de visualizar-r-l](ejemplo2.png)

1. **Codex**: ventanas de 5h y semanal con colores verde/amarillo/rojo.
2. **Claude**: ventanas de 5h, semanal y por modelo con colores naranja/amarillo/rojo.
3. **Reset inline**: cada barra muestra cuándo se renueva la cuota.
4. **Modo `watch`**: refresca el panel cada `45s` automáticamente.

## Instalación

### Desde npm

```bash
npm install -g visualizar-rate-limit
```

### Desde git

```bash
git clone git@github.com:NicBJ/visualizar-rate-limit.git
cd visualizar-rate-limit
npm install -g .
```

## Flujo rápido

```bash
# 1. Setup (una sola vez, abre Chrome temporal)
visualizar-r-l login
visualizar-r-l auth grab          # Extrae credenciales de Codex y Claude a la vez
visualizar-r-l stop               # Cierra Chrome, ya no lo necesitas

# 2. Uso diario (sin Chrome)
visualizar-r-l                    # Codex + Claude juntos
visualizar-r-l watch              # Refresh continuo cada 45s
```

## Configuración manual (alternativa)

Si prefieres no usar `auth grab`, puedes configurar cada servicio por separado:

```bash
# Codex - pegar OAuth token + session ID manualmente
visualizar-r-l auth set

# Claude - pegar sessionKey manualmente
visualizar-r-l claude auth set

# Claude - extraer solo Claude desde Chrome
visualizar-r-l claude auth grab
```

## Todos los comandos

```
visualizar-r-l                     Codex (+ Claude si está configurado)
visualizar-r-l watch               Refresh continuo (Ctrl+C para salir)

visualizar-r-l auth grab           Extrae credenciales de Codex y Claude desde Chrome
visualizar-r-l auth set            Credenciales Codex (manual)
visualizar-r-l auth status         Estado auth Codex
visualizar-r-l auth clear          Borrar auth Codex

visualizar-r-l claude              Solo Claude
visualizar-r-l claude watch        Refresh continuo Claude
visualizar-r-l claude auth grab    Extrae solo credenciales de Claude desde Chrome
visualizar-r-l claude auth set     Credenciales Claude (manual)
visualizar-r-l claude auth status  Estado auth Claude
visualizar-r-l claude auth clear   Borrar auth Claude
visualizar-r-l claude raw / debug  JSON crudo / con trazas

visualizar-r-l login               Chrome en background
visualizar-r-l status              Estado de la sesión Chrome
visualizar-r-l stop                Cierra Chrome background
visualizar-r-l doctor              Verifica dependencias
visualizar-r-l raw / debug         JSON crudo Codex / con trazas
visualizar-r-l help                Ayuda
```

## Variables de entorno

### Codex

| Variable | Descripción |
|---|---|
| `VRL_ACCESS_TOKEN` | OAuth bearer token |
| `VRL_SESSION_ID` | Session ID |
| `VRL_LANGUAGE` | Idioma para headers (default `en-US`) |

### Claude

| Variable | Descripción |
|---|---|
| `VRL_CLAUDE_SESSION_KEY` | Cookie `sessionKey` de claude.ai |
| `VRL_CLAUDE_ORG_ID` | UUID de la organización (auto-detectado) |

### Generales

| Variable | Descripción |
|---|---|
| `CHROME_BIN` | Ruta al binario de Chrome/Chromium |
| `VRL_PROFILE_DIR` | Directorio de perfil persistente |
| `VRL_DEBUG_PORT` | Puerto DevTools (default `9223`) |
| `VRL_REFRESH_SECONDS` | Intervalo del modo watch (default `45`) |
