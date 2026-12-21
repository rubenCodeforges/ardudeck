# @ardudeck/module-sdk

SDK for building ArduDeck modules.

## Install

From an external repo:

```json
{
  "devDependencies": {
    "@ardudeck/module-sdk": "github:codeforges/ardudeck#master&path:packages/module-sdk"
  }
}
```

Or bootstrap a new module with the generator:

```bash
node packages/create-ardudeck-module/bin/create.mjs my-module
```

## Manifest (`module.json`)

```json
{
  "manifestVersion": 1,
  "slug": "your.vendor.module-name",
  "name": "Your Module",
  "version": "0.1.0",
  "entry": { "main": "main.js", "renderer": "renderer.js" },
  "mountPoints": ["floatingOverlay"],
  "permissions": ["pty"]
}
```

Slug must match `^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$`. Version must be semver.

`requires` (optional) lists other cargo slugs this one builds on, e.g. `["com.ardudeck.vault"]`. When the cargo is activated the host installs any missing free dependency alongside it.

`entry` may be empty (`{}`) for a pure activator cargo: a module that ships no code and only unlocks built-in features through the host's capability map (see "Gating built-in features" below). `com.ardudeck.mission-library` is the reference: manifest-only, gates the Mission Library view and the planner's Save to Library option.

## Renderer entry

```tsx
import type { RendererHostApi } from '@ardudeck/module-sdk';

export async function activate(host: RendererHostApi) {
  host.log('info', 'activated');
  host.registerMountPoint('floatingOverlay', () => <MyFloatingComponent host={host} />);
}
```

## Main entry

```ts
import type { MainHostApi } from '@ardudeck/module-sdk';

export async function activate(host: MainHostApi) {
  host.onRendererMessage('doThing', async () => ({ result: 'ok' }));
}
```

## Build with esbuild

```js
import { build } from 'esbuild';
import { ardudeckModulePlugin } from '@ardudeck/module-sdk/esbuild';

await build({
  entryPoints: ['src/renderer/index.tsx'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  plugins: [ardudeckModulePlugin()],
  outfile: 'dist/renderer.js',
});
```

The plugin rewrites `react`, `react-dom`, and `react-dom/client` imports to the host's `window.__ardudeckHost.*` globals so your module shares the host's React instance (required for hooks to work).

## Host API

See `src/host-types.ts` for full typings. The renderer host exposes telemetry, connection state, current view, parameters, PTY sessions (if permitted), and a mount-point registration hook. Highlights:

- `host.panels` - contribute a panel to the host-owned module dock
- `host.hud` / `host.osd` - contribute HUD instruments and text-OSD elements
- `host.survey` - contribute a survey coverage engine
- `host.mission` / `host.commandTarget` - read-only mission + guided target
- `host.vault` - Fleet Vault access (requires the `vault` permission): `status()`, `listUnits()`, `history(limit?)`, `readFile(path, oid?)`, `snapshotParams(note?)`, `sync()`. Snapshots follow the host's vehicle-identity rules (user override, SITL separation). Credential management and restore are host-owned and NOT exposed.
- `host.vehicleIdentity` - which vehicle the app currently attributes work to: `get()` and `subscribe(listener)`. Null while disconnected or unidentified.
- `host.events` - host lifecycle events. Currently `onParamsFlashed(listener)`, fired after parameters were successfully written to flash. Returns an unsubscribe function.
- `host.params.propose(changes, reason)` - show parameter writes in the host's review dialog; the pilot applies or declines and the host writes. Resolves with what was applied, failed and rejected (unknown, read-only or protected parameters). `params.set(name, value)` goes through the same dialog for a single change and rejects if the pilot declines. A module never writes parameters silently.
- `host.params.ensureLoaded(timeoutMs?)` - download the full parameter set if the host only has part of it (common right after connect). Resolves `true` once `getAll`/`get` see every parameter, `false` with no vehicle or on timeout. Feature-detect it (`typeof host.params.ensureLoaded === 'function'`) to keep supporting older hosts.
- `host.setup` - the Quick setup wizard, for guiding a pilot through a new vehicle. `getStatus()` returns the vehicle type, firmware, the wizard steps for this vehicle with a state each (`done`, `found` on the board, `needs-pilot`, `todo`) and live PreArm refusals mapped to steps (null without an ArduPilot vehicle). `openStep(stepId)` opens the wizard at that step. `suggest(kind, inputs?)` computes starting values (`tune`, `airspeed`, `battery`) from the saved profile, overridable by `inputs`; it writes nothing, send the changes through `params.propose`. `getProfile()` returns the saved physical profile. Frame, outputs and direction checks stay with the pilot in the wizard. Feature-detect it (`'setup' in host`) for older hosts.
- `host.i18n` - `addResources({ en: {...}, de: {...} })` registers your module's strings, `t(key, vars)` translates them in the app's current language (with `{{placeholders}}` and `_one`/`_other` plurals), `language()` returns the active code. Every user-visible string in a module goes through it.
- `host.config.registerCard({ id, slot, order?, component })` - add a card to an existing configuration screen. Slots: `notify` (Sensors, Status LED), `gps` (Sensors, below the GPS wiring card), `hardware` (Sensors, Hardware tab).
- `host.hardware` - `registerProducts(products)` adds your product catalog (vendor, official name, kit, category, image, docs link, and a `match` on DroneCAN node name with optional trailing `*`, or APJ board id). Matches show in the Hardware tab and on DroneCAN node cards. `match.usb` ({ vendorId, productId, manufacturer }) recognises USB serial devices in the connection panel's port list; give `manufacturer` for shared bridge chips such as CP210x. `registerBoardPorts(apjBoardId, [{ serial, label, note? }])` names an autopilot's connectors in the Serial Ports tab. `getDetected()` / `subscribe()` return what the host detects, with matches from every loaded module. `registerSetups([{ id, category, name, vendor?, description?, connection?, open }])` lists your products in the Hardware tab's Add hardware dialog next to the built-in quick setups; picking one closes the dialog and calls your `open()`, so the setup itself stays your own UI. Categories: rangefinder, airspeed, proximity, flow, gps, telemetry, compass, esc, power, lighting, receiver, datalink, autopilot, other.
- `host.dronecan` - DroneCAN nodes through the flight controller (ArduPilot only). `acquire()` keeps the bus monitored until you call the returned release function. `getNodes()`, `subscribe()`, `listParams(nodeId)` read. `getBusStats()` returns the bus health from the FC's CAN statistics (`healthy`, `no-ack`, `bus-off`, `rx-errors`, `idle`, plus bitrate and counter changes). `proposeParams(nodeId, changes, { reason, saveByDefault })` shows the writes in the host's DroneCAN review dialog; the pilot applies (optionally saving on the node) or cancels, and the host writes. `proposeParams` and `restartNode` need the `dronecan` permission.
- `host.dronecan.registerNodeProfile({ id, match, panel?, params? })` - teach the DroneCAN tab about your nodes. `match` is the GetNodeInfo name (trailing `*` matches a prefix). `panel` renders above the node's parameter table and gets `{ nodeId }`. `params()` returns docs per parameter (`displayName`, `description`, `values`, `units`, `min`, `max`, `rebootRequired`, `danger`) that override the host's AP_Periph docs; it runs on render, so use `host.i18n.t` inside it.
- `host.firmware` - `registerSource({ id, name, component })` adds a source button on the Firmware screen; your component fetches a file (usually via your main process) and hands it over with `useFile(path)`. The pilot still selects the port and presses Flash. `getDetectedBoard()` returns the board the Firmware screen detected.
- `host.vehicleTemplates.register({ slug, name, description, vehicleType, category, defaults?, params(profile), simParams? })` - add a template (for example a kit) to the vehicle profile template picker. Prefix the slug with your module slug; built-in slugs cannot be replaced.

Everything registered through these is removed when the module unloads or reloads.

- `host.views` - `register({ viewId, component })` fills a nav view. Either a built-in view your cargo unlocks (see "Gating built-in features"), or a cargo-owned view such as `production`: the host shows its rail entry only while a cargo holding the matching permission has registered it, so these load from a dev folder like any cargo.
- `host.production` - production line station (requires the `production` permission; records go to the Fleet Vault, so pair it with `vault` and `requires: ["com.ardudeck.vault"]`). Every USB autopilot becomes a **bay** with its own MAVLink link, so boards are worked in parallel: `startBays()`/`stopBays()`/`isStationRunning()`, `getBays()`/`subscribeBays()`, `addSimulatorBay(endpoint)`, `removeBay(id, ignore?)`, `setBayModel()`/`setModelForAllBays()`; models via `listModels()`, `captureGolden({ bayId } | 'connected', name)`, `updateRules()`, `attachFirmware()`; per bay `prepare()` (flash if the firmware differs, wipe to defaults, write the golden through reboots until it matches), `flash()`, `resetToDefaults()`, `reboot()`, `startCalibration()`/`confirmCalibrationPosition()`/`cancelCalibration()`, `runQa()`, `submit()`; `armModel()` approves a golden for the session (required for `autoPrepare`); `listRuns()`, `onRecordsChanged()`, `openHostView()`. The host writes a golden only behind its own consent dialog (never calibration, sensor ids or runtime counters), judges QA itself and writes the birth certificate on a pass, so a module drives the flow but cannot forge a result. QA checks carry stable `code` values (`calNeedsReboot`, `configDiffers`, ...) for the module to translate.

- `host.tiles` (main side) - `register({ id, name, kind: 'dem' | 'raster', footprint, tileRoot, minZoom, maxZoom, priority?, version? })` serves `{z}/{x}/{y}.png` from your folder. A `dem` source (Terrarium PNG, MSL metres) overrides the host elevation inside the footprint everywhere the host reads terrain: synthetic vision, the 3D mission view, the terrain overlay, the altitude profile and terrain-following. A `raster` source is drawn by a map layer whose `tiles.sourceId` names it. Bump `version` after rewriting tiles so caches refresh.
- `host.scene` (main side) - `registerMesh(reg)` places a 3D model on the map; it shows in synthetic vision, the 3D mission view, the Sim World and the Log Explorer 3D map. Give exactly one of:
  - `glb`: a glTF (`.glb`, or `.gltf` with its buffers and textures beside it, or `.dae`); x east, y up, z south, metres. Draco, KTX2 and Meshopt compression load.
  - `tileset`: a 3D Tiles `tileset.json`, streamed with level of detail and placed by its own root transform (ECEF); `origin` is then only its nominal centre.
  - `pointCloud`: a binary `.ply` of points in the same local frame (float x, y, z plus optional uchar red, green, blue), drawn at `pointSizePx` (default 2).

  Files beside the registered one are served too, so relative references resolve.

  Placement:
  - `origin: { lat, lng, altMsl }`: altMsl is EGM96 metres.
  - `yawDeg` (clockwise from north), then `pitchDeg` (nose up), then `rollDeg` (right side down), and a uniform `scale`.
  - `altitudeMode`: `'amsl'` (default) uses `altMsl` as given, `'agl'` reads it as metres above the ground under the model, `'clamp'` sits the model on the ground.
  - A mesh never sinks below the ground under its footprint. A point cloud is only lifted when its highest point is below the ground, and `'clamp'` rests its lowest point on it.
  - `footprints` (WGS84 outer rings) hide the procedural OSM buildings the model covers. Without them, its bounding radius is used.
  - `scenes` limits where it shows (`'svt' | 'mission3d' | 'sim' | 'logs'`; default all).
  - Bump `version` after rewriting the files so caches refresh.

  Pilots add their own models the same way through the 3D Models library (glTF, KMZ, 3D Tiles, CityJSON, LAS/LAZ and PLY, positioned from the data), so a cargo's models and theirs behave alike.
- `host.theme` - `register({ id, label, base: 'dark' | 'light', className, css, palette?, icon?, ... })` adds a theme next to Dark and Light in Settings and on the rail toggle.
  - The host adds `className` to `<html>` and injects `css`; scope every rule under it.
  - Optional slots: `frame`, `welcomeBackground`, `mapBackground`, `settings`, `banner`, `overlay`, `railUtility`, `aboutCard`.
  - `banner` and `overlay` are hidden while any vehicle is armed.
  - `update(id, patch)` changes a registered theme (for example its CSS after a setting changed); `isActive`, `activate` and `subscribe` follow the pilot's choice.
  - If the cargo is removed or disabled, the app falls back to Dark.
- `ui(part, { active?, variant?, status? })` (exported from this package) - spread onto your own buttons, tabs, chips, cards and inputs so a theme can restyle them like the host's.
  - Parts: `tabs`/`tab`, `segmented`/`segment`, `button` (`variant`: primary, secondary, ghost, danger), `icon-button`, `chip`, `option`, `card` (`status`: pass, warn, fail, info), `input`.
  - The host never styles these attributes itself, so Dark and Light look the same with or without them.
- `host.titleBar` - `register({ id, component, order? })` puts a quiet item in the top bar between the title and the status chips.
  - It shows in every theme and stays while armed. The component gets `{ anyVehicleArmed }` and should measure its own width to shorten or hide.
  - The slot clips before the status chips ever move.
- `host.map.registerLayer({ ..., tiles: { sourceId, opacity? } })` draws one of your raster tile sources under the layer's features.
- `host.vehicle.proposeFence` takes `inclusion?` and/or `exclusions?` (named polygons appended to the zones the pilot holds); `host.vehicle.fenceBudget()` returns the vehicle's fence storage in bytes and what the held fence uses (8 bytes per vertex, 2 per polygon), so you can cut a proposal to fit before asking.
- `host.scripts` (main side, requires the `scripts` permission) - put a Lua script on the connected ArduPilot: `install({ filename, source, minHeap?, expectParam? }, onProgress?)` turns scripting on, raises `SCR_HEAP_SIZE` to `minHeap`, uploads to `/APM/scripts/`, reboots (SITL is restarted by the host) and, with `expectParam`, waits until a parameter the script adds at boot appears. It refuses while armed and resolves to `installed`, `manual` (the board takes no files over the link; offer `saveCopy(filename, source)` so the user copies it to the SD card) or `error`. Ship the script inside your cargo (esbuild `loader: { '.lua': 'text' }`) so users install the version you tested.

- `host.coordinates.registerFormat({ id, name, format, parse, precisions?, defaultPrecision? })` - offer another way to write positions (MGRS, UTM, a national grid). It appears in Settings next to Decimal and DMS, with your precisions as the detail choice; once chosen, the host shows every position through `format(lat, lon, precision)` and reads typed and pasted positions through `parse` (falling back to the other formats). Keep both pure and fast: they run on every redraw. `host.map.centerOn(point, zoom?)` centres the telemetry map. A map layer's `features(view)` receives the visible bounds and zoom, for grids and labels that only draw what is in view; a `{ kind: 'text', at, text, color, size?, anchor? }` feature draws readable outlined text (grid numbers, names).
- `host.config.registerTab({ id, title, description?, icon?, vehicles?, group?, order?, component })` - a tab of your own on the ArduPilot configuration screen, after the host's tabs, or inside one of its dropdowns with `group: 'tuning'` (also `rc`, `outputs`, `safety`, `hardware`, `links`, `storage`). `title()` is called at render so it follows the app language; `vehicles: ['plane']` limits it to fixed wings and VTOLs. Not shown for PX4 or INAV.
- `host.areaEditor` - a panel in the Area Editor window. That window loads a cargo only when its renderer exports `activateAreaEditor(host)` (and optionally `deactivateAreaEditor()`); `activate` is not called there, so main-window work is never repeated. `registerPanel({ id, title, component, width? })` adds a top bar button that opens your panel beside the map. `setPanelWidth(id, width)` widens or narrows it later, for a step that needs room such as a document preview. `getState()` / `subscribe()` give the drawn objects as world rings (`role: 'area'` are the ones to survey), `setOverlay(lines)` draws guide lines on the map, `pickPoint()` resolves with the pilot's next map click and `searchPlace(query)` uses the editor's own place search.
- `host.survey.estimate({ polygon, holes?, corridor?, cameraName?, gsdCm? | altitudeM?, lineSpacingM?, speedMps, ... })` plans an area with the planner's own generators without creating a mission and returns line count, path length, flight time, photos and the path. `host.survey.cameras()` lists the planner's cameras and the pilot's own; `host.survey.vehicles()` lists the vehicle profiles with cruise speed, endurance per pack and pack energy in Wh.
- `host.files.savePdf({ defaultName, html, landscape?, pageSize? })` renders your HTML to a PDF and asks the pilot where to save it. The page runs with scripts and network off, so inline the styles and embed images as data URLs.

### Example: a vendor hardware cargo

```ts
export function activate(host: RendererHostApi) {
  host.hardware.registerProducts([
    { id: 'led', vendor: 'Example', name: 'Status Light', category: 'lighting', kit: 'Nav Kit',
      docsUrl: 'https://example.com/led', match: { dronecanNodeName: 'com.example.led*' } },
  ]);
  host.config.registerCard({ id: 'led', slot: 'notify', component: LedCard });
}

function LedCard() {
  // Inside the card: const release = host.dronecan.acquire(); then listParams and proposeParams
  // on the node whose name matches (the pilot reviews every write), and release() on unmount.
  return null;
}
```

## Permissions

Declare what your module needs in `module.json`:

- `pty` - Spawn PTY sessions (e.g., for CLI tools like `claude`)
- `filesystem` - Reserved for future use (currently all modules get a scoped data dir)
- `network` - Reserved for future use
- `vault` - Fleet Vault access via `host.vault` (read history, take snapshots, trigger sync)
- `production` - production line station via `host.production` (see Host API)
- `scripts` - install Lua scripts on the flight controller via `host.scripts` (main side)
- `locus` - provide the Locus nav view (`host.views.register({ viewId: 'locus' })`); the rail entry appears while a cargo holding it has registered the view
- `dronecan` - propose DroneCAN node parameter writes (always reviewed by the pilot) and restart nodes via `host.dronecan` (reading needs no permission)

Permissions are enforced by the host at runtime.

## Gating built-in features (activatable pattern)

A cargo can unlock features whose code ships inside the app instead of (or in addition to) bundling its own UI. The host keeps a capability map (`CAPABILITIES` in the app's `modules/capabilities.ts`) from cargo slug to what it gates:

- a whole nav-rail view (`viewId`)
- built-in fighter-HUD widget ids (`hudWidgets`)
- built-in text-OSD element ids (`osdElements`)
- arbitrary embedded surfaces - components consult `useCargoEnabled(slug)` themselves (the Fleet Vault's sync badges and auto-backup chips are the reference)

While the gating cargo is installed and enabled, everything it gates appears; uninstalling or toggling the cargo off hides it all. The gate reacts to the Cargo Bay enable/disable switch live, no restart. The reference cargo is `com.ardudeck.vault`: installing it adds the Fleet Vault view, the backup badges on the parameter/mission/area screens, and its own dock panel.
