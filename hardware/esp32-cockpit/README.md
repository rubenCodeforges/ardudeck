# ArduDeck FPV Cockpit

Firmware for 1 to 3 screens plus a HUD in a model's cockpit, driven by one ESP32, ESP32-S3 or ESP32-C3 and fed straight from the
flight controller. Part of the drawing code comes from `../esp32-display`.

Status: builds for all three chips. The layouts were compared with the approved design on a computer and the telemetry code
was run there against a simulated flight controller. 1.4.1 ran on an ESP32-C3 SuperMini
with one 3.5 in ST7796 screen.

`pio run` builds and leaves one image per chip for address 0x0 in `images/ardudeck-cockpit-<esp32|esp32s3|esp32c3>.bin`.

## Wiring

The panel screens share SCK, MOSI, DC and RST; each has its own CS. A module without a CS pin works only when it is alone
on its wires.

| Chip | SCK | MOSI | DC | RST | CS 1 / 2 / 3 | RX (from FC TX) | TX (to FC RX) |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| ESP32 | 18 | 23 | 2 | 4 | 15 / 5 / 22 | 16 | 17 |
| XIAO ESP32-S3 | 7 | 9 | 3 | 4 | 2 / 5 / 6 | 44 | 43 |
| ESP32-C3 | 4 | 6 | 5 | 3 | 7 / 10 / 1 | 20 | 21 |

HUD:

| Chip | SCK | MOSI | DC | RST | CS | Outputs in total |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| ESP32 | 14 | 13 | 27 | 26 | 25 | 3 screens + HUD |
| XIAO ESP32-S3 | 7 | 9 | 3 | 4 | 8 | 3 screens + HUD |
| ESP32-C3 | 4 | 6 | 5 | 3 | 1 | 2 screens + HUD, or 3 screens |

On the ESP32 the HUD has its own SPI bus and processor core, so the screens do not slow it down. On the S3 and C3 it
shares the bus, and the time, with the screens.

Flight controller: `SERIALn_PROTOCOL = 2` on that port. The baud rate is found (115200, 57600, 921600, 460800, 230400,
38400) and remembered. With TX wired, the board asks for 50 Hz attitude by itself (`SET_MESSAGE_INTERVAL`), which changes
no parameters and ends when the flight controller restarts. Without it, set the port's `SRn_EXTRA1`.

## Layouts

`fighter`, `glass`, `map`, `radar`, `systems`, `sixpack`, `fighterHud`, `heliHud`, the single instruments `asi`, `adi`, `alt`,
`turn`, `hsi`, `vsi`, `gauge-batt`, `gauge-curr`, `gauge-thr`, `gauge-rc` and `boxes`, `heli` (an attack helicopter's flight page), the rim arcs
`arc-batt`, `arc-curr`, `arc-thr` and `arc-rc`, and `wiring`, the test screen. They follow
`apps/desktop/src/renderer/components/cockpit/faces.ts`; change both together. On a round screen `glass` is drawn as `fighter`,
and the two HUD layouts lose their corners, so they belong on a rectangular screen. Text uses outlines of B612
(SIL OFL, `fonts/`); `tools/make-glyphs.py` turns the fonts into `src/glyphs.h`.

Differences from the preview, because a real flight is not a sample:

- A value the aircraft does not send shows `--`, and a dial has no needle for it. Without telemetry for 1.5 s a screen says NO DATA, without attitude NO ATTITUDE.
- The flight path marker shows the real path: climb angle and ground track against the nose.
- Map and radar double their range (250 M, 450 M) until the next waypoint, or home, is on the screen.
- The route is open and the next waypoint is only marked while the mission is flown.
- Speed colours on `glass`: red below AIRSPEED_MIN, green up to AIRSPEED_MAX, red above (PX4: FW_AIRSPD_MIN, FW_AIRSPD_MAX).
  No colours when they cannot be read.
- FLAP and GEAR appear only if a SERVOn_FUNCTION is 2 or 3 (flap) or 29 (landing gear). ArduPilot only.

Waypoints, speed colours, FLAP and GEAR are read over the flight controller port, so its TX wire is needed, or over a bridge. Over USB or Wi-Fi the
board only listens, and those stay empty.

On rectangular screens with a side under 170 pixels, `fighter`, `glass`, `map`, `radar` and `systems` use a compact version,
drawn for 128 pixels and enlarged from there.

### Dials of the instrument displays

The 45 pages of `hardware/esp32-display` are layouts here too, named `d-` plus the page (`d-wind`, `d-warbird-asi`). `tools/make-dials.py` turns the
app's art into `src/dials.inc`; the movement comes from `esp32-display/src/scene-binders.inc`, the same file the displays use. Run the tool after a change
to the art or to the app's `cockpit/dial-colors.json`, which says which art colours follow the look. The warbird, six-pack and jet dials keep their own.

### Several layouts on one screen

A screen can have `areas` in place of `layout`: `[{"x": 0, "y": 0, "w": 120, "h": 160, "layout": "map"}, ...]`, at most 6, each at
least 16 x 16, in pixels of the upright picture (after `rot`). Later ones are drawn over earlier ones; the rest stays black.
Optional per area: `zoom` (percent, 10 to 300) draws the layout for `w / zoom` x `h / zoom` and enlarges it; `clip` (`x`, `y`, `w`, `h`,
`round` for a circle in it) is the window it is seen through, on the screen. With `clip` the area itself may reach past the screen.
Compact layouts let sky, ground and map fill the window. `form` on the area says how the layout takes it: `round` is the simple
version for round glass in a circle; `wide` and `tall` are shaped to the window on round glass, with scales that bend along the rim and rows that
end where the glass ends (`tall` has more to show). There `zoom` sets the size of text and scales. A zoom that makes `w / zoom` 170 or more gives
the full version, smaller on the glass. HELLO says `areas: 6`; boards with 5 have no `d-` dials, with 4 knew `round: true` instead of `form`, with 3 a zoom from 20 and neither,
with 2 a zoom from 50, older ones know neither zoom nor clip.
A seam of 2 pixels separates neighbours, except on
round screens. There ArduDeck sends boxes that lie inside the glass. `arc-batt`, `arc-curr`, `arc-thr` and `arc-rc` run along the rim: their box
is the left or right half of the screen, and an instrument for the middle comes after them. `ROOM` in ArduDeck's `face-fit.ts` has the smallest useful size of each layout.

## Looks and pointers

`"look"` gives every panel of the board the colours and letters of one cockpit: `fighter`, `cessna`, `warbird` (worn metal rims, gauges with
needles) or `apache`. Without it: `plain`. Warnings are always amber and red. `src/looks.h` comes from ArduDeck's
`looks.ts`: `npx tsx tools/make-looks.mts`.

`"colors": {"white": "#ffcc00", "sky": "#204080"}` replaces single colours of the look, by the names in `looks.ts` (all but `red` and `amber`), and `hud`,
the one colour of the HUD (`#37ff5e` without it). They apply at once. ArduDeck sends the darker shades that belong to a colour too. `"colors": null`
returns to the look. Another `look` keeps them, so ArduDeck sends both keys together.

`"bearings": ["wp", "roi", "home"]`, any of them, puts pointers on every compass: heading tapes, map, radar, `glass` and `hsi`, but not the HUD.
Without it there are none. A pointer is missing while its place is not known.

- `wp`, a triangle: where the autopilot flies to (NAV_CONTROLLER_OUTPUT), in AUTO, GUIDED, RTL, SMRTL, AUTRTL and QRTL.
- `roi`, a ring: the place ArduDeck sends with `#AD ROI`.
- `home`, a house: from 3 metres away.

HELLO says `looks: 1`, `colors: 1` and `bearings: 1`.

## Wi-Fi

Set up like the instrument displays: `wifi` (`ssid`, `pass`), `tcp` (`host`, an IP address, and `port`), `order` and `off`.
It receives MAVLink on UDP 14550 or from that TCP address. UDP 14560 answers HELLO, without the settings; every other command needs USB. `order` names the
inputs `fc`, `usb`, `bridge` and `net`; what it leaves out comes last. Default: that order, all on.

The board reads all inputs all the time and shows the first one in `order` that is alive. After 1.5 seconds of silence the next one takes
over; home, trail, waypoints and flight time stay. A better input that comes back takes over again after 2 steady seconds. An input without
attitude gives way to one that has it. HELLO tells which input is on the panels (`live`) and which ones bring telemetry now (`inputs`).

## Bridge on board

Input `bridge`: telemetry from a bridge in the same aircraft, so the cockpit needs no wire to the flight controller. The board has one
radio, so a bridge takes the place of `wifi` and `tcp`.

Without `wifi` and `bridge` settings the board looks for ArduDeck's bridge as with `espnow`; `"off": ["bridge"]` stops that.

- `"bridge": {"via": "espnow"}`: ArduDeck's MAVLink Bridge (`../esp32-mavlink-bridge`), no password. The board looks on all channels for
  a bridge close by (-70 dBm) that is open for pairing, takes the nearest and remembers it. `#AD PAIR` forgets it and looks again.
  Commands then only work over USB. The radio link is not encrypted.
- `"bridge": {"via": "wifi", "ssid": "", "pass": "", "host": "", "port": 14550}`: joins the network of a DroneBridge or an ArduDeck bridge.
  Empty `host` = the gateway, right when the bridge opens the network itself. The board sends a heartbeat every second (system of
  the aircraft, component 157), which makes the bridge send it the telemetry.

Waypoints, speed colours, FLAP and GEAR work over a bridge too. Its port is shared with the ground stations, so the board asks there
only for messages that do not arrive, at most three times, and for 25 Hz attitude instead of 50.

## Screens

| `chip` | `w` x `h`, upright | Whole pictures per second at 40 MHz, at most |
| --- | --- | --- |
| `gc9a01` | 240 x 240, round | 43 |
| `st7789` | 240 x 240, 240 x 320 | 43, 32 |
| `ili9341` | 240 x 320 | 32 |
| `st7796` | 320 x 480 | 16 |
| `st7735` | 128 x 160 (1.8 in) | 61, at its usual 20 MHz |

ST7735 modules come in several versions. Stripes along two edges: set `dx` 2 and `dy` 1. Red and blue swapped: set `swapRB`.

Touch: `"touch": {"sda": 0, "scl": 1}` uses a capacitive sensor (FT6x36 or GT911) on two free pins, from `PINS_EXTRA` in `platformio.ini`; its reset goes to RST, its interrupt stays empty. `null` switches it off. A tap shows the next of the first screen's `pages` (`[{"layout": "map", "areas": []}]`, up to 5 after its own picture), holding goes back to the first. HELLO answers with `touch.state` (`off`, `searching`, `ok`, `unknown`) and `touch.chip`.

Screens on the same bus share that time. Rows that did not change are not sent, so calm panels leave it to the moving ones.

## USB commands

115200 baud. Lines start with `#AD ` on a new line; everything else is read as MAVLink.

- `#AD HELLO` returns `#AD {json}`: `fw` ("ardudeck-cockpit"), `ver`, `chip`, `mac`, `name`,
  `screens` (as set up: `chip`, `w`, `h`, `shows` = its layouts, `hud`), `live` (fc, usb, bridge, net, none), `inputs`, `wifi` (off, joining, no_network,
  wrong_password, no_ip, connected), `ip`, `freeHeap`,
  `bridge` (`state`: off, looking = not paired, searching = out of range, connected; `name`, `id`, `rssi`),
  `fcBaud` (0 = not found), `attitudeHz`, `fps` per screen, `hudFps`, `maxOutputs`, `pins` (HUD pins under `pins.hud`), `chips`, `layouts`, `areas`, `looks`, `colors`, `bearings`, `mission`, `cfg`, and `error` if a screen
  could not be started or a picture is too full.
  ArduDeck's display and bridge boards answer HELLO too, with the same `fw`, `ver`, `chip`, `mac`, `name` and `screens`.
  It is also answered while the screens start; other commands, except ROI and MISSION, wait until that is done.
- `#AD SET {json}` replaces the given top-level keys and stores them. Replies `#AD OK` or `#AD ERR reason`. In
  `screens` and `hud`, everything but `chip`, `w`, `h`, `noCs`, `mhz` and the number of screens changes at once; those restart the board. `"hud": null` removes the HUD.
  In `wifi`, `bridge` and `tcp` single keys can be given; the others stay. The password is stored but never returned.
- `#AD ROI {"lat": 52.1, "lon": 5.2}` (degrees) says what the camera looks at, `#AD ROI null` that it looks at nothing. No reply. To be sent every 2 seconds:
  after 6 seconds without one the pointer disappears.
- `#AD MISSION [[1, 521000000, 52000000], ...]` (number, latitude and longitude * 1e7) tells the waypoints for telemetry over USB, 48 at most; `[]` for none. No reply.
  On the other inputs the board reads the mission itself. `mission` in HELLO says that it knows this command.
- `#AD PAIR` forgets the bridge and looks for one to pair with.
- `#AD SCAN_WIFI` returns `#AD {"networks": [{"ssid", "rssi", "channel", "secured"}]}`, strongest first.
- `#AD IDENTIFY` shows the test screen on all screens for 4 seconds.
- `#AD SHOT n` sends screen n (from 1), and `#AD SHOT hud` the HUD, as `#AD SHOT w h` and w x h x 2 bytes of RGB565, high byte first.

```json
{"name": "F-16", "look": "fighter", "bearings": ["wp", "home"], "sysid": 0, "wifi": {"ssid": "", "pass": ""}, "tcp": {"host": "", "port": 5760},
 "order": ["fc", "usb", "net"], "off": [], "screens": [
  {"chip": "ili9341", "w": 240, "h": 320, "rot": 1, "flipH": false, "flipV": false, "layout": "fighter",
   "invert": false, "swapRB": false, "mhz": 40, "dx": 0, "dy": 0, "noCs": false}],
 "hud": {"chip": "st7789", "w": 240, "h": 240, "flipV": true, "layout": "fighterHud"}}
```

`hud` is optional and takes the same keys as a screen. `w` and `h` are the upright size; `rot` counts the quarter turns clockwise the module is mounted at, seen
from the front; the picture stays upright. `flipH` and `flipV` mirror the picture for a combiner glass.
