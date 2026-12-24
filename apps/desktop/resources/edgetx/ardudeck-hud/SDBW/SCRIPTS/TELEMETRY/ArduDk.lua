-- ArduDeck HUD mini: monochrome EdgeTX radios (128x64 / 212x64).
-- Telemetry SCRIPT (these radios have no widget API): 1-bit, two pages,
-- same diagnostic ladder and voice pack as the color widget.
--
-- DECODER CORE COPIED FROM ../../WIDGETS/ardudeck/loadable.lua - the
-- harness (scripts/test-hud-bw.lua) feeds both the same frames; if you
-- touch a decoder here or there, keep them identical or the test fails.
-- Frame layout verified against Yaapu's decoder + real hardware:
-- cmd 0x80/0x7F, data[1]=subtype; 0xF0 single: appid LE data[2..3],
-- value LE data[4..7]; 0xF1 text: severity data[2], chars data[3+];
-- 0xF2 array: count data[2], 6-byte entries from data[3].

local band, rshift, btest = bit32.band, bit32.rshift, bit32.btest

local MODES = {
  [0]='STABILIZE','ACRO','ALT HOLD','AUTO','GUIDED','LOITER','RTL','CIRCLE',
  [9]='LAND',[11]='DRIFT',[13]='SPORT',[14]='FLIP',[15]='AUTOTUNE',
  [16]='POSHOLD',[17]='BRAKE',[18]='THROW',[20]='GUIDED NOGPS',
  [21]='SMART RTL',[22]='FLOWHOLD',[24]='ZIGZAG',[27]='AUTO RTL',
}
-- picked by the live frame type, so a rover or plane is not read with copter numbers
local OTHER_MODES = {
  plane = {
    [0]='MANUAL','CIRCLE','STABILIZE','TRAINING','ACRO','FBWA','FBWB','CRUISE','AUTOTUNE',
    [10]='AUTO',[11]='RTL',[12]='LOITER',[13]='TAKEOFF',[14]='AVOID ADSB',[15]='GUIDED',
    [17]='QSTABILIZE',[18]='QHOVER',[19]='QLOITER',[20]='QLAND',[21]='QRTL',
    [22]='QAUTOTUNE',[23]='QACRO',[24]='THERMAL',[25]='LOITER QLAND',
  },
  rover = {
    [0]='MANUAL','ACRO',[3]='STEERING',[4]='HOLD',[5]='LOITER',[6]='FOLLOW',
    [7]='SIMPLE',[8]='DOCK',[9]='CIRCLE',[10]='AUTO',[11]='RTL',[12]='SMART RTL',
    [15]='GUIDED',[16]='INITIALIZING',
  },
  sub = {
    [0]='STABILIZE','ACRO','ALT HOLD','AUTO','GUIDED',[7]='CIRCLE',[9]='SURFACE',
    [16]='POSHOLD',[19]='MANUAL',[20]='MOTOR DETECT',[21]='SURFTRAK',
  },
}

-- MAV_TYPE as ArduDeck's getVehicleClass maps it
local function modeTableFor(t)
  if t == 1 or (t and t >= 19 and t <= 25) then return OTHER_MODES.plane end
  if t == 10 or t == 11 then return OTHER_MODES.rover end
  if t == 12 then return OTHER_MODES.sub end
  return MODES
end

-- Everything between the strips is a slot, editable from ArduDeck via
-- hud.cfg: bw_big (large top-left readout), bw_l1..4 (left rows),
-- bw_center (horizon | slots), bw_c1..10 (center data columns when
-- bw_center=slots), bw_slot1..5 (right column), bw_wslot1..5 (212px
-- second column). Only the top/bottom strips are fixed (honesty chrome).
local CFG = { name = '', cells = 0, capacity = 0, low_cell = 3.6, crit_cell = 3.4,
  big = 'volt',
  left = { 'cellpct', 'curr', 'mah', 'thr' },
  center = 'horizon',
  cslots = { 'alt', 'spd', 'vspd', 'sat', 'home', 'wind', 'hdop', 'rng', 'wp', 'yaw' },
  slots = { 'alt', 'spd', 'vspd', 'sat', 'home' },
  wslots = { 'wind', 'hdop', 'rng', 'imu', 'wp' } }

local V = {
  lastFrameT = 0, lastStreamT = 0, everFrame = false,
  modeNum = -1, armed = false, flying = false,
  battFs = false, ekfBad = false, anyFs = false, fenceBreach = false,
  throttle = 0, imuTemp = 0, tImuTemp = 0, crsfTemp = nil,
  sats = 0, fix = 0, hdop = 0, gpsAltM = 0,
  voltV = 0, currA = 0, mah = 0,
  homeDistM = 0, homeAltM = 0, homeBearingDeg = 0,
  vspdMs = 0, hspdMs = 0, yawDeg = 0,
  rollDeg = 0, pitchDeg = 0, rangeM = 0,
  lat = nil, lon = nil,
  windDirDeg = 0, windMs = 0,
  autoCapacity = 0, maxVolt = 0, odoM = 0,
  wpNum = 0, wpDistM = 0, wpBearingDeg = 0, tWp = 0,
  sensorPct = nil, tSensorPct = 0,
  armedAtT = nil, armedAccum = 0,
  msgs = {}, msgHead = 0, msgBuf = '', lastToneT = 0,
  -- 'pass' = ArduPilot passthrough, 'snsr' = EdgeTX's own sensors; has = what the sensors have delivered
  src = 'pass', tPass = nil, has = {}, modeText = nil, armKnown = false,
}

local function now() return getTime() end

-- ======================= prep_number decoders ==========================
local function dec_2_1(v)
  local n = band(rshift(v, 1), 0x7F)
  if btest(v, 0x01) then n = n * 10 end
  if btest(v, 0x100) then n = -n end
  return n
end
local function dec_2_2(v)
  local n = band(rshift(v, 2), 0x7F) * (10 ^ band(v, 0x03))
  if btest(v, 0x200) then n = -n end
  return n
end
local function dec_3_1(v)
  local n = band(rshift(v, 1), 0x3FF)
  if btest(v, 0x01) then n = n * 10 end
  if btest(v, 0x800) then n = -n end
  return n
end
local function dec_3_2(v)
  local n = band(rshift(v, 2), 0x3FF) * (10 ^ band(v, 0x03))
  if btest(v, 0x1000) then n = -n end
  return n
end
local function dec_2_0(v)
  local n = band(v, 0x3F)
  if btest(v, 0x40) then n = -n end
  return n
end

-- ============================ voice ====================================
local function playAlert(name)
  playFile('/WIDGETS/ardudeck/snd/' .. name .. '.wav')
end

local MSG_SOUNDS = {
  { 'PreArm', 'arm_denied' },
  { 'AutoTune: Success', 'autotune_done' },
  { 'AutoTune: Failed', 'autotune_failed' },
  { 'GPS Glitch', 'gps_glitch' },
  { 'Glitch cleared', 'glitch_cleared' },
  { 'variance', 'ekf_variance' },
  { 'is using GPS', 'ekf_using_gps' },
  { 'EKF primary changed', 'ekf_lane' },
  { 'yaw alignment complete', 'yaw_aligned' },
  { 'yaw re-aligned', 'yaw_aligned' },
  { 'Radio Failsafe', 'rc_failsafe' },
  { 'Crash: Disarming', 'crash' },
  { 'Terrain data missing', 'terrain_missing' },
  { 'Mission complete', 'mission_complete' },
  { 'Vibration compensation ON', 'high_vibe' },
  { 'is low', 'batt_low' },
  { 'is critical', 'batt_crit' },
}

local lastSpokenT = -1000
local function pushMsg(sev, text)
  V.msgHead = V.msgHead % 4 + 1
  V.msgs[V.msgHead] = { t = now(), sev = sev, text = text }
  for i = 1, #MSG_SOUNDS do
    if string.find(text, MSG_SOUNDS[i][1], 1, true) then
      if now() - lastSpokenT > 500 then
        lastSpokenT = now()
        playAlert(MSG_SOUNDS[i][2])
      end
      return
    end
  end
  if sev <= 4 and now() - V.lastToneT > 100 then
    V.lastToneT = now()
    playTone(sev <= 3 and 1600 or 900, 200, 50, PLAY_NOW)
  end
end

-- ========================= appid dispatch ==============================
local decoders = {}

decoders[0x5001] = function (d)
  V.modeNum = band(d, 0x1F) - 1
  V.flying = btest(d, 2 ^ 7)
  V.armed = btest(d, 2 ^ 8)
  V.battFs = btest(d, 2 ^ 9)
  V.ekfBad = btest(d, 2 ^ 10)
  V.anyFs = btest(d, 2 ^ 12)
  V.fenceBreach = btest(d, 2 ^ 14)
  V.throttle = dec_2_0(band(rshift(d, 19), 0x7F))
  -- ELRS in MAVLink mode builds this frame without the temperature bits (0)
  local rawTemp = band(rshift(d, 26), 0x3F)
  if rawTemp > 0 then
    V.imuTemp = rawTemp + 19
    V.tImuTemp = now()
  end
  V.tAp = now(); V.lastStreamT = V.tAp
end

decoders[0x5002] = function (d)
  V.sats = band(d, 0x0F)
  -- bits 14-15 carry the fix beyond 3D (DGPS, RTK); they are not a sign on hdop
  V.fix = band(rshift(d, 4), 0x03) + band(rshift(d, 14), 0x03)
  V.hdop = band(rshift(d, 7), 0x7F) * (btest(d, 0x40) and 10 or 1) * 0.1
  V.gpsAltM = dec_2_2(band(rshift(d, 22), 0x3FF)) * 0.1
  V.lastStreamT = now()
end

decoders[0x5003] = function (d)
  V.voltV = band(d, 0x1FF) * 0.1
  V.currA = dec_2_1(band(rshift(d, 9), 0x1FF)) * 0.1
  V.mah = band(rshift(d, 17), 0x7FFF)
  if V.voltV > V.maxVolt then V.maxVolt = V.voltV end
  V.lastStreamT = now()
end

decoders[0x5004] = function (d)
  -- ELRS sends 0 m, 0 deg until the flight controller reports a home, which INAV
  -- never does over MAVLink; pollNative then measures from the arming spot.
  local dist, brg = dec_3_2(band(d, 0x1FFF)), band(rshift(d, 25), 0x7F) * 3
  if dist > 0 or brg > 0 then V.homeSent = true end
  if V.homeSent then V.homeDistM, V.homeBearingDeg = dist, brg end
  V.homeAltM = dec_3_2(band(rshift(d, 12), 0x1FFF)) * 0.1
end

decoders[0x5005] = function (d)
  V.vspdMs = dec_2_1(band(d, 0x1FF)) * 0.1
  V.hspdMs = dec_2_1(band(rshift(d, 9), 0x1FF)) * 0.1
  V.yawDeg = band(rshift(d, 17), 0x7FF) * 0.2
  V.lastStreamT = now()
end

decoders[0x5006] = function (d)
  V.rollDeg = band(d, 0x7FF) * 0.2 - 180
  V.pitchDeg = band(rshift(d, 11), 0x3FF) * 0.2 - 90
  V.rangeM = dec_3_1(band(rshift(d, 21), 0x7FF)) * 0.01
  V.lastStreamT = now()
end

decoders[0x5007] = function (d)
  local id = band(rshift(d, 24), 0xFF)
  if id == 1 then V.frameType = band(d, 0xFFFFFF)
  elseif id == 4 then V.autoCapacity = band(d, 0xFFFFFF) end
end

decoders[0x500D] = function (d)
  V.wpNum = band(d, 0x7FF)
  V.wpDistM = dec_3_2(band(rshift(d, 11), 0x1FFF))
  V.wpBearingDeg = band(rshift(d, 23), 0x7F) * 3
  V.tWp = now()
end

decoders[0x500C] = function (d)
  V.windDirDeg = dec_2_0(band(d, 0x7F)) * 3
  V.windMs = dec_2_1(band(rshift(d, 7), 0x1FF)) * 0.1
end

decoders[0x800] = function (d)
  local coord = band(d, 0x3FFFFFFF) / 600000
  if btest(d, 0x80000000) then coord = -coord end
  if btest(d, 0x40000000) then V.lon = coord else V.lat = coord end
  V.lastStreamT = now()
end

-- ArduPilot (AP_Frsky_SPort_Passthrough::get_next_msg_chunk) packs the first
-- character into the most significant byte, so read bytes 3 -> 0. The final
-- chunk is zero-padded in the low bytes and carries the severity in bit 7
-- (1), bit 15 (2) and bit 23 (4); a message whose length is a multiple of 4
-- ends with an extra all-zero chunk that carries only the severity.
decoders[0x5000] = function (d)
  local sev = (btest(d, 0x80) and 1 or 0) + (btest(d, 0x8000) and 2 or 0)
    + (btest(d, 0x800000) and 4 or 0)
  for i = 3, 0, -1 do
    local c = band(rshift(d, i * 8), 0x7F)
    if c == 0 then
      pushMsg(sev, V.msgBuf)
      V.msgBuf = ''
      return
    end
    V.msgBuf = V.msgBuf .. string.char(c)
  end
end

-- ====================== EdgeTX sensor source ===========================
-- INAV, Betaflight and ArduPilot without passthrough send no ArduPilot
-- frames: EdgeTX decodes their telemetry into its own sensors, and the HUD
-- reads those. THIS BLOCK IS IDENTICAL in loadable.lua and ArduDk.lua.
-- Checked against INAV 8/9 telemetry/crsf.c + smartport.c, Betaflight 4.5
-- telemetry/crsf.c, ArduPilot 4.6 AP_CRSF_Telem.cpp and EdgeTX 2.11.
local pollNative, sportLink, noteText
do
  -- EdgeTX TelemetryUnit -> SI
  local SPEED = { [4] = 0.514444, [5] = 1, [6] = 0.3048, [7] = 1 / 3.6, [8] = 0.44704 }
  local UNIT_FEET, UNIT_PERCENT, UNIT_MAH, UNIT_RAD = 10, 13, 14, 21
  local HOLD_TICKS = 800 -- slow ELRS ratios leave seconds between two frames of one kind
  local atan2 = math.atan2 or math.atan

  local info, tInfo, seen, last = {}, -1000, {}, {}
  local fc, starSeen, armSeen = nil, false, false
  local fuelMah = nil
  local homeLat, homeLon, altRef, wasArmed, flown = nil, nil, 0, nil, false
  local lastPoll = -1000

  -- Both links share one Lua queue but frame it differently, so it has to be
  -- read with the call that matches this model's RF module.
  local FRSKY = { [2] = true, [3] = true, [6] = true, [7] = true, [8] = true, [9] = true,
    [10] = true, [12] = true, [14] = true }
  local isSport, tModule = false, -1000
  function sportLink()
    if now() - tModule > 500 and model and model.getModule then
      tModule = now()
      local crsf, frsky = false, false
      for i = 0, 1 do
        local ok, m = pcall(model.getModule, i)
        local kind = ok and type(m) == 'table' and m.Type or 0
        if kind == 5 then crsf = true elseif FRSKY[kind] then frsky = true end
      end
      isSport = frsky and not crsf
    end
    return isSport
  end

  -- Value and unit of a sensor that is still being received, else nil.
  -- EdgeTX keeps the last value of a silent sensor for 20 s or more.
  local function read(name)
    local f = info[name]
    if f == nil then
      f = getFieldInfo and getFieldInfo(name) or false
      info[name] = f
    end
    if not f then return nil end
    local v, current, fresh
    if getSourceValue then
      v, current, fresh = getSourceValue(f.id)
      if v == nil or not current then return nil end
    else
      v = getValue(f.id)
      fresh = v ~= last[name]
    end
    if fresh then seen[name] = now() end
    last[name] = v
    if not seen[name] or now() - seen[name] > HOLD_TICKS then return nil end
    return v, f.unit or 0
  end
  local function num(name)
    local v, u = read(name)
    if type(v) == 'number' then return v, u end
    return nil
  end
  local function speed(name)
    local v, u = num(name)
    return v and v * (SPEED[u] or 1)
  end
  local function metres(name)
    local v, u = num(name)
    return v and (u == UNIT_FEET and v * 0.3048 or v)
  end

  -- INAV and Betaflight mode codes in words. OK, WAIT and !ERR are INAV's
  -- "disarmed"; Betaflight (and ArduPilot with RC_OPTIONS bit 12) mark it with *.
  local WORDS = {
    OK = 'READY', WAIT = 'WAIT GPS', ['!ERR'] = 'NOT READY', ['!FS!'] = 'FAILSAFE',
    MANU = 'MANUAL', ANGL = 'ANGLE', HOR = 'HORIZON', ANGH = 'ANGLE HOLD', AIR = 'AIRMODE',
    AH = 'ALT HOLD', HOLD = 'POS HOLD', LOTR = 'LOITER', CRUZ = 'CRUISE', CRSH = 'COURSE HOLD',
    WP = 'MISSION', WRTH = 'MISSION RTH', GEO = 'GEOZONE', TURT = 'TURTLE', LNCH = 'LAUNCH',
  }
  local IDLE = { OK = true, WAIT = true, ['!ERR'] = true }
  local CLIPS = { RTH = 6, WRTH = 6, AH = 2, HOLD = 16, LOTR = 5, LAND = 9, ACRO = 1 }
  -- Codes only one family uses. ACRO, LAND, MANU, HOLD and STAB exist in both.
  local INAV_ONLY = { OK = true, WAIT = true, ['!ERR'] = true, ['!FS!'] = true, ANGL = true, HOR = true,
    ANGH = true, AIR = true, RTH = true, WRTH = true, LOTR = true, CRUZ = true, CRSH = true, WP = true,
    AH = true, GEO = true, TURT = true, HRST = true }
  local SHARED = { ACRO = true, LAND = true, MANU = true, HOLD = true, STAB = true }

  local function setMode(code, armed)
    if code == 'HRST' then return end -- a one second notice, not a mode
    V.modeCode = code
    V.modeText = fc ~= 'ap' and WORDS[code] or code
    V.modeClip = fc ~= 'ap' and CLIPS[code] and ('mode_' .. CLIPS[code]) or 'mode_changed'
    V.modeIdle = IDLE[code] or false
    V.anyFs = code == '!FS!'
    if armed ~= nil then
      V.armed = armed
      V.armKnown = true
    end
    V.tAp = now()
  end

  -- INAV behind ELRS in MAVLink mode arrives as passthrough with ArduPilot mode
  -- numbers (inavToArduCopterMap / inavToArduPlaneMap). Its OSD texts, sent as
  -- STATUSTEXT, are what tells the two apart; the answer is kept per model.
  local INAV_FILE = '/WIDGETS/ardudeck/inav.txt'
  local INAV_TEXTS = {}
  for t in string.gmatch('UNABLE TO ARM|SENSORS CALIBRATING|WAITING FOR GPS FIX|AIRCRAFT IS NOT LEVEL|'
    .. 'TURN ARM SWITCH OFF|DISABLE NAVIGATION FIRST|DISABLE ARM SWITCH FIRST|COMPASS NOT CALIBRATED|'
    .. 'ACCELEROMETER NOT CALIBRATED|HARDWARE FAILURE|THROTTLE IS NOT LOW|NO RC LINK|!RC RX LINK LOST!|'
    .. '* MISSION LOADED *|PREPARING FOR NEXT WAYPOINT|STARTING RTH|ADJUSTING RTH ALTITUDE|EN ROUTE TO HOME|'
    .. 'LOITERING AROUND HOME|AUTOLAUNCH|(ALTITUDE HOLD)|(HOLD)|MOVE STICKS TO ABORT', '[^|]+') do
    INAV_TEXTS[t] = true
  end
  local AP_TEXTS = { '^Ardu', '^PreArm: ', '^Arm: ', '^EKF' }
  -- 22 and 23 are INAV's "no ArduPilot mode fits": only course hold gets there without a failsafe
  local INAV_COPTER = { [0] = 'ANGL', 'ACRO', 'AH', 'WP', 'HOLD', [6] = 'RTH', [9] = 'LAND', [16] = 'HOLD',
    [18] = 'LNCH', [22] = 'CRSH' }
  local INAV_PLANE = { [0] = 'MANU', [2] = 'HOR', [4] = 'ACRO', [5] = 'ANGL', [6] = 'AH', [7] = 'CRUZ', [10] = 'WP',
    [11] = 'RTH', [12] = 'HOLD', [13] = 'LNCH', [15] = 'HOLD', [23] = 'CRSH' }

  local function modelName()
    local ok, m = pcall(model.getInfo)
    local n = ok and type(m) == 'table' and m.name
    return type(n) == 'string' and n ~= '' and n or nil
  end
  local function inavModels()
    local f = io.open(INAV_FILE, 'r')
    if not f then return '\n' end
    local raw = io.read(f, 2048)
    io.close(f)
    return type(raw) == 'string' and raw ~= '' and raw or '\n'
  end
  local function setInav(on)
    if V.inav == on then return end
    V.inav = on
    local name = modelName()
    if not name then return end
    local list = inavModels()
    local a, b = string.find(list, '\n' .. name .. '\n', 1, true)
    if (a ~= nil) == on then return end
    if on then list = list .. name .. '\n' else list = string.sub(list, 1, a) .. string.sub(list, b + 1) end
    local f = io.open(INAV_FILE, 'w')
    if not f then return end
    io.write(f, list)
    io.close(f)
  end

  -- Returns the text to show, or nil for one that is already on screen: INAV
  -- repeats its OSD line every second, and each new message can beep.
  function noteText(text)
    text = string.gsub(text, '%s+$', '')
    if INAV_TEXTS[text] or string.find(text, '^TO WP %d+/%d+') then setInav(true)
    else
      for i = 1, #AP_TEXTS do
        if string.find(text, AP_TEXTS[i]) then setInav(false) break end
      end
    end
    if text == '' then return nil end
    if V.inav then
      local shape = string.gsub(text, '%d+', '#')
      for _, m in pairs(V.msgs) do
        if now() - m.t < 1000 and string.gsub(m.text, '%d+', '#') == shape then
          m.t, m.text = now(), text
          return nil
        end
      end
    end
    return text
  end

  local function passMode()
    if V.inav == nil then
      local name = modelName()
      V.inav = name ~= nil and string.find(inavModels(), '\n' .. name .. '\n', 1, true) ~= nil
    end
    V.modeText = nil
    if not V.inav or V.modeNum < 0 then return end
    -- rover and boat use INAV's plane numbers too
    local t = V.frameType
    local winged = t == 1 or t == 10 or t == 11
    local code = (winged and INAV_PLANE or INAV_COPTER)[V.modeNum]
    if V.anyFs and (code == nil or code == 'CRSH') then code = '!FS!'
    elseif V.anyFs and winged and code == 'WP' then code = 'LAND' end
    V.modeCode = code
    V.modeText = WORDS[code] or code or ('MODE ' .. V.modeNum)
    V.modeClip = CLIPS[code] and ('mode_' .. CLIPS[code]) or 'mode_changed'
    V.modeIdle = false
  end

  local function readText(s)
    local star = string.sub(s, -1) == '*'
    local code = string.gsub(star and string.sub(s, 1, -2) or s, '%s+$', '')
    if code == '' then return end
    if star then starSeen = true end
    if INAV_ONLY[code] then fc = 'inav'
    elseif not SHARED[code] then fc = 'ap'
    elseif fc == nil and code == 'STAB' and not star then fc = 'ap' end
    if IDLE[code] and not star then armSeen = true end
    -- Without a disarmed mark ever seen, ArduPilot's arm state is not in this data.
    local armed = nil
    if star or IDLE[code] then armed = false
    elseif starSeen or armSeen or fc == 'inav' then armed = true end
    setMode(code, armed)
  end

  -- INAV packs its modes into decimal digits for FrSky (frskyGetFlightMode).
  local function readDigits(n)
    local function on(div, bit) return btest(math.floor(n / div) % 10, bit) end
    fc = 'inav'
    local armed = on(1, 4)
    local code = 'ACRO'
    if not armed then code = on(1, 2) and '!ERR' or 'OK'
    elseif on(100000, 1) then code = 'LAND'
    elseif on(10000, 4) then code = '!FS!'
    elseif on(10, 4) then code = 'MANU'
    elseif on(100000, 4) and not on(1000, 2) then code = 'GEO'
    elseif on(100000, 2) then code = 'TURT'
    elseif on(1000000, 1) then code = 'WRTH'
    elseif on(1000, 1) then code = 'RTH'
    elseif on(100000, 8) then code = 'LOTR'
    elseif on(100, 4) then code = 'HOLD'
    elseif on(1000, 8) then code = on(100, 2) and 'CRUZ' or 'CRSH'
    elseif on(1000, 2) then code = 'WP'
    elseif on(100, 2) then code = 'AH'
    elseif on(10, 1) then code = 'ANGL'
    elseif on(10, 2) then code = 'HOR'
    elseif on(1000000, 2) then code = 'ANGH' end
    setMode(code, armed)
  end

  local function pollMode()
    local s = read('FM')
    if type(s) == 'string' and s ~= '' then readText(s) return true end
    if not sportLink() then return false end
    local n = num('0470') or (num('Tmp2') and num('Tmp1')) -- Tmp1/Tmp2: INAV's older sensor numbers
    if n and n >= 1 then readDigits(n) return true end
    return false
  end

  local function pollBattery()
    local v = num('VFAS') or num('RxBt')
    if v then
      V.voltV = v
      if v > V.maxVolt then V.maxVolt = v end
      V.tBatt = now()
    end
    V.currA = num('Curr') or V.currA
    V.mah = num('Capa') or V.mah
    local pct = num('Bat%')
    -- INAV's Fuel is mAh or percent by setting; EdgeTX labels both as percent
    local fuel, unit = num('Fuel')
    if fuel then
      if unit == UNIT_MAH or fuel > 100 then fuelMah = true
      elseif fuelMah == nil then fuelMah = fuel == 0 end
      if fuelMah then V.mah = fuel elseif unit == UNIT_PERCENT then pct = fuel end
    end
    -- 0 before any real value means "not configured", afterwards it means empty
    if pct and pct <= 100 and (pct >= 1 or V.sensorPct) then
      V.sensorPct = pct
      V.tSensorPct = now()
    end
    return v ~= nil
  end

  local function pollAttitude()
    local sport = sportLink()
    local function angle(name, id)
      local v, u = num(name)
      if v then return u == UNIT_RAD and math.deg(v) or v end
      v = sport and id and num(id)
      return v and v / 10 or nil
    end
    local roll, pitch = angle('Roll', '0440'), angle('Ptch', '0430')
    if roll and pitch then
      V.rollDeg = roll
      -- INAV and Betaflight count nose down as positive, ArduPilot nose up
      V.pitchDeg = fc == 'ap' and pitch or -pitch
      V.tAtt = now()
      V.has.att = true
    end
    -- over CRSF Hdg is the course over ground, over FrSky it is INAV's heading
    local yaw = angle('Yaw') or num('Hdg')
    if yaw then
      V.yawDeg = yaw % 360
      V.has.yaw = true
      if not V.has.spd then V.tVel = now() end
    end
    return roll ~= nil or yaw ~= nil
  end

  local function pollMotion()
    local vs = speed('VSpd')
    if vs then V.vspdMs = vs end
    local gs = speed('GSpd')
    if gs then
      local t = now()
      V.hspdMs = gs
      if gs > (V.maxSpdMs or 0) then V.maxSpdMs = gs end
      if V.armed and V.tOdo and V.tOdo >= 0 and t - V.tOdo <= 100 then V.odoM = V.odoM + gs * (t - V.tOdo) / 100 end
      V.tOdo, V.tVel = t, t
      V.has.spd = true
    end
    local alt, galt = metres('Alt'), metres('GAlt')
    if galt then V.gpsAltM = galt end
    -- INAV and Betaflight send height above home in both, ArduPilot's GAlt is above sea level
    local msl = alt == nil and fc == 'ap'
    alt = alt or (not sportLink() and galt or nil)
    if alt then
      V.homeAltM = msl and alt - altRef or alt
      V.tHome = now()
      V.has.alt = true
    end
    return gs ~= nil or alt ~= nil
  end

  local function trackHome(pos)
    -- Home: over CRSF nobody sends it, so it is the spot where the craft armed.
    local good = pos and V.fix >= 3
    if good then
      local here = false
      if V.armKnown then
        here = (not V.armed and not flown) or (V.armed and wasArmed == false)
      else
        here = homeLat == nil and V.hspdMs < 1.5
      end
      if here then
        homeLat, homeLon = V.lat, V.lon
        altRef = V.gpsAltM or 0
      end
    end
    if V.armKnown then
      if V.armed then flown = true end
      wasArmed = V.armed
    end
    if good and homeLat then
      local k = math.cos(math.rad((homeLat + V.lat) / 2))
      local dy, dx = homeLat - V.lat, (homeLon - V.lon) * k
      V.homeDistM = math.floor(math.sqrt(dx * dx + dy * dy) * 111195 + 0.5)
      V.homeBearingDeg = math.floor(math.deg(atan2(dx, dy)) + 0.5) % 360
      V.tHome = now()
      V.has.home = true
    end
  end

  local function pollGps()
    local g = read('GPS')
    local pos = type(g) == 'table' and g.lat and g.lon and (g.lat ~= 0 or g.lon ~= 0)
    if pos then V.lat, V.lon = g.lat, g.lon end
    local sats = num('Sats')
    if sats then
      -- no fix type in this data; 6 satellites is INAV's own arming minimum
      V.fix = sats >= 6 and 3 or (sats >= 4 and 2 or (sats > 0 and 1 or 0))
    elseif sportLink() then
      local n = num('0480') or num('Tmp2')
      if n then
        sats = n % 100
        V.fix = btest(math.floor(n / 1000) % 10, 1) and 3 or 1
      end
    end
    if sats then
      V.sats = sats
      V.tGps = now()
      V.has.gps = true
    end

    trackHome(pos)
    if sportLink() then
      local d, az = num('0420'), num('0460')
      if d and az then
        V.homeDistM = d
        V.homeBearingDeg = math.floor(az / 10 + 180.5) % 360
        V.tHome = now()
        V.has.home = true
      end
    end
    return sats ~= nil or pos
  end

  function pollNative()
    -- passthrough carries more, so it owns every value while it is flowing
    if V.tPass and now() - V.tPass <= 1000 then
      V.src = 'pass'
      V.armKnown = true
      passMode()
      if not V.homeSent and now() - lastPoll >= 10 then
        lastPoll = now()
        trackHome(V.lat ~= nil and V.lon ~= nil)
      end
      return
    end
    if now() - lastPoll < 10 then return end
    lastPoll = now()
    V.homeSent = false
    if now() - tInfo > 200 then info, tInfo = {}, now() end
    local rssi = getRSSI()
    if rssi == nil or rssi == 0 then return end
    local mode, batt, att, move, gps = pollMode(), pollBattery(), pollAttitude(), pollMotion(), pollGps()
    if mode or batt or att or move or gps then
      V.src = 'snsr'
      V.everFrame = true
      V.lastFrameT, V.lastStreamT = now(), now()
    end
  end
end

local function handlePassthrough(appid, data)
  V.everFrame = true
  V.lastFrameT = now()
  V.tPass = V.lastFrameT
  local dec = decoders[appid]
  if dec then dec(data) end
end

local function bytesToU32(data, ofs)
  return data[ofs] + data[ofs + 1] * 256 + data[ofs + 2] * 65536 + data[ofs + 3] * 16777216
end

-- FrSky receivers hand ArduPilot's passthrough values over one packet at a time
local function pumpSport()
  for _ = 1, 32 do
    if getUsage() > 70 then break end
    local physId, primId, appid, value = sportTelemetryPop()
    if physId == nil then break end
    if primId == 0x10 and appid >= 0x5000 and appid <= 0x52FF then handlePassthrough(appid, value) end
  end
end

local function pump()
  if sportLink() then return pumpSport() end
  for _ = 1, 32 do
    if getUsage() > 70 then break end
    local cmd, data = crossfireTelemetryPop()
    if cmd == nil then break end
    if cmd == 0x0D and data ~= nil and #data >= 3 then
      -- CRSF temperature: source id, big-endian int16 in tenths (ELRS sends the baro temperature here)
      local raw = data[2] * 256 + data[3]
      if raw >= 0x8000 then raw = raw - 0x10000 end
      V.crsfTemp = raw / 10
    elseif (cmd == 0x80 or cmd == 0x7F) and data ~= nil then
      local sub = data[1]
      if sub == 0xF0 and #data >= 7 then
        handlePassthrough(data[2] + data[3] * 256, bytesToU32(data, 4))
      elseif sub == 0xF2 and #data >= 8 then
        local count = data[2]
        local ofs = 3
        for _ = 1, count do
          if #data < ofs + 5 then break end
          handlePassthrough(data[ofs] + data[ofs + 1] * 256, bytesToU32(data, ofs + 2))
          ofs = ofs + 6
        end
      elseif sub == 0xF1 and #data >= 3 then
        local text = ''
        for i = 3, #data do
          local c = data[i]
          if c == 0 then break end
          -- above 126 are INAV's OSD font symbols
          if c >= 32 and c <= 126 then text = text .. string.char(c) end
        end
        text = noteText(text)
        if text then pushMsg(band(data[2], 0x07), text) end
        V.everFrame = true
        V.lastFrameT = now()
      end
    end
  end
end

local lastPollT = 0
local function pollSensors()
  if now() - lastPollT < 50 then return end
  lastPollT = now()
  local g = getValue('GPS')
  if type(g) == 'table' and g.lat and g.lon and (g.lat ~= 0 or g.lon ~= 0) then
    V.lat = g.lat
    V.lon = g.lon
  end
  if getFieldInfo and getFieldInfo('Bat%') then
    local p = getValue('Bat%')
    if type(p) == 'number' and p >= 1 and p <= 100 then
      V.sensorPct = p
      V.tSensorPct = now()
    end
  end
  -- EdgeTX decodes the CRSF temperature frame itself into the "Temp" sensor; the frame never reaches the script
  if getFieldInfo and getFieldInfo('Temp') then
    local tc = getValue('Temp')
    if type(tc) == 'number' and tc ~= 0 then V.crsfTemp = tc end
  end
end

-- ====================== transitions -> voice ===========================
local prevArmed, prevLive = nil, nil
local prevBattBand = nil
local BAND_ORDER = { ok = 1, half = 2, low = 3, crit = 4 }
local BAND_SOUND = { half = 'batt_50', low = 'batt_low', crit = 'batt_crit' }
local prevFence, prevEkf = false, false

local function effBattery()
  local capacity = CFG.capacity > 0 and CFG.capacity or V.autoCapacity
  local cells = CFG.cells
  if cells <= 0 and V.maxVolt > 6 then
    cells = math.floor(V.maxVolt / 4.3) + 1
  end
  -- INAV's report_cell_voltage sends one cell instead of the pack
  if V.src == 'snsr' and V.maxVolt > 0 and V.maxVolt < 4.45 then cells = 1 end
  return capacity, cells
end

local function battBand()
  local capacity, cells = effBattery()
  local pct = nil
  if capacity > 0 then
    pct = math.max(0, math.min(100, (capacity - V.mah) / capacity * 100))
  elseif V.sensorPct and now() - V.tSensorPct < 600 then
    pct = V.sensorPct
  end
  if pct then
    if pct <= 15 then return 'crit' end
    if pct <= 30 then return 'low' end
    if pct <= 50 then return 'half' end
    return 'ok'
  end
  local cellV = cells > 0 and V.voltV / cells or nil
  if not cellV or V.voltV < 6 then return nil end
  if cellV <= CFG.crit_cell then return 'crit' end
  if cellV <= CFG.low_cell then return 'low' end
  return 'ok'
end

local function announceTransitions(live)
  if V.armKnown and prevArmed ~= nil and V.armed ~= prevArmed then
    playAlert(V.armed and 'armed' or 'disarmed')
    if V.armed then
      V.armedAtT = now()
    elseif V.armedAtT then
      V.armedAccum = V.armedAccum + (now() - V.armedAtT)
      V.armedAtT = nil
    end
  end
  if V.armKnown then prevArmed = V.armed end
  -- announce the first LIVE too, not just later transitions; staying mute
  -- at power-up is indistinguishable from a broken voice pack
  if live ~= prevLive and (live or prevLive ~= nil) then
    playAlert(live and 'telemetry_ok' or 'telemetry_lost')
  end
  prevLive = live
  local b = battBand()
  if b and prevBattBand and b ~= prevBattBand and BAND_ORDER[b] > BAND_ORDER[prevBattBand] then
    local snd = BAND_SOUND[b]
    if snd then playAlert(snd) end
  end
  prevBattBand = b
  if V.fenceBreach and not prevFence then playAlert('fence_breach') end
  prevFence = V.fenceBreach
  if V.ekfBad and not prevEkf then playAlert('ekf_warn') end
  prevEkf = V.ekfBad
end

-- ======================= diagnostic ladder =============================
local function ladderState()
  local rssi = getRSSI()
  if rssi == nil or rssi == 0 then
    return 'NO LINK', 'check RX power / binding'
  end
  local t = now()
  if V.everFrame and t - V.lastFrameT <= 300 then
    if t - V.lastStreamT > 300 then
      return 'STREAMS OFF', 'connect ArduDeck once'
    end
    return 'LIVE', nil
  end
  return 'NO DATA', 'discover sensors on radio'
end

-- =========================== config ====================================
local function loadCfg()
  local f = io.open('/WIDGETS/ardudeck/hud.cfg', 'r')
  if not f then return end
  local raw = io.read(f, 2048)
  io.close(f)
  if type(raw) ~= 'string' then return end
  for k, v in string.gmatch(raw, '([%w_]+)=([^\r\n]+)') do
    if k == 'name' then CFG.name = v
    elseif k == 'cells' or k == 'capacity' or k == 'low_cell' or k == 'crit_cell' then
      CFG[k] = tonumber(v) or CFG[k]
    elseif k == 'bw_big' then CFG.big = v
    elseif k == 'bw_center' then CFG.center = v
    else
      local n = string.match(k, '^bw_slot(%d)$')
      local wn = string.match(k, '^bw_wslot(%d)$')
      local ln = string.match(k, '^bw_l(%d)$')
      local cn = string.match(k, '^bw_c(%d+)$')
      if n then CFG.slots[tonumber(n)] = v
      elseif wn then CFG.wslots[tonumber(wn)] = v
      elseif ln then CFG.left[tonumber(ln)] = v
      elseif cn then CFG.cslots[tonumber(cn)] = v end
    end
  end
end

-- ============================ drawing ==================================
local page = 1
local PAGES = 2

local function fmtTimer()
  local t = V.armedAccum + (V.armedAtT and (now() - V.armedAtT) or 0)
  local s = math.floor(t / 100)
  return string.format('%02d:%02d', math.floor(s / 60), s % 60)
end

local function drawLadder(state, hint)
  lcd.drawText(LCD_W / 2 - #state * 5, 18, state, DBLSIZE + BLINK)
  lcd.drawText(LCD_W / 2 - #hint * 2, 42, hint, SMLSIZE)
  lcd.drawText(0, 56, 'ArduDeck', SMLSIZE)
end

-- height above home where the sensors give it, else the GPS altitude passthrough carries
local function altM()
  return V.src == 'snsr' and V.homeAltM or V.gpsAltM
end

local function battPct()
  local capacity, cells = effBattery()
  if capacity > 0 then
    return math.max(0, math.min(100, (capacity - V.mah) / capacity * 100))
  end
  return V.sensorPct
end

-- Slot fields: each returns a compact row string (and an optional BLINK).
-- KEEP IDS IN SYNC with BW_FIELDS in RadioHudView.tsx.
local FIELDS = {
  volt = function () return string.format('%.1fV', V.voltV) end,
  cellv = function ()
    local _, cells = effBattery()
    if cells <= 0 then return '--v/c' end
    return string.format('%.2fv/c', V.voltV / cells)
  end,
  pct = function ()
    local p = battPct()
    if not p then return '--%' end
    return string.format('%d%%', math.floor(p + 0.5)), p <= 15
  end,
  cellpct = function ()
    local _, cells = effBattery()
    local p = battPct()
    local t = cells > 0 and string.format('%.2fv/c', V.voltV / cells) or ''
    if p then t = t .. string.format(' %d%%', math.floor(p + 0.5)) end
    return t ~= '' and t or '--'
  end,
  curr = function () return string.format('%.1fA', V.currA) end,
  mah = function () return string.format('%dmAh', V.mah) end,
  alt = function () return string.format('A%dm', math.floor(altM() + 0.5)) end,
  spd = function () return string.format('S%.1f', V.hspdMs) end,
  vspd = function () return string.format('V%+.1f', V.vspdMs) end,
  sat = function ()
    return string.format('%ds%s', V.sats, V.fix >= 3 and '3D' or (V.fix == 2 and '2D' or '--')),
      V.fix < 3
  end,
  home = function () return string.format('H%dm', math.floor(V.homeDistM + 0.5)) end,
  wind = function () return string.format('w%.1fm', V.windMs) end,
  hdop = function () return string.format('hd%.1f', V.hdop), V.hdop > 2 end,
  rng = function () return string.format('r%.1fm', V.rangeM) end,
  imu = function ()
    if V.tImuTemp == 0 and V.crsfTemp then
      local c = math.floor(V.crsfTemp + 0.5)
      return string.format('b%dC', c), c > 60
    end
    if V.tImuTemp == 0 then return 'i--' end
    return string.format('i%dC', V.imuTemp), V.imuTemp > 60
  end,
  wp = function ()
    if V.wpNum <= 0 then return 'wp--' end
    return string.format('wp%d %dm', V.wpNum, math.floor(V.wpDistM + 0.5))
  end,
  thr = function () return string.format('t%d%%', V.throttle) end,
  yaw = function () return string.format('%03d', math.floor(V.yawDeg + 0.5) % 360) end,
  none = function () return '' end,
}

-- Slots the EdgeTX sensor source can actually fill. Anything else would be
-- a stale passthrough value, so it reads '--' while that source is live.
local SENSOR_FIELDS = {
  volt = 1, cellv = 1, pct = 1, cellpct = 1, curr = 1, mah = 1, alt = 1,
  spd = 1, vspd = 1, sat = 1, home = 1, yaw = 1, imu = 1, none = 1,
}

local function fieldText(id)
  local f = FIELDS[id]
  if f == nil then return nil end
  if V.src == 'snsr' and SENSOR_FIELDS[id] == nil then return '--' end
  return f()
end

-- Rows are 8px; an emptied row is free space, so the surviving neighbour
-- grows into it at DBLSIZE rather than leaving a hole. Growth is refused
-- when the double-height text would reach the bottom strip or run into the
-- next column, since a readable row beats a bigger broken one.
local BOTTOM_CHROME_Y = 56

local function isEmptySlot(id)
  if id == nil or id == 'none' then return true end
  local text = fieldText(id)
  return text == nil or text == ''
end

-- Growing is about using the free HEIGHT, so a value that would be too wide
-- at the bigger font drops its tag letter and unit rather than refusing to
-- grow: '100' at MIDSIZE beats 'H100m' in tiny type when the row below it
-- is empty anyway.
local COMPACT = {
  volt = function () return string.format('%.1f', V.voltV) end,
  curr = function () return string.format('%.1f', V.currA) end,
  mah = function () return string.format('%d', V.mah) end,
  alt = function () return string.format('%d', math.floor(altM() + 0.5)) end,
  spd = function () return string.format('%.0f', V.hspdMs) end,
  vspd = function () return string.format('%+.0f', V.vspdMs) end,
  sat = function () return string.format('%d', V.sats) end,
  home = function () return string.format('%d', math.floor(V.homeDistM + 0.5)) end,
  wind = function () return string.format('%.0f', V.windMs) end,
  rng = function () return string.format('%.1f', V.rangeM) end,
  thr = function () return string.format('%d', V.throttle) end,
  yaw = function () return string.format('%03d', math.floor(V.yawDeg + 0.5) % 360) end,
  wp = function () return string.format('%d', math.floor(V.wpDistM + 0.5)) end,
}

-- Yaapu's hardware-proven 128x64 layouts use MIDSIZE and never DBLSIZE for
-- column data; measuring the widths here reaches the same conclusion.
local function fitSize(text, room)
  if #text * 11 <= room then return DBLSIZE end
  if #text * 8 <= room then return MIDSIZE end
  return nil
end

-- Returns the text and font a grown row should use, or nil when even the
-- compact form cannot fit.
local function grown(id, text, room)
  local size = fitSize(text, room)
  if size then return text, size end
  local compact = COMPACT[id]
  if compact then
    local short = compact()
    size = fitSize(short, room)
    if size then return short, size end
  end
  return nil, nil
end

local function drawSlots(list, x, y0, count, w)
  local n = count or #list
  local room = w or (LCD_W - x)
  local i = 1
  -- row after the last row that actually drew something: trailing empties
  -- are free space for whatever the caller wants to put there
  local last = 1
  while i <= n do
    local y = y0 + (i - 1) * 8
    local fits = (y + 16) <= BOTTOM_CHROME_Y
    local here = list[i]
    local below = list[i + 1]
    if isEmptySlot(here) then
      -- gap above a filled row: that row moves up and takes both
      if i < n and not isEmptySlot(below) then
        local text, blink = fieldText(below)
        local big, size = nil, nil
        if fits then big, size = grown(below, text, room) end
        lcd.drawText(x, size and y or (y + 8), big or text, (size or SMLSIZE) + (blink and BLINK or 0))
        i = i + 2
        last = i
      else
        i = i + 1
      end
    else
      local text, blink = fieldText(here)
      local big, size = nil, nil
      if i < n and isEmptySlot(below) and fits then big, size = grown(here, text, room) end
      lcd.drawText(x, y, big or text, (size or SMLSIZE) + (blink and BLINK or 0))
      i = i + (size and 2 or 1)
      last = i
    end
  end
  return y0 + (last - 1) * 8
end

-- Large top-left readout (DBLSIZE number + unit tag)
local BIG = {
  volt = function () return string.format('%.1f', V.voltV), 'V' end,
  pct = function ()
    local p = battPct()
    return p and string.format('%d', math.floor(p + 0.5)) or '--', '%'
  end,
  alt = function () return string.format('%d', math.floor(altM() + 0.5)), 'm' end,
  spd = function () return string.format('%.1f', V.hspdMs), 'm/s' end,
}

-- Dense Yaapu-class layout: every pixel works. Top+bottom inverse strips,
-- left battery block, center artificial horizon with heading, right data
-- column(s). 212-wide radios get a second data column. Data rows come
-- from CFG.slots/wslots.
local function drawTopBar()
  lcd.drawFilledRectangle(0, 0, LCD_W, 8, FORCE)
  local mode = V.modeText or modeTableFor(V.frameType)[V.modeNum] or (V.modeNum >= 0 and ('M' .. V.modeNum) or '---')
  lcd.drawText(1, 1, mode, SMLSIZE + INVERS + ((V.armed and V.armKnown) and BLINK or 0))
  lcd.drawText(LCD_W / 2 - 12, 1, fmtTimer(), SMLSIZE + INVERS)
  if V.anyFs or V.battFs then
    lcd.drawText(LCD_W - 46, 1, 'FS!', SMLSIZE + INVERS + BLINK)
  end
  -- 'S' marks data coming from EdgeTX's sensors rather than passthrough
  lcd.drawText(LCD_W - 1, 1, (V.src == 'snsr' and 'S' or '') .. 'RS' .. (getRSSI() or 0),
    SMLSIZE + INVERS + RIGHT)
end

local function drawBottomBar()
  lcd.drawFilledRectangle(0, 56, LCD_W, 8, FORCE)
  local m = V.msgs[V.msgHead]
  if m then
    lcd.drawText(1, 57, string.sub(m.text, 1, math.floor(LCD_W / 5)), SMLSIZE + INVERS + (m.sev <= 4 and BLINK or 0))
  else
    local arm = '  ARM?'
    if V.armKnown then arm = V.armed and '  ARMED' or '  DISARMED' end
    lcd.drawText(1, 57, (CFG.name ~= '' and CFG.name or 'ArduDeck') .. arm, SMLSIZE + INVERS)
  end
end

local function drawArrow(cx, cy, r, deg)
  local a = math.rad(deg)
  local tx, ty = cx + math.sin(a) * r, cy - math.cos(a) * r
  lcd.drawLine(cx + math.sin(a + 2.6) * r, cy - math.cos(a + 2.6) * r, tx, ty, SOLID, FORCE)
  lcd.drawLine(cx + math.sin(a - 2.6) * r, cy - math.cos(a - 2.6) * r, tx, ty, SOLID, FORCE)
  lcd.drawLine(cx, cy, tx, ty, SOLID, FORCE)
end

local function drawHorizon(x, y, w, h)
  lcd.drawRectangle(x, y, w, h)
  local cx, cy = x + w / 2, y + h / 2
  local a = math.rad(V.rollDeg)
  local ca, sa = math.cos(a), math.sin(a)
  local len = w / 2 - 3
  -- pitch offset, clamped so the line stays inside the box
  local pmax = math.max(0, h / 2 - 2 - math.abs(sa) * len)
  local p = math.max(-pmax, math.min(pmax, V.pitchDeg / 60 * (h / 2)))
  lcd.drawLine(cx - ca * len + sa * p, cy + sa * len + ca * p,
    cx + ca * len + sa * p, cy - sa * len + ca * p, SOLID, FORCE)
  -- aircraft reference: fixed center mark
  lcd.drawLine(cx - 5, cy, cx - 2, cy, SOLID, FORCE)
  lcd.drawLine(cx + 2, cy, cx + 5, cy, SOLID, FORCE)
  lcd.drawFilledRectangle(cx - 1, cy - 1, 2, 2, FORCE)
  -- heading, inverse chip at the box's bottom edge
  local hdg = string.format('%03d', math.floor(V.yawDeg + 0.5) % 360)
  lcd.drawFilledRectangle(cx - 10, y + h - 8, 20, 8, FORCE)
  lcd.drawText(cx - 8, y + h - 7, hdg, SMLSIZE + INVERS)
end

local function drawFly()
  drawTopBar()
  drawBottomBar()
  local wide = LCD_W > 150
  -- big readout (no lcd.sizeText on bw targets: fixed unit spot)
  local big = BIG[CFG.big] or BIG.volt
  local num, unit = big()
  lcd.drawText(0, 10, num, DBLSIZE)
  lcd.drawText(44, 10, unit, SMLSIZE)
  -- center panel geometry decides how wide the left column may grow
  local hx = wide and 62 or 50
  local hw = wide and 64 or 42
  -- left rows
  drawSlots(CFG.left, 0, 27, 3, hx - 2)
  local t4 = fieldText(CFG.left[4])
  if t4 then lcd.drawText(0, 49, t4, SMLSIZE) end -- last row hugs the strip
  if CFG.center == 'slots' then
    local half = math.floor(hw / 2)
    drawSlots(CFG.cslots, hx, 9, 5, half)
    local c2 = {}
    for i = 6, 10 do c2[#c2 + 1] = CFG.cslots[i] end
    drawSlots(c2, hx + half + 2, 9, nil, half)
  else
    drawHorizon(hx, 9, hw, 46)
  end
  -- right column(s)
  local rx = hx + hw + 4
  local freeY = drawSlots(CFG.slots, rx, 9, nil, wide and 44 or (LCD_W - rx))
  -- the home arrow owns whatever height the column did not use: emptying
  -- slots makes it bigger rather than leaving a hole
  if V.homeDistM > 0 then
    local band = BOTTOM_CHROME_Y - freeY
    if band >= 14 then
      local r = math.min(math.floor(band / 2) - 1, 16)
      drawArrow(rx + 10, freeY + math.floor(band / 2), r, V.homeBearingDeg - V.yawDeg)
    else
      drawArrow(rx + 8, 52, 5, V.homeBearingDeg - V.yawDeg)
    end
  end
  if wide then
    drawSlots(CFG.wslots, rx + 46, 9, nil, LCD_W - (rx + 46))
  end
end

local function drawNav()
  drawTopBar()
  drawBottomBar()
  if V.lat then
    lcd.drawText(0, 10, string.format('%.6f', V.lat), 0)
    lcd.drawText(0, 20, string.format('%.6f', V.lon), 0)
  else
    lcd.drawText(0, 10, 'no position', 0 + BLINK)
  end
  lcd.drawText(0, 30, string.format('home %dm brg %d', math.floor(V.homeDistM + 0.5), V.homeBearingDeg), SMLSIZE)
  lcd.drawText(0, 38, V.wpNum > 0
    and string.format('wp %d  %dm brg %d', V.wpNum, math.floor(V.wpDistM + 0.5), V.wpBearingDeg)
    or 'no mission wp', SMLSIZE)
  if V.src ~= 'snsr' then
    lcd.drawText(0, 46, string.format('wind %.1fm/s %d  thr %d%%', V.windMs, V.windDirDeg, V.throttle), SMLSIZE)
  end
  local rx = LCD_W - 50
  lcd.drawText(rx, 10, string.format('alt %dm', math.floor(altM() + 0.5)), SMLSIZE)
  lcd.drawText(rx, 18, V.src == 'snsr' and string.format('sat %d', V.sats) or string.format('hdp %.1f', V.hdop), SMLSIZE)
  lcd.drawText(rx, 26, string.format('vsp %+.1f', V.vspdMs), SMLSIZE)
  if V.homeDistM > 0 then
    drawArrow(rx + 10, 40, 6, V.homeBearingDeg - V.yawDeg)
  end
end

-- ========================== script API =================================
-- EdgeTX calls background() whether or not the telemetry screen is on
-- display, and run() only while it is: the callouts belong here, otherwise
-- the HUD is mute exactly when you are looking at the aircraft instead of
-- the radio.
local function background()
  pump()
  pollSensors()
  pollNative()
  announceTransitions(ladderState() == 'LIVE')
end

local function init()
  loadCfg()
end

local function run(event)
  background()
  lcd.clear()
  -- any key/rotary step flips the page (guard: unset EVT_ globals are nil)
  if event and event ~= 0 then
    if (EVT_VIRTUAL_NEXT and event == EVT_VIRTUAL_NEXT)
      or (EVT_VIRTUAL_PREV and event == EVT_VIRTUAL_PREV)
      or (EVT_PLUS_BREAK and event == EVT_PLUS_BREAK)
      or (EVT_MINUS_BREAK and event == EVT_MINUS_BREAK)
      or (EVT_ROT_RIGHT and event == EVT_ROT_RIGHT)
      or (EVT_ROT_LEFT and event == EVT_ROT_LEFT) then
      page = page % PAGES + 1
    end
  end
  local state, hint = ladderState()
  if state == 'LIVE' then
    if page == 1 then drawFly() else drawNav() end
  elseif V.everFrame then
    -- link lost after data: keep the last values, flag it on an inverted top line
    if page == 1 then drawFly() else drawNav() end
    local ago = math.max(0, math.floor((now() - V.lastFrameT) / 100))
    lcd.drawFilledRectangle(0, 0, LCD_W, 9, SOLID)
    lcd.drawText(1, 1, string.format('%s %ds ago', state, ago), SMLSIZE + INVERS + BLINK)
  else
    drawLadder(state, hint)
  end
  return 0
end

return { init = init, background = background, run = run }
