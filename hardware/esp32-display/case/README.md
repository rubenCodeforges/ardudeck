# 3D printed case

A printable case for the ArduDeck ESP32 display with the 1.28 in round GC9A01 screen.

**STL files coming soon.** The case is designed but not print-tested yet. The files are added here
once a printed one has been checked. Sizes and parts below can still change until then.

## Versions

Pick the one for your board, then one of the two mounts. No screws are visible from the front.

| Board | Wiring | Depth behind the panel |
| --- | --- | ---: |
| ESP32-DevKitC 38-pin | Pin headers with jumper wires, or soldered | 75.4 mm |
| ESP32-C3 SuperMini | Soldered wires | 35.9 mm |
| Seeed XIAO ESP32-S3 | Soldered wires | 35.9 mm |

| Mount | For |
| --- | --- |
| 57 mm aviation | A standard 2 1/4 in instrument hole, four M4 screws from behind |
| Panel | A round bezel with a clamp ring behind the panel, 1.5 to 25 mm thick |

## Parts to print

| Part | DevKitC | C3 SuperMini | XIAO S3 | Side on the bed |
| --- | :---: | :---: | :---: | --- |
| Display retainer ring | 1 | 1 | 1 | Flat rear face |
| Rear end cap | 1 | 1 | 1 | Outer rear face |
| DevKitC rear barrel (71 mm) | 1 | | | Front flange |
| DevKitC sled | 1 | | | Flat bottom |
| Compact rear barrel (31.5 mm) | | 1 | 1 | Front flange |
| Compact sled | | 1 | 1 | Flat bottom |

Plus the parts for your mount:

| Mount | Part | Side on the bed |
| --- | --- | --- |
| 57 mm aviation | Aviation 57 mm bezel | Front face |
| Panel | Panel round bezel | Front face |
| Panel | Panel clamp ring | Flat rear face |

## Page button

The current case has no hole for a push button. To change pages with one, drill a hole for your button
in the rear end cap and wire it between the page pin and GND:

| Board | Page pin |
| --- | --- |
| ESP32-DevKitC 38-pin | GPIO 0, the same pin as the BOOT button on the board, which the closed case covers |
| ESP32-C3 SuperMini | GPIO 10 |
| Seeed XIAO ESP32-S3 | D0 (GPIO 1) |

A switch on the RC radio turns pages too and needs no button, with display firmware that supports it.

## Print settings

| Setting | Value |
| --- | --- |
| Material | PETG. ASA for direct sun, PLA only indoors |
| Nozzle | 0.4 mm |
| Layer height | 0.2 mm |
| Walls | 4 |
| Infill | 15 to 25 %, gyroid |
| Supports | None |

## Screws and inserts

| Where | Screws | Brass heat-set inserts |
| --- | --- | --- |
| Case, both mounts | 8x M2.5 x 8 mm | 8x M2.5 x 4 mm |
| 57 mm aviation mount | 4x M4, panel thickness + 4 mm long | 4x M4 x 4 mm |
| Panel mount | 1x M2.5 x 12 mm | 1x M2.5 x 4 mm |

## Electronics

The case holds the board, the 1.28 in GC9A01 screen and an optional SN65HVD230 CAN transceiver for
DroneCAN. Wire them as in the [pin maps](../README.md#board-targets-and-pin-maps).
