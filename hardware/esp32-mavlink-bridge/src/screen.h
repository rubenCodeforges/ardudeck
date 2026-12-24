#pragma once

/** Round GC9A01 screen, wired like ArduDeck's instrument display. Optional: with no panel connected nothing changes. */
void startScreen();
/** Sends at most one strip per call, so telemetry never waits for a whole picture. */
void pollScreen();
/** The screen owns these pins while it is on. An LED on the same pin stays dark meanwhile. */
bool screenPin(int pin);
