// The desktop preview's binders (instrument-displays/depth/binders/*.ts), one to one. A change there
// needs the same change here; art changes only need tools/make-pages.py.

/** Same fields and units as the preview's DepthData. NAN and negative counts mean "not known". */
struct PageData {
  bool live, armed, hasGps2, hasHome, hasEkf, hasWp, hasRange, hasProx, hasSteer, hasRssi, hasHb, camera;
  float roll, pitch, hdg, spd, climb, rel, alt, batt, volt, hdop, homeDist, homeBrg, windSpd, windDir, rssi, hbMs;
  float wpDist, wpBrg, xtrack, steer, thr, rangeD, rangeMin, rangeMax;
  float ekf[5], prox[8];
  int fix, sats, fix2, sats2, missionCur, missionTotal, photos, sev, packs, packShown;
  uint32_t flightS;
  float otherPack[2];  // remaining % of the two outer battery rings, negative when there is no such pack
  const char *mode, *message;
};

namespace binders {
using namespace scene;
static constexpr uint32_t BZ_GREEN = 0x1e8040, BZ_AMBER = 0xa07319, BZ_RED = 0x962526;
static constexpr uint32_t C_GREEN = 0x22c55e, C_AMBER = 0xf59e0b, C_RED = 0xef4444;
static constexpr uint32_t L_GREEN = 0x34d399, L_AMBER = 0xfbbf24, L_RED = 0xf87171;

static inline float clampV(float v, float lo, float hi) { return !(v > lo) ? lo : v > hi ? hi : v; }
static inline float wrap360(float v) { v = fmodf(v, 360.0f); return v < 0 ? v + 360 : v; }
static inline int roundI(float v) { return v > -1e8f && v < 1e8f ? (int)floorf(v + 0.5f) : 0; }
static inline int pad3(float v) { return roundI(wrap360(v)) % 360; }
static inline void polar(float r, float a, float &x, float &y) { x = 120 + sinf(a * 0.01745329252f) * r; y = 120 - cosf(a * 0.01745329252f) * r; }

static void attitude(const PageData &d) {
  namespace k = baked::attitude;
  rotate(k::roll_, -clampV(d.roll, -180, 180));
  translate(k::pitch_, 0, clampV(d.pitch, -40, 40) * 3);
  const int p = roundI(d.pitch);
  text(k::pitch_value_, "%s%d°", p < 0 ? "−" : "", p < 0 ? -p : p);
}
static void heading(const PageData &d) {
  namespace k = baked::heading;
  rotate(k::card_, 238 - wrap360(d.hdg));
  rotate(k::bug_, wrap360(d.wpBrg - d.hdg));
  show(k::bug_mark_, d.hasWp);
  text(k::value_, "%03d", pad3(d.hdg));
}
static void speed(const PageData &d) {
  namespace k = baked::speed;
  rotate(k::needle_, (clampV(d.spd, 2, 28) - 17.4f) * 9.66f);
  text(k::value_, "%.1f", d.spd);
}
static void altitude(const PageData &d) {
  namespace k = baked::altitude;
  const float a = wrap360(d.rel * 3.6f);
  rotate(k::pointer_, a - 72);
  if (d.rel < 0) arc(k::arc_, fmaxf(a, 0.1f), 360); else arc(k::arc_, 0, fminf(a, 359.9f));
  show(k::arc_, d.rel < 0 ? a <= 359.5f : a >= 0.5f);
  text(k::value_, "%d", roundI(d.rel));
  text(k::msl_, "MSL %d", roundI(d.alt));
}
static void vsi(const PageData &d) {
  namespace k = baked::vsi;
  const float v = clampV(d.climb, -10, 10), a = 270 + v * 13.5f;
  const bool down = d.climb < -0.05f;
  rotate(k::needle_, (v - 2.4f) * 13.5f);
  if (down) arc(k::arc_, a, 270); else arc(k::arc_, 270, a);
  stroke(k::arc_, down ? C_AMBER : C_GREEN); stroke(k::accent_, down ? C_AMBER : C_GREEN);
  fill(k::needle_tip_, down ? C_AMBER : L_GREEN); fill(k::value_, down ? C_AMBER : L_GREEN);
  text(k::value_, "%c%.*f", d.climb >= 0 ? '+' : '-', fabsf(d.climb) < 9.95f ? 1 : 0, fabsf(d.climb));
}
static void batteryPack(const PageData &d) {
  namespace k = baked::battery_pack;
  const float pct = clampV(d.batt, 0, 100), end = -145 + 2.9f * pct;
  const uint32_t value = pct > 40 ? C_GREEN : pct > 20 ? C_AMBER : C_RED;
  arc(k::fill_, -145, end); stroke(k::fill_, value);
  float x, y; polar(77, end, x, y);
  center(k::knob_, x, y); stroke(k::knob_, value);
  text(k::pct_, "%d%%", roundI(pct)); fill(k::pct_, value);
  fill(k::label_, pct > 40 ? L_GREEN : pct > 20 ? L_AMBER : L_RED);
  text(k::volt_, "%.1f V", d.volt);
  stroke(k::bezel_, pct > 40 ? BZ_GREEN : pct > 20 ? BZ_AMBER : BZ_RED);
  if (!d.live) return;
  // The preview's outer rings and pack names are sample art; with a vehicle they show its real packs.
  const uint8_t rings[2] = {k::r1_, k::r2_}, tracks[2] = {k::t1_, k::t2_};
  for (int i = 0; i < 2; ++i) {
    const bool on = d.otherPack[i] >= 0;
    show(tracks[i], on); show(rings[i], on && d.otherPack[i] > 0);
    if (on) arc(rings[i], -145, -145 + 2.9f * clampV(d.otherPack[i], 0, 100));
  }
  text(k::label_, "PACK %d", d.packShown);
  text(k::packs_, d.packs == 1 ? "%d PACK" : "%d PACKS", d.packs);
}
static void gps(const PageData &d) {
  namespace k = baked::gps;
  static_assert(k::glow17_ == 34 && k::seg17_ == 35 && k::seg18_ == 36, "gps segment keys moved");
  struct S { const char *word; uint32_t text, glow, bezel; };
  static const char *const good[4] = {"3D FIX", "DGPS", "RTK FLOAT", "RTK FIXED"};
  const S s = d.fix <= 1 ? S{"NO FIX", L_RED, C_RED, BZ_RED} : d.fix == 2 ? S{"2D FIX", L_AMBER, C_AMBER, BZ_AMBER}
                         : S{good[(d.fix < 6 ? d.fix : 6) - 3], L_GREEN, C_GREEN, BZ_GREEN};
  for (int i = 0; i < 24; ++i) {
    const bool lit = i < d.sats;
    stroke(i < 18 ? i * 2 + 1 : i + 18, lit ? s.text : 0x1b2434);
    if (i < 18) { stroke(i * 2, s.glow); show(i * 2, lit); }
  }
  text(k::sats_, "%d", d.sats); text(k::fix_, "%s", s.word); fill(k::fix_, s.text);
  text(k::hdop_, "HDOP %.1f", d.hdop); stroke(k::bezel_, s.bezel);
}
static void home(const PageData &d) {
  namespace k = baked::home;
  rotate(k::arrow_, wrap360(d.homeBrg)); show(k::arrow_, d.hasHome);
  if (!d.hasHome) { text(k::dist_, "-- m"); text(k::brg_, "BRG ---°"); return; }
  if (d.homeDist < 10000) text(k::dist_, "%d m", roundI(d.homeDist)); else text(k::dist_, "%.1f km", d.homeDist / 1000);
  text(k::brg_, "BRG %03d°", pad3(d.homeBrg));
}
static void wind(const PageData &d) {
  namespace k = baked::wind;
  rotate(k::arrow_, wrap360(d.windDir)); text(k::value_, "%.1f", d.windSpd); text(k::from_, "FROM %03d°", pad3(d.windDir));
}
static bool oneOf(const char *m, const char *const *list) { for (; *list; ++list) if (!strcmp(m, *list)) return true; return false; }
static uint32_t faded(uint32_t c, float a) {
  const int bg[3] = {0x0a, 0x0c, 0x11}; uint32_t out = 0;
  for (int i = 0; i < 3; ++i) out = (out << 8) | (uint32_t)lroundf(bg[i] + ((int)((c >> (16 - 8 * i)) & 255) - bg[i]) * a);
  return out;
}
static void flightMode(const PageData &d) {
  namespace k = baked::flight_mode;
  static const char *const green[] = {"AUTO", "RTL", "LOITER", "QLOITER", "QAUTO", nullptr}, *const red[] = {"LAND", "QLAND", "QRTL", nullptr},
                    *const amber[] = {"GUIDED", "ALT HOLD", "FBWA", "FBWB", "QHOVER", "STABILIZE", nullptr};
  const char *m = d.mode && d.mode[0] ? d.mode : "--";
  uint32_t c = 0xbcc9dc, bz = 0x5a6376;
  if (oneOf(m, green)) { c = 0x28be5a; bz = BZ_GREEN; } else if (oneOf(m, red)) { c = 0xe13232; bz = BZ_RED; } else if (oneOf(m, amber)) { c = 0xf0aa1e; bz = BZ_AMBER; }
  if (c != 0x28be5a) { stroke(k::ring0_, faded(c, 0.15f)); stroke(k::ring1_, faded(c, 0.35f)); stroke(k::ring2_, c); stroke(k::ring3_, faded(c, 0.2f)); }
  stroke(k::bezel_, bz); text(k::mode_, "%s", m); fill(k::mode_, c);
  const int len = (int)strlen(m);
  fontSize(k::mode_, len <= 7 ? 40 : fmaxf(20, roundf(280.0f / len)));
  if (d.armed) return;
  text(k::armed_, "DISARMED"); fill(k::armed_, 0x8b9099); extent(k::pill_, 64, 112); fill(k::pill_, 0x15181e); stroke(k::pill_, 0x5a6376);
}
static void link(const PageData &d) {
  namespace k = baked::link;
  struct S { uint32_t arc, dot, bezel; int rank; };
  static const S G = {C_GREEN, L_GREEN, BZ_GREEN, 0}, A = {C_AMBER, L_AMBER, BZ_AMBER, 1}, R = {C_RED, L_RED, BZ_RED, 2};
  const float rssi = clampV(d.rssi, 0, 100), age = d.hasHb ? d.hbMs : 99999;
  const S &sig = !d.hasRssi || rssi >= 50 ? G : rssi >= 25 ? A : R, &hb = age >= 3000 ? R : age >= 1500 ? A : G;
  const float end = -145 + 2.9f * (d.hasRssi ? rssi : 0);
  arc(k::arc_, -145, end); stroke(k::arc_, sig.arc); show(k::arc_, d.hasRssi); show(k::knob_, d.hasRssi);
  float x, y; polar(103, end, x, y); center(k::knob_, x, y);
  if (d.hasRssi) text(k::rssi_, "%d%%", roundI(rssi)); else text(k::rssi_, "--");
  if (!d.hasHb) text(k::hb_, "-- ms"); else if (d.hbMs < 10000) text(k::hb_, "%d ms", roundI(d.hbMs)); else text(k::hb_, "%d s", roundI(d.hbMs / 1000));
  fill(k::hbDot_, hb.dot); fill(k::hbGlow_, hb.arc); stroke(k::hbLine_, hb.arc); stroke(k::bezel_, hb.rank >= sig.rank ? hb.bezel : sig.bezel);
}
static const char *const EKF_NAMES[5] = {"VELOCITY", "POSITION H", "POSITION V", "MAGNETIC", "TERRAIN"};
static int worstEkf(const PageData &d) { int w = 0; for (int i = 1; i < 5; ++i) if (d.ekf[i] > d.ekf[w]) w = i; return w; }
static void ekf(const PageData &d) {
  namespace k = baked::ekf;
  struct S { uint32_t bright, dark, bezel; };
  static const S G = {0x28be5a, 0x1a6e39, BZ_GREEN}, A = {0xf0aa1e, 0x886318, BZ_AMBER}, R = {0xe13232, 0x801c1c, BZ_RED}, O = {0x3a4252, 0x1d222c, 0x3a4252};
  static const uint8_t seg[5] = {k::seg0_, k::seg1_, k::seg2_, k::seg3_, k::seg4_}, dark[5] = {k::dark0_, k::dark1_, k::dark2_, k::dark3_, k::dark4_},
                       label[5] = {k::label0_, k::label1_, k::label2_, k::label3_, k::label4_};
  const auto state = [&](float v) -> const S & { return !d.hasEkf ? O : v >= 0.8f ? R : v >= 0.5f ? A : G; };
  for (int i = 0; i < 5; ++i) { const S &s = state(d.ekf[i]); fill(seg[i], s.bright); fill(dark[i], s.dark); fill(label[i], s.bright); }
  const S &s3 = state(d.ekf[3]);
  show(k::halo3_, &s3 == &A || &s3 == &R); stroke(k::halo3_, &s3 == &R ? 0x2c1313 : 0x2c2413);
  const int wi = worstEkf(d); const float worst = d.ekf[wi]; const S &s = state(worst);
  text(k::status_, !d.hasEkf ? "--" : worst >= 0.8f ? "BAD" : worst >= 0.5f ? "WARN" : "OK"); fill(k::status_, s.bright);
  text(k::detail_, "%s", d.hasEkf ? EKF_NAMES[wi] : "NO DATA"); fill(k::detail_, d.hasEkf ? s.bright : 0x8b9099);
  show(k::detail_, !d.hasEkf || worst >= 0.5f); stroke(k::bezel_, s.bezel);
}
static void mission(const PageData &d) {
  namespace k = baked::mission;
  const float f = d.missionTotal > 0 ? clampV((float)d.missionCur / d.missionTotal, 0, 1) : 0;
  arc(k::arc_, -135, -135 + 270 * f); rotate(k::knob_, 270 * (f - 7.0f / 22));
  if (d.missionTotal > 0) text(k::cur_, "%d", d.missionCur); else text(k::cur_, "--");
  if (!d.hasWp) text(k::sub_, "OF %d", d.missionTotal);
  else if (d.wpDist >= 10000) text(k::sub_, "OF %d · %.1f KM", d.missionTotal, d.wpDist / 1000);
  else text(k::sub_, "OF %d · %d M", d.missionTotal, roundI(d.wpDist));
}
static void flightData(const PageData &d) {
  namespace k = baked::flight_data;
  text(k::speed_, "%.1f m/s", d.spd);
  if (fabsf(d.rel) < 1000) text(k::alt_, "%d m", roundI(d.rel)); else text(k::alt_, "%.1f km", d.rel / 1000);
  text(k::hdg_, "HDG %03d°", pad3(d.hdg));
}
static void flightTimer(const PageData &d) {
  namespace k = baked::flight_timer;
  static_assert(k::tick0_ == 0 && k::tick59_ == 59, "timer tick keys moved");
  static uint32_t ramp[35]; static bool ready = false;
  if (!ready) {
    const Page &p = baked::PAGES[14];
    for (int i = p.first; i < p.first + p.count; ++i) if (baked::NODES[i].key < 35) ramp[baked::NODES[i].key] = baked::NODES[i].stroke;
    ready = true;
  }
  const uint32_t t = d.flightS; const int sec = t % 60;
  for (int i = 0; i < 60; ++i) stroke(i, i > sec ? 0x1d222c : ramp[sec == 0 ? 34 : roundI(i * 34.0f / sec)]);
  float x, y; polar(106.95f, sec * 6, x, y); center(k::knob_, x, y);
  if (t < 3600) text(k::time_, "%02u:%02d", (unsigned)(t / 60), sec); else text(k::time_, "%02u:%02u:%02d", (unsigned)(t / 3600), (unsigned)(t / 60 % 60), sec);
  fontSize(k::time_, t < 3600 ? 48 : 34); fill(k::time_, d.armed ? 0x28be5a : 0x8b9099);
  text(k::armed_, d.armed ? "ARMED" : "DISARMED"); text(k::batt_, "BATT %d%%", roundI(d.batt));
}
static void annunciator(const PageData &d) {
  namespace k = baked::annunciator;
  struct L { uint32_t arc; float glow; uint32_t label, big, bezel; int rank; };
  static const L OK = {C_GREEN, 0.14f, 0x94a3b8, L_GREEN, BZ_GREEN, 0}, WARN = {C_AMBER, 0.35f, L_AMBER, L_AMBER, BZ_AMBER, 1},
                 BAD = {C_RED, 0.35f, L_RED, L_RED, BZ_RED, 2}, OFF = {0x27344a, 0.14f, 0x94a3b8, 0x94a3b8, BZ_GREEN, -1};
  const float age = d.hasHb ? d.hbMs : 99999, worst = d.hasEkf ? d.ekf[worstEkf(d)] : 0; const int pct = roundI(d.batt);
  const L &lnk = age >= 3000 ? BAD : age >= 1500 ? WARN : OK, &gp = d.fix >= 3 ? OK : d.fix == 2 ? WARN : BAD, &bat = pct <= 15 ? BAD : pct <= 30 ? WARN : OK,
          &ek = !d.hasEkf ? OFF : worst >= 0.8f ? BAD : worst >= 0.5f ? WARN : OK, &arm = d.armed ? OK : OFF;
  const auto paint = [](uint8_t arcK, uint8_t glowK, uint8_t labelK, const L &l) { stroke(arcK, l.arc); stroke(glowK, l.arc); opacity(glowK, l.glow); fill(labelK, l.label); };
  paint(k::arc_lnk_, k::glow_lnk_, k::label_lnk_, lnk); paint(k::arc_gps_, k::glow_gps_, k::label_gps_, gp); paint(k::arc_bat_, k::glow_bat_, k::label_bat_, bat);
  paint(k::arc_ekf_, k::glow_ekf_, k::label_ekf_, ek); paint(k::arc_arm_, k::glow_arm_, k::label_arm_, arm);
  const L *all[4] = {&lnk, &gp, &bat, &ek}; int top = -1;
  for (int i = 0; i < 4; ++i) if (all[i]->rank > 0 && (top < 0 || all[i]->rank > all[top]->rank)) top = i;
  const L &lvl = top < 0 ? OK : *all[top];
  static const char *const titles[4] = {"LINK", "GPS", "BATT", "EKF"};
  text(k::title_, "%s", top < 0 ? "OK" : titles[top]); fill(k::title_, lvl.big); stroke(k::bezel_, lvl.bezel);
  if (top < 0) text(k::detail_, "ALL CLEAR");
  else if (top == 0) { if (d.hasHb) text(k::detail_, "HB %.1f s", age / 1000); else text(k::detail_, "LOST"); }
  else if (top == 1) text(k::detail_, d.fix == 2 ? "2D FIX" : "NO FIX");
  else if (top == 2) text(k::detail_, "%s %d%%", &bat == &BAD ? "CRIT" : "LOW", pct);
  else text(k::detail_, "%s", EKF_NAMES[worstEkf(d)]);
}
static void rtk(const PageData &d) {
  namespace k = baked::rtk;
  struct S { const char *word; uint32_t text, arc, bezel; };
  const auto state = [](int f) -> S {
    return f >= 6 ? S{"RTK", L_AMBER, C_AMBER, BZ_AMBER} : f == 5 ? S{"FLOAT", L_AMBER, C_AMBER, BZ_AMBER} : f == 4 ? S{"DGPS", L_GREEN, C_GREEN, BZ_GREEN}
         : f == 3 ? S{"3D", L_GREEN, C_GREEN, BZ_GREEN} : S{f == 2 ? "2D" : "NONE", L_RED, C_RED, BZ_RED};
  };
  const S a = state(d.fix), b = d.hasGps2 ? state(d.fix2) : S{"NONE", 0x94a3b8, 0x27344a, 0x3a4252};
  text(k::sats1_, "%d", d.sats); text(k::fix1_, "%s", a.word); fill(k::fix1_, a.text); stroke(k::arc1_, a.arc);
  if (d.hasGps2) text(k::sats2_, "%d", d.sats2); else text(k::sats2_, "--");
  text(k::fix2_, "%s", b.word); fill(k::fix2_, b.text); stroke(k::arc2_, b.arc);
  text(k::hdop_, "HDOP %.1f", d.hdop); stroke(k::bezel_, a.bezel);
}
static void messages(const PageData &d) {
  namespace k = baked::messages;
  static const char *const names[8] = {"EMERG", "ALERT", "CRIT", "ERROR", "WARN", "NOTICE", "INFO", "DEBUG"};
  struct S { uint32_t bright, mid, dark, pill, accent; };
  const S c = d.sev <= 3 ? S{0xe13232, 0x6b1d20, 0x351418, 0x3a1518, BZ_RED} : d.sev == 4 ? S{0xf0aa1e, 0x715317, 0x3a2a0c, 0x3a2c10, BZ_AMBER} : S{0x3b82f6, 0x1b3561, 0x111e33, 0x14243f, 0x2a59a6};
  stroke(k::arcBright_, c.bright); stroke(k::arcMid_, c.mid); stroke(k::arcDark_, c.dark); stroke(k::ring_, c.pill);
  fill(k::pill_, c.pill); stroke(k::accent_, c.accent); fill(k::sev_, c.bright); text(k::sev_, "%s", names[d.sev < 0 ? 0 : d.sev > 7 ? 7 : d.sev]);
  // Two lines of 15 characters, broken between words, the rest cut with an ellipsis.
  char flat[64]; int n = 0; bool gap = false;
  for (const char *s = d.message ? d.message : ""; *s && n < 62; ++s) {
    if (*s == ' ' || *s == '\t' || *s == '\n') { gap = n > 0; continue; }
    if (gap) flat[n++] = ' ';
    gap = false; flat[n++] = *s;
  }
  flat[n] = 0;
  if (!n) { text(k::line1_, "--"); text(k::line2_, "%s", ""); return; }
  int cut = n <= 15 ? n : 0;
  if (!cut) for (int i = 15; i > 0; --i) if (flat[i] == ' ') { cut = i; break; }
  const char *rest;
  if (cut) { rest = flat + cut; if (*rest == ' ') ++rest; } else { cut = 15; rest = flat + 15; }
  text(k::line1_, "%.*s", cut, flat);
  if (strlen(rest) > 15) text(k::line2_, "%.14s…", rest); else text(k::line2_, "%s", rest);
}
static float rangeAngle(float m) {
  static const float k[5][2] = {{0, 0}, {2, 54}, {5, 135}, {10, 205}, {20, 270}};
  const float v = clampV(m, 0, 20);
  for (int i = 1; i < 5; ++i) if (v <= k[i][0]) return k[i - 1][1] + (v - k[i - 1][0]) / (k[i][0] - k[i - 1][0]) * (k[i][1] - k[i - 1][1]);
  return 270;
}
static void rangefinder(const PageData &d) {
  namespace k = baked::rangefinder;
  show(k::pointer_, d.hasRange);
  if (!d.hasRange) { text(k::value_, "--"); fill(k::unit_, 0x94a3b8); return; }
  const float m = fminf(d.rangeMax, fmaxf(d.rangeMin, d.rangeD));
  rotate(k::pointer_, rangeAngle(m) - rangeAngle(3.2f)); text(k::value_, "%.*f", m >= 100 ? 0 : 1, m); fill(k::unit_, m < 1.5f ? L_RED : m < 4 ? L_AMBER : L_GREEN);
}
static void proximity(const PageData &d) {
  namespace k = baked::proximity;
  // Sector 5 has no bright segment in the art.
  static const uint8_t dim[8] = {k::dim0_, k::dim1_, k::dim2_, k::dim3_, k::dim4_, k::dim5_, k::dim6_, k::dim7_}, bright[8] = {k::br0_, k::br1_, k::br2_, k::br3_, k::br4_, 255, k::br6_, k::br7_};
  static const uint32_t dimC[3] = {0x6b1d20, 0x715317, 0x185c32}, brightC[3] = {0xe13232, 0xf0aa1e, 0x28be5a};
  const auto level = [](float cm) { return cm < 150 ? 0 : cm < 400 ? 1 : 2; };
  int near = -1;
  for (int i = 0; i < 8; ++i) {
    const bool seen = d.hasProx && d.prox[i] >= 0;
    if (seen && (near < 0 || d.prox[i] < d.prox[near])) near = i;
    fill(dim[i], seen ? dimC[level(d.prox[i])] : 0x1d222c);
    if (bright[i] != 255) { show(bright[i], seen); if (seen) fill(bright[i], brightC[level(d.prox[i])]); }
  }
  const bool alert = near >= 0 && level(d.prox[near]) == 0;
  show(k::near_, alert); if (alert) rotate(k::near_, near * 45 - 270);
  if (near < 0) text(k::value_, "-- M"); else text(k::value_, "%.1f M", d.prox[near] / 100);
  fill(k::value_, near < 0 ? 0x8b9099 : brightC[level(d.prox[near])]);
}
static void tilt(const PageData &d) {
  namespace k = baked::tilt;
  const int r = roundI(d.roll), p = roundI(d.pitch); const float a = fabsf(d.roll);
  const uint32_t light = a <= 20 ? L_GREEN : a <= 35 ? C_AMBER : C_RED, base = a <= 20 ? C_GREEN : a <= 35 ? C_AMBER : C_RED;
  rotate(k::roll_, clampV(d.roll, -45, 45), 120, 108);
  stroke(k::light_stroke_, light); fill(k::light_fill_, light); fill(k::value_, light); stroke(k::stroke_, base);
  if (r == 0) text(k::value_, "0°"); else text(k::value_, "%d° %c", r < 0 ? -r : r, r < 0 ? 'L' : 'R');
  text(k::pitch_, "PITCH %s%d°", p > 0 ? "+" : p < 0 ? "−" : "", p < 0 ? -p : p);
}
static void steer(const PageData &d) {
  namespace k = baked::steer;
  const float t = clampV(d.thr, -100, 100);
  show(k::thrArc_, fabsf(t) >= 0.5f);
  if (t >= 0) arc(k::thrArc_, 0, t * 0.55f); else arc(k::thrArc_, t * 0.55f, 0);
  text(k::thr_, "THR %c%d%%", t < 0 ? '-' : '+', roundI(fabsf(t)));
  show(k::steerArc_, d.hasSteer && fabsf(d.steer) >= 0.5f); show(k::pointer_, d.hasSteer);
  if (!d.hasSteer) { text(k::value_, "--"); fill(k::left_, 0x94a3b8); fill(k::right_, 0x94a3b8); return; }
  const float v = clampV(d.steer, -100, 100), a = 180 - v * 0.55f;
  if (v >= 0) arc(k::steerArc_, a, 180); else arc(k::steerArc_, 180, a);
  rotate(k::pointer_, a - (180 - 22 * 0.55f));
  const int n = roundI(fabsf(v));
  if (n == 0) text(k::value_, "0%%"); else text(k::value_, "%c %d%%", v > 0 ? 'R' : 'L', n);
  fill(k::left_, n > 0 && v < 0 ? 0x14b8a6 : 0x94a3b8); fill(k::right_, n > 0 && v > 0 ? 0x14b8a6 : 0x94a3b8);
}
static void xtrack(const PageData &d) {
  namespace k = baked::xtrack;
  show(k::bar_, d.hasWp);
  if (!d.hasWp) { text(k::value_, "-- m"); text(k::wp_, "WP -- m"); return; }
  translate(k::bar_, clampV(d.xtrack * 14, -60, 60) - 33.6f, 0);
  const float m = fabsf(d.xtrack); const char side = d.xtrack >= 0 ? 'R' : 'L';
  if (m >= 1000) text(k::value_, "%c %.1f km", side, m / 1000); else text(k::value_, "%c %.*f m", side, m >= 100 ? 0 : 1, m);
  if (d.wpDist >= 1000) text(k::wp_, "WP %.1f km", d.wpDist / 1000); else text(k::wp_, "WP %d m", roundI(d.wpDist));
}
static void survey(const PageData &d) {
  namespace k = baked::survey;
  const int pct = d.missionTotal > 0 ? roundI(clampV((float)d.missionCur / d.missionTotal, 0, 1) * 100) : 0;
  arc(k::arc_, -135, -135 + 2.7f * pct); rotate(k::trail_, 2.7f * (pct - 32));
  text(k::photos_, "%d", d.photos < 0 ? 0 : d.photos); text(k::done_, "%d%% DONE", pct);
  if (d.live && !d.camera) text(k::camera_, "CAMERA OFF");
}

// The FPV cockpit gauges (binders/cockpit.ts); dial ranges and angles are those of cockpit-scales.json.
// Needles are drawn at 12 o'clock, so every rotation is the dial angle itself.
struct Dial { float min, max, from, to, perMs; };
static const Dial WARBIRD_ASI = {0, 120, -140, 140, 2.23694f}, SIXPACK_ASI = {0, 80, 0, 320, 1.94384f}, JET_ASI = {0, 200, -140, 140, 1.94384f};
static const Dial POWER = {0, 100, -130, 130, 1}, FUEL = {0, 100, -110, 110, 1}, JET_PERCENT = {0, 100, -140, 140, 1};
static constexpr float FT_PER_M = 3.28084f, VSI_PER_MS = 1.9685f, VSI_MAX = 20, VSI_DEG = 8, LOW_FUEL = 20;

static inline float onDial(const Dial &s, float v) { return s.from + (clampV(v, s.min, s.max) - s.min) / (s.max - s.min) * (s.to - s.from); }
static inline float vsiAngle(float climb) { return -90 + clampV(climb * VSI_PER_MS, -VSI_MAX, VSI_MAX) * VSI_DEG; }
static void cockpitBall(const PageData &d, uint8_t rollKey, uint8_t pitchKey) {
  rotate(rollKey, -clampV(d.roll, -180, 180));
  translate(pitchKey, 0, clampV(d.pitch, -40, 40) * 3);
}
/** Long hand one turn per 1000 ft, short hand one turn per 10 000 ft. */
static void cockpitHands(const PageData &d, uint8_t hundreds, uint8_t thousands) {
  const float ft = d.rel * FT_PER_M;
  rotate(hundreds, wrap360(ft * 0.36f)); rotate(thousands, wrap360(ft * 0.036f));
}
/** Glass dials: an arc from the zero mark, a caret at its end and the number in the middle. */
static void glass(const Dial &s, float v, uint8_t arcKey, uint8_t caret) {
  const float a = onDial(s, v);
  rotate(caret, a); arc(arcKey, s.from, fmaxf(a, s.from + 0.1f)); show(arcKey, a > s.from + 0.5f);
}
static void warbirdAsi(const PageData &d) { rotate(baked::warbird_asi::needle_, onDial(WARBIRD_ASI, d.spd * WARBIRD_ASI.perMs)); }
static void warbirdAttitude(const PageData &d) { cockpitBall(d, baked::warbird_attitude::roll_, baked::warbird_attitude::pitch_); }
static void warbirdAltimeter(const PageData &d) { cockpitHands(d, baked::warbird_altimeter::hundreds_, baked::warbird_altimeter::thousands_); }
static void warbirdVsi(const PageData &d) { rotate(baked::warbird_vsi::needle_, vsiAngle(d.climb)); }
static void warbirdHeading(const PageData &d) { rotate(baked::warbird_heading::needle_, wrap360(d.hdg)); }
static void warbirdPower(const PageData &d) { rotate(baked::warbird_power::needle_, onDial(POWER, d.thr)); }
static void warbirdFuel(const PageData &d) { rotate(baked::warbird_fuel::needle_, onDial(FUEL, d.batt)); text(baked::warbird_fuel::volts_, "%.1f V", d.volt); }
static void sixpackAsi(const PageData &d) { rotate(baked::sixpack_asi::needle_, onDial(SIXPACK_ASI, d.spd * SIXPACK_ASI.perMs)); }
static void sixpackAttitude(const PageData &d) { cockpitBall(d, baked::sixpack_attitude::roll_, baked::sixpack_attitude::pitch_); }
static void sixpackAltimeter(const PageData &d) { cockpitHands(d, baked::sixpack_altimeter::hundreds_, baked::sixpack_altimeter::thousands_); }
static void sixpackVsi(const PageData &d) { rotate(baked::sixpack_vsi::needle_, vsiAngle(d.climb)); }
static void sixpackHeading(const PageData &d) { rotate(baked::sixpack_heading::card_, -wrap360(d.hdg)); }
static void sixpackPower(const PageData &d) { rotate(baked::sixpack_power::needle_, onDial(POWER, d.thr)); }
static void sixpackFuel(const PageData &d) { rotate(baked::sixpack_fuel::needle_, onDial(FUEL, d.batt)); text(baked::sixpack_fuel::volts_, "%.1f V", d.volt); }
static void jetAsi(const PageData &d) {
  namespace k = baked::jet_asi;
  const float kt = d.spd * JET_ASI.perMs;
  glass(JET_ASI, kt, k::arc_, k::caret_); text(k::value_, "%d", roundI(kt));
}
static void jetAttitude(const PageData &d) {
  cockpitBall(d, baked::jet_attitude::roll_, baked::jet_attitude::pitch_);
  text(baked::jet_attitude::heading_, "%03d", pad3(d.hdg));
}
static void jetAltimeter(const PageData &d) {
  namespace k = baked::jet_altimeter;
  const float ft = d.rel * FT_PER_M, a = wrap360(ft * 0.36f); const int n = roundI(ft);
  rotate(k::caret_, a); arc(k::arc_, 0, fmaxf(a, 0.1f)); show(k::arc_, a > 0.5f && ft > 0);
  text(k::value_, "%s%d", n < 0 ? "−" : "", n < 0 ? -n : n);
}
static void jetVsi(const PageData &d) {
  namespace k = baked::jet_vsi;
  const float a = vsiAngle(d.climb); const int n = roundI(d.climb * VSI_PER_MS * 10) * 10;
  rotate(k::caret_, a); show(k::arc_, fabsf(a + 90) > 0.5f);
  if (a < -90) arc(k::arc_, a, -90); else arc(k::arc_, -90, fmaxf(a, -89.9f));
  text(k::value_, "%s%d", n < 0 ? "−" : "+", n < 0 ? -n : n);
}
static void jetHeading(const PageData &d) {
  namespace k = baked::jet_heading;
  rotate(k::card_, -wrap360(d.hdg)); rotate(k::bug_, wrap360(d.wpBrg - d.hdg)); show(k::bug_mark_, d.hasWp); text(k::value_, "%03d", pad3(d.hdg));
}
static void jetPower(const PageData &d) {
  namespace k = baked::jet_power;
  glass(JET_PERCENT, d.thr, k::arc_, k::caret_); text(k::value_, "%d", roundI(d.thr));
}
static void jetFuel(const PageData &d) {
  namespace k = baked::jet_fuel;
  const float left = fmaxf(0, d.batt); const uint32_t c = left <= LOW_FUEL ? 0xffb52e : 0x43f08a;
  glass(JET_PERCENT, left, k::arc_, k::caret_); stroke(k::arc_, c); fill(k::value_, c);
  text(k::value_, "%d", roundI(left)); text(k::volts_, "%.1f V", d.volt);
}
typedef void (*Binder)(const PageData &);
static const Binder ALL[] = {attitude, heading, speed, altitude, vsi, batteryPack, gps, home, wind, flightMode, link, ekf, mission, flightData,
                               flightTimer, annunciator, rtk, messages, rangefinder, proximity, tilt, steer, xtrack, survey,
                               warbirdAsi, warbirdAttitude, warbirdAltimeter, warbirdVsi, warbirdHeading, warbirdPower, warbirdFuel,
                               sixpackAsi, sixpackAttitude, sixpackAltimeter, sixpackVsi, sixpackHeading, sixpackPower, sixpackFuel,
                               jetAsi, jetAttitude, jetAltimeter, jetVsi, jetHeading, jetPower, jetFuel};
static constexpr int PAGE_COUNT = sizeof(ALL) / sizeof(ALL[0]);
static_assert(PAGE_COUNT == sizeof(baked::PAGES) / sizeof(baked::PAGES[0]), "a baked page has no binder");
}  // namespace binders

static void bindPage(int page, const PageData &d) { scene::resetBinds(); binders::ALL[page](d); }

/** The preview's reference values (preview-reference/sample-data.json), for the comparison shots. */
static PageData samplePageData() {
  PageData d{};
  d.live = false; d.armed = d.hasGps2 = d.hasHome = d.hasEkf = d.hasWp = d.hasRange = d.hasProx = d.hasSteer = d.hasRssi = d.hasHb = d.camera = true;
  d.roll = 12; d.pitch = 4; d.hdg = 42; d.spd = 17.4f; d.climb = 1.4f; d.rel = 120; d.alt = 412; d.batt = 64; d.volt = 23.8f; d.hdop = 0.7f;
  d.homeDist = 492; d.homeBrg = 234; d.windSpd = 5.4f; d.windDir = 250; d.rssi = 87; d.hbMs = 180; d.wpDist = 340; d.wpBrg = 118; d.xtrack = 2.4f; d.steer = 22; d.thr = 40;
  d.rangeD = 3.2f; d.rangeMin = 0.2f; d.rangeMax = 12; d.fix = 3; d.sats = 12; d.fix2 = 3; d.sats2 = 10; d.missionCur = 7; d.missionTotal = 22; d.photos = 214; d.sev = 6; d.flightS = 754;
  const float e[5] = {0.12f, 0.2f, 0.08f, 0.31f, 0}, p[8] = {420, 900, -1, 260, 1200, -1, 140, 800};
  memcpy(d.ekf, e, sizeof(e)); memcpy(d.prox, p, sizeof(p));
  d.mode = "LOITER"; d.message = "EKF3 IMU0 is using GPS";
  return d;
}
/** The preview's demo: the same values and motion, so both show the same thing with no vehicle. */
static PageData demoPageData(float t) {
  PageData d = samplePageData();
  d.roll = 24 * sinf(t * 0.7f); d.pitch = 8 * sinf(t * 0.45f); d.hdg = fmodf(t * 14, 360); d.spd = 17 + 5 * sinf(t * 0.5f); d.climb = 3.2f * cosf(t * 0.3f);
  d.rel = 120 + 30 * sinf(t * 0.3f); d.fix = 6; d.sats = 18; d.sats2 = 12;
  return d;
}
