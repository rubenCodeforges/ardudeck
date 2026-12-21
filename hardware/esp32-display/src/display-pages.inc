#pragma once

// The pages come from the desktop preview: tools/make-pages.py bakes its art, scene-binders.inc moves it.
#include "scene.h"
#include "scene-binders.inc"

static float homeDistanceMeters(const Telemetry &t) {
  const float lat1 = t.latitude * DEG_TO_RAD;
  const float lat2 = t.homeLatitude * DEG_TO_RAD;
  const float dLat = lat2 - lat1;
  const float dLon = (t.homeLongitude - t.longitude) * DEG_TO_RAD;
  const float a = sinf(dLat * 0.5f) * sinf(dLat * 0.5f) +
                  cosf(lat1) * cosf(lat2) * sinf(dLon * 0.5f) * sinf(dLon * 0.5f);
  return 6371000.0f * 2.0f * atan2f(sqrtf(a), sqrtf(fmaxf(0.0f, 1.0f - a)));
}

static float homeBearingDeg(const Telemetry &t) {
  const float lat1 = t.latitude * DEG_TO_RAD;
  const float lat2 = t.homeLatitude * DEG_TO_RAD;
  const float dLon = (t.homeLongitude - t.longitude) * DEG_TO_RAD;
  const float y = sinf(dLon) * cosf(lat2);
  const float x = cosf(lat1) * sinf(lat2) - sinf(lat1) * cosf(lat2) * cosf(dLon);
  return fmodf(atan2f(y, x) * RAD_TO_DEG + 360.0f, 360.0f);
}

static const char *flightModeName(const Telemetry &t) {
  if (!t.hasFlightMode) return "NO MODE";
  const bool plane = t.vehicleType == MAV_TYPE_FIXED_WING ||
                     (t.vehicleType >= 19 && t.vehicleType <= 25);
  if (plane) {
    switch (t.customMode) {
      case 0: return "MANUAL"; case 1: return "CIRCLE"; case 2: return "STABILIZE";
      case 3: return "TRAINING"; case 4: return "ACRO"; case 5: return "FBWA";
      case 6: return "FBWB"; case 7: return "CRUISE"; case 8: return "AUTOTUNE";
      case 10: return "AUTO"; case 11: return "RTL"; case 12: return "LOITER";
      case 13: return "TAKEOFF"; case 14: return "AVOID ADSB"; case 15: return "GUIDED";
      case 16: return "INIT"; case 17: return "QSTABILIZE"; case 18: return "QHOVER";
      case 19: return "QLOITER"; case 20: return "QLAND"; case 21: return "QRTL";
      case 22: return "QAUTO"; case 23: return "QACRO"; case 24: return "THERMAL";
      case 25: return "QLAND"; default: return "UNKNOWN";
    }
  }
  switch (t.customMode) {
    case 0: return "STABILIZE"; case 1: return "ACRO"; case 2: return "ALT HOLD";
    case 3: return "AUTO"; case 4: return "GUIDED"; case 5: return "LOITER";
    case 6: return "RTL"; case 7: return "CIRCLE"; case 9: return "LAND";
    case 13: return "SPORT"; case 16: return "POSHOLD"; case 17: return "BRAKE";
    case 18: return "THROW"; case 20: return "FOLLOW"; case 21: return "ZIGZAG";
    case 22: return "SYSTEM ID"; case 23: return "AUTOROTATE"; case 24: return "AUTO RTL";
    default: return "UNKNOWN";
  }
}

static PageData livePageData(const Telemetry &t) {
  PageData d{};
  const uint32_t now = millis();
  d.live = true; d.armed = t.armed; d.roll = t.roll; d.pitch = t.pitch; d.hdg = t.heading; d.spd = t.speed; d.climb = t.climb;
  d.rel = t.relativeAlt; d.alt = t.alt; d.fix = t.fix; d.sats = t.sats; d.hdop = t.hdop; d.hasGps2 = t.hasGps2; d.fix2 = t.gps2Fix; d.sats2 = t.gps2Sats;
  d.hasHome = t.hasHome && t.hasPosition;
  if (d.hasHome) { d.homeDist = homeDistanceMeters(t); d.homeBrg = homeBearingDeg(t); }
  d.windSpd = t.windSpeed; d.windDir = t.windDirection; d.mode = flightModeName(t);
  d.hasRssi = t.rcChannelCount && t.rcRssi > 0 && t.rcRssi < 255;
  d.rssi = d.hasRssi ? roundf(t.rcRssi / 254.0f * 100.0f) : 0;
  d.hasHb = t.lastHeartbeatMs != 0; d.hbMs = now - t.lastHeartbeatMs;
  d.hasEkf = t.hasEkf;
  d.ekf[0] = t.ekfVelocity; d.ekf[1] = t.ekfPosHoriz; d.ekf[2] = t.ekfPosVert; d.ekf[3] = t.ekfCompass; d.ekf[4] = t.ekfTerrain;
  d.missionCur = t.missionCurrent; d.missionTotal = t.missionTotal; d.hasWp = t.hasNav; d.wpDist = t.wpDistance; d.wpBrg = t.targetBearing; d.xtrack = t.crossTrackError;
  d.flightS = t.flightSeconds; d.photos = t.photoCount; d.camera = t.lastCameraMs && now - t.lastCameraMs < 10000;
  d.message = t.latestMessage; d.sev = t.messageSeverity;
  d.hasRange = t.hasRange; d.rangeD = t.rangeDistance; d.rangeMin = t.rangeMin; d.rangeMax = t.rangeMax;
  d.hasProx = t.hasProximity;
  for (int i = 0; i < 8; ++i) d.prox[i] = t.proximityCm[i] == UINT16_MAX ? -1 : t.proximityCm[i];
  d.hasSteer = t.hasServo && t.steerPwm >= 800 && t.steerPwm <= 2200; d.steer = (t.steerPwm - 1500.0f) / 5.0f;
  d.thr = t.hasServo && t.throttlePwm >= 800 && t.throttlePwm <= 2200 ? (t.throttlePwm - 1500.0f) / 5.0f : 0;
  // The first pack is the primary one; the next two fill the outer rings of the battery page.
  d.batt = t.batt; d.volt = t.volts; d.packs = 0; d.packShown = 1; d.otherPack[0] = d.otherPack[1] = -1;
  for (int i = 0; i < 9; ++i) {
    if (!t.batteryPackHas[i]) continue;
    const float left = t.batteryPackHasRemaining[i] ? t.batteryPackRemaining[i] : 0;
    if (d.packs == 0) { d.packShown = i + 1; d.batt = t.batteryPackHasRemaining[i] ? left : t.batt; if (t.batteryPackVolts[i] > 0) d.volt = t.batteryPackVolts[i]; }
    else if (d.packs <= 2) d.otherPack[d.packs - 1] = left;
    ++d.packs;
  }
  if (!d.packs) d.packs = 1;
  return d;
}

/** Glides the moving values toward the newest telemetry with the preview's 120 ms time constant. */
static void easePageData(PageData &shown, const PageData &to) {
  static uint32_t last = 0;
  const uint32_t now = millis();
  const float k = last ? 1 - expf(-(float)(now - last) / 120.0f) : 1;
  last = now;
  const PageData from = shown;
  shown = to;
  const auto glide = [&](float PageData::*f, bool angle) {
    const float a = from.*f, b = to.*f;
    if (!isfinite(a) || !isfinite(b)) return;
    float delta = b - a;
    if (angle) { delta = fmodf(delta, 360.0f); delta = fmodf(delta + 540.0f, 360.0f) - 180.0f; }
    const float v = a + delta * k;
    shown.*f = angle ? fmodf(v + 360.0f, 360.0f) : v;
  };
  for (float PageData::*f : {&PageData::roll, &PageData::pitch, &PageData::spd, &PageData::climb, &PageData::rel, &PageData::alt, &PageData::windSpd,
                             &PageData::xtrack, &PageData::steer, &PageData::thr}) glide(f, false);
  for (float PageData::*f : {&PageData::hdg, &PageData::homeBrg, &PageData::windDir, &PageData::wpBrg}) glide(f, true);
}

#if portNUM_PROCESSORS > 1
// The second core draws the lower half of every band.
static struct { scene::Target target; uint8_t page; TaskHandle_t task; SemaphoreHandle_t done; } pageHelper;
static void pageHelperLoop(void *) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    scene::drawPage(pageHelper.target, pageHelper.page);
    xSemaphoreGive(pageHelper.done);
  }
}
static void startPageHelper() {
  pageHelper.done = xSemaphoreCreateBinary();
  if (!pageHelper.done || xTaskCreatePinnedToCore(pageHelperLoop, "pages", 6144, nullptr, 2, &pageHelper.task, 1 - xPortGetCoreID()) != pdPASS) pageHelper.task = nullptr;
}
#else
static void startPageHelper() {}
#endif

/** Draws one band. A frame starts with its top band, which is where the values are taken over. */
static void drawPage(const scene::Target &target, uint8_t page, const PageData &d) {
  if (!target.px || page >= binders::PAGE_COUNT) return;
  if (target.top == 0) bindPage(page, d);
  memset(target.px, 0, target.w * target.h * 2);
#if portNUM_PROCESSORS > 1
  if (pageHelper.task) {
    scene::Target upper = target;
    upper.h = target.h / 2;
    pageHelper.target = {target.px + upper.h * target.w, target.w, target.h - upper.h, target.top + upper.h, &scene::scratch[1]};
    pageHelper.page = page;
    xTaskNotifyGive(pageHelper.task);
    scene::drawPage(upper, page);
    xSemaphoreTake(pageHelper.done, portMAX_DELAY);
    return;
  }
#endif
  scene::drawPage(target, page);
}
