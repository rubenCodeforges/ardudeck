# ArduDeck display firmware protocol

This is the canonical command contract for the current display firmware. Desktop
clients should use these exact command names and JSON keys.

## Transports

- USB UART0 at 115200 baud carries raw vehicle MAVLink and ArduDeck text lines.
  Send a command at a line boundary, for example `\n#AD HELLO\n`. The parser
  accepts the first command after USB opens and later commands after newlines;
  non-command bytes continue to the MAVLink parser. Replies use the same UART.
- UDP configuration packets use port 14560, one per packet. Replies return to
  the sender. Only `#AD HELLO` (answered without `cfg`) and `#AD NONCE` are
  taken as plain text; anything else replies `#AD ERR sealed`.

## Commands over Wi-Fi

1. Over USB, `#AD KEY <64 hex digits>` offers a key. A board without one stores
   it; the reply `#AD {"key":"..."}` is the key it uses. `keyId` in HELLO is
   the first 8 bytes of the key's SHA-256, empty while there is none. Erasing
   the flash removes the key.
2. `#AD NONCE` replies `#AD {"nonce":"<32 hex digits>","mac":"..."}`. The nonce
   is good for one command within 5 seconds.
3. Send `#AD BOX ` followed by raw bytes: a random IV (12), the tag (16) and the
   AES-256-GCM ciphertext of the whole `#AD ...` line, with the 16 nonce bytes
   as additional data.

## Commands

- `#AD HELLO` returns `#AD {json}` with `fw`, `ver`, `chip`, `mac`, `name`,
  `screens` (`chip`, `w`, `h`, `shows` = the chosen pages), `wifi`, `live`, `pages`, `pageModes` and `cfg`; `ip` is present when connected
  and `page` (the page on screen) while a page is shown. The saved Wi-Fi
  password is omitted from `cfg`.
- `#AD SHOW <page>` shows one page for 15 seconds and replies `#AD OK`.
- `#AD SET {json}` merges the supplied keys into saved config and stores it in
  NVS. Omitted keys keep their previous value. Success replies `#AD OK`.
- `#AD IDENTIFY` flashes the screen and replies `#AD OK`.
- `#AD ALERT {"word":"battery","detail":"Test"}` shows an alert. Empty
  `word` clears it. Success replies `#AD OK`.
- `#AD COLOUR_TEST` draws red, green, blue, then white swatches, about 700 ms
  each. It replies `#AD OK` only after the full test has run.
- `#AD SCAN_WIFI` scans Wi-Fi from the display board and returns
  `#AD {"networks":[{"ssid":"PilotNet","rssi":-51,"channel":6,"secured":true}]}`.
  The list contains up to the 12 strongest visible networks on channels 1-13
  (2.4 GHz). Empty/hidden SSIDs are omitted. Each item has exactly `ssid`,
  `rssi`, `channel` and `secured`.

## Messages the board sends by itself

- `#AD PAGE <id>` each time another page comes on screen, `#AD PAGE none` for
  the start screen, Identify and the no-telemetry screen. USB only, and only
  after the first `#AD HELLO` over USB. It is not a reply to a command.

Invalid commands or values reply `#AD ERR reason`. `HELLO` and `SCAN_WIFI`
return their JSON payload instead of a separate `#AD OK` line.
