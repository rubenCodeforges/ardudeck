# ArduDeck MAVLink Bridge

Passes MAVLink between a flight controller's serial port and ground stations on Wi-Fi. Runs on an ESP32, ESP32-S2,
ESP32-S3, ESP32-C3 or ESP32-C6. ArduDeck flashes it from Companion, template "ESP32 MAVLink Bridge".

## Connect

1. Wire RX to the flight controller's TX, TX to its RX, and GND. 3.3 V signals only. Set that port to MAVLink 2.
   The bridge finds the baud rate by itself and remembers it.
2. Join the Wi-Fi `ArduDeck-Bridge-XXXX`, password `ardudeck`.
3. Connect over UDP 14550 or TCP `192.168.4.1:5760`. Up to 4 ground stations of each kind.
4. Open `http://192.168.4.1` (or `http://ardudeck-bridge.local`) for status and settings. Set your own password there:
   anyone nearby who knows the factory one can control the vehicle.

It can also join an existing network. If that fails for 20 seconds it opens its own one as well.

## Cockpit displays

FPV Cockpit boards (`../esp32-cockpit`) get the telemetry too, up to 4, over ESP-NOW: no network, no password. Both sides remember each
other. Pairing is open for 5 minutes after a start while no cockpit is paired, and for 2 minutes after "Pair a cockpit board". A new
pair only forms close by (-70 dBm).

- The radio link is not encrypted. A cockpit gets only the messages it draws and can only ask for parameters, the mission and
  message rates; the bridge drops everything else it sends.
- Cockpits can also join the bridge's Wi-Fi, which takes up one of its 6 places. They are listed, but not paired.
- Simulator: MAVLink sent to UDP 14552 is passed on to the cockpits only, and only while no flight controller is heard. What the
  cockpits ask goes back to the sender.
- `stats` and `/api/state` have `cockpits` (`id`, `name`, `via` espnow or wifi, `live`, `rssi`), `pairing` (seconds left) and `sim`.
  `POST /api/cockpits` with `{"pair": true}` opens pairing, with `{"remove": "AA:BB:CC:DD:EE:FF"}` removes one. No restart.

## Pins

| Chip | RX | TX | LED | Screen SCK | MOSI | CS | DC | RST | Button |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ESP32 | 16 | 17 | 2 | 18 | 23 | 15 | 2 | 4 | 0 |
| ESP32-S2 | 18 | 17 | 15 | 7 | 11 | 12 | 9 | 5 | 0 |
| ESP32-S3 | 5 | 6 | 21 | 7 | 9 | 2 | 3 | 4 | 0 |
| ESP32-C3 | 0 | 1 | 8 | 4 | 6 | 7 | 5 | 3 | 9 |
| ESP32-C6 | 20 | 21 | none | 6 | 7 | 10 | 0 | 1 | 9 |

RX, TX and LED can be changed on the settings page.

- LED: fast blink, nothing from the flight controller. Slow blink, flight controller but no ground station. On, both.
  On the ESP32 the LED sits on the screen's DC pin, so it stays off while the screen is switched on.
- Button (BOOT) held for 5 seconds: back to factory settings.
- Screen, optional: a round GC9A01 wired like an ArduDeck instrument display shows the state, network and address. Off
  at first: switch it on on the settings page, or with `POST /api/settings` and `{"ardudeck": {"screen": true}}`.

## API

The bridge answers DroneBridge for ESP32's REST API with the same JSON, so ArduDeck's DroneBridge tab manages it:
`GET /api/system/info`, `/api/system/stats`, `/api/system/clients`, `GET` and `POST /api/settings`,
`POST /api/settings/clients/udp`, `DELETE /api/settings/clients/clear_udp`. Differences:

- `info` has `firmware: "ardudeck-bridge"`; `stats` has `vehicle` (live, sysid, baud, baud_found).
- `wifi_pass` is always empty when read; empty when saved keeps the current one.
- Values this bridge cannot change (serial protocol, ESP-NOW modes, fixed IP) are refused with a reason, not ignored.
- `settings.ardudeck` holds the bridge's own settings. Posted alone, only those are saved.
- One UDP client can be set by hand; a new one replaces it.

POST needs `Content-Type: application/json`. The bridge's own page uses `/api/state` and `/api/settings`.

## USB

115200 baud. `#AD HELLO` on its own line returns `#AD {json}`: `fw` ("ardudeck-bridge"), `ver`, `chip`, `mac`, `name` (its own Wi-Fi network),
`screens` (`chip`, `w`, `h`, `shows`; empty while the status screen is off), `screen` (true while it is on), `live` (fc, sim, none), `ip`, `ssid` (the network it opens or joined) and `cockpits` (connected now).
No password is in it. `fw` to `screens` are the same in ArduDeck's display and cockpit boards.

## Build

`pio run` builds all chips but the C6 and writes the merged images to `images/`. The C6 needs Arduino 3, which only the
community's continuation of the PlatformIO platform has. Build it with its own tool folder, so it does not replace the
tools of the other chips: `PLATFORMIO_CORE_DIR=~/.platformio-c6 pio run -e esp32c6`. They are tracked in git because ArduDeck
ships them, so build before you commit a change here. The screen uses the fonts in `../esp32-display/include`.
