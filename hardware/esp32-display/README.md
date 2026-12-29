# ArduDeck ESP32 instrument

GC9A01 240x240 instrument firmware for an ESP32 DevKit. The seven existing
instrument pages now read MAVLink telemetry instead of synthetic values when
a source is live. With no telemetry, they rotate in demo mode and show a
`NO DATA / DEMO` badge.

## Inputs

- Wi-Fi MAVLink UDP listener on port 14550.
- Optional MAVLink TCP client, configured with `sitl.host` and `sitl.port`.
- MAVLink bytes on the ESP32 UART0 USB serial bridge at 115200 baud.
- DroneCAN v0 through an external CAN transceiver at 500 kbit/s. The default
  local node ID is 125 and can be overridden in `secrets.json`. Pins depend on
  the PlatformIO environment; see the board pin maps below.

## Board targets and pin maps

All maps are MCU GPIO numbers. Connect MCU TWAI TX to the transceiver TXD and
MCU TWAI RX to RXD. An external CAN transceiver is required.

| PlatformIO environment | Board | GC9A01 SCK | MOSI | CS | DC | RST | TWAI TX | TWAI RX | Page button |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `esp32dev` | ESP32 DevKit | 18 | 23 | 15 | 2 | 4 | 21 | 22 | 0 |
| `c3-supermini` | ESP32-C3 SuperMini | 4 | 6 | 7 | 5 | 3 | 1 | 0 | 10 |
| `xiao-s3` | Seeed XIAO ESP32-S3 | 7 (D8) | 9 (D10) | 2 (D1) | 3 (D2) | 4 (D3) | 5 (D4) | 6 (D5) | 1 (D0) |

The C3 target uses built-in USB Serial/JTAG CDC on GPIO18/19; those pins are
not reused for the display or TWAI. The C3 is single-core by design. The XIAO
target also uses native USB CDC and leaves its USB pins free.

Build a board-specific combined flash image with `pio run -e <environment>`.
The output names are `dist/ardudeck-display-esp32.bin`,
`dist/ardudeck-display-c3-supermini.bin`, and
`dist/ardudeck-display-xiao-s3.bin` respectively.

When inputs overlap, the active source priority is DroneCAN, USB serial, then
network. A source is considered stale after 1.2 seconds without a telemetry
message. The display sends no MAVLink or vehicle-control commands. On
DroneCAN it publishes its normal NodeStatus heartbeat and requests GetNodeInfo
once per discovered node. Telemetry inputs include tunnelled MAVLink, GNSS
Fix2, BatteryInfo, and ESC Status.

## Desktop configuration protocol

UART0 (the USB serial connection) accepts configuration text alongside
MAVLink at 115200 baud. Send each command as a line after a newline, for
example `\n#AD HELLO\n`. The parser consumes a command only at that line
boundary while the MAVLink parser is outside a frame; other bytes continue to
the MAVLink parser. Replies use the same transport.

The same commands are accepted on UDP port 14560, sealed with a key that only
USB hands out (see PROTOCOL.md). `HELLO`
returns device identity, current IP and active input, plus saved configuration
(the Wi-Fi password is redacted). `SET` merges supplied keys into the stored
configuration and saves it in NVS, so omitted keys remain unchanged. `IDENTIFY`
flashes the screen, and `ALERT` drives or clears a test alert. `COLOUR_TEST`
pushes red, green, blue and white swatches to the screen, then replies `#AD OK`.
`SCAN_WIFI` returns the strongest 12 visible networks on channels 1-13, with
SSID, RSSI, channel and whether each network is secured.

```text
#AD HELLO
#AD SET {"name":"Cockpit","sysid":1,"order":["can","usb","net"],"off":[],"pages":["attitude","heading","speed","altitude","vsi","battery","gps"],"page":"auto","alerts":{"battery":true,"failsafe":true,"ekf":true,"fence":true,"critical":true,"terrain":false,"wrongVehicle":true},"screen":{"board":"GC9A01","rot":0,"swapRB":false,"spi":27}}
#AD IDENTIFY
#AD COLOUR_TEST
#AD SCAN_WIFI
#AD ALERT {"word":"battery","detail":"Test alert"}
#AD ALERT {"word":"","detail":""}
```

Successful commands reply `#AD OK`; invalid commands reply `#AD ERR reason`.
The configured SPI rate is applied to subsequent TFT transfers without a
restart. `swapRB` changes the GC9A01 RGB/BGR order independently of SPI byte
endianness.

At boot, the background colour in the logo bitmap is keyed to the display face.
The logo and Wi-Fi status are drawn into the frame sprite. The screen is pushed
only at boot or when the Wi-Fi state or SSID changes. The host
preview is `test/boot-screen-preview.png`, regenerated with
`python3 test/render-boot-preview.py`.

## Local configuration

Create the ignored `secrets.json` beside `platformio.ini`:

```json
{
  "wifi": { "ssid": "your-network", "password": "your-password" },
  "sitl": { "host": "192.168.1.20", "port": 5763 },
  "dronecan": { "node_id": 125 }
}
```

The PlatformIO pre-build script generates the credentials header under `.pio`;
the credentials are not written into tracked source files. Leave `sitl.host`
empty to use the UDP listener only.
