#pragma once
#include <pgmspace.h>

static const char PAGE[] PROGMEM = R"HTML(<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ArduDeck MAVLink Bridge</title>
<style>
:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--line:#d9dce1;--text:#16191d;--dim:#5b636e;--accent:#2563eb;--ok:#15803d;--warn:#b45309;--bad:#b91c1c}
@media(prefers-color-scheme:dark){:root{--bg:#0f1216;--card:#181c22;--line:#2b313a;--text:#e8eaed;--dim:#9aa3ae;--accent:#3b82f6;--ok:#4ade80;--warn:#fbbf24;--bad:#f87171}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:20px 16px 48px}h1{font-size:20px;margin:0 0 16px}h2{font-size:15px;margin:0 0 12px}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin-bottom:14px}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0}dt{color:var(--dim)}dd{margin:0;text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
label{display:block;margin:0 0 12px;color:var(--dim);font-size:13px}label.row{display:flex;gap:8px;align-items:center;color:var(--text)}
input:not([type=checkbox]),select{display:block;width:100%;margin-top:4px;padding:9px 10px;font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:7px}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
button{width:100%;padding:11px;font:inherit;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:8px}button:disabled{opacity:.5}
.pit{display:flex;gap:10px;align-items:center;margin:0 0 10px}.pit span:first-child{flex:1;overflow-wrap:anywhere}.pit button{width:auto;padding:5px 12px;font-weight:400}
#msg{margin:12px 0 0;min-height:1.4em}.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}p.note{margin:0 0 12px;font-size:13px}[hidden]{display:none!important}
</style></head><body><main>
<h1>ArduDeck MAVLink Bridge</h1>
<section><h2>Status</h2><dl>
<dt>Flight controller</dt><dd id="fc">...</dd>
<dt>Baud rate</dt><dd id="baud">...</dd>
<dt>Ground stations</dt><dd id="gcs">...</dd>
<dt>Messages from vehicle</dt><dd id="from">...</dd>
<dt>Packets to vehicle</dt><dd id="to">...</dd>
<dt>Dropped</dt><dd id="drop">...</dd>
<dt>Address</dt><dd id="ip">...</dd>
<dt>Version</dt><dd id="ver">...</dd>
</dl></section>
<section><h2>Cockpit displays</h2>
<div id="pits"></div><p class="note" id="nopit">No cockpit board is paired. Set its telemetry input to "bridge" in ArduDeck and hold it next to this bridge.</p>
<button type="button" id="pair">Pair a cockpit board</button>
</section>
<form id="f">
<section><h2>Wi-Fi</h2>
<p class="note warn" id="defpass" hidden>The bridge still uses its factory password. Anyone nearby who knows it can control the vehicle, so set your own.</p>
<label>Mode<select name="station"><option value="0">Open its own network</option><option value="1">Join an existing network</option></select></label>
<div id="sta">
<label>Network to join<input name="staSsid" maxlength="32" autocapitalize="off"></label>
<label>Password of that network<input name="staPass" type="password" maxlength="63" autocomplete="new-password" placeholder="Leave empty to keep the current one"></label>
<label class="row"><input type="checkbox" name="staOpen">That network has no password</label>
<p class="note">If it cannot be joined within 20 seconds, the bridge opens its own network as well.</p>
</div>
<label>Name of the bridge's own network<input name="apSsid" maxlength="32" required autocapitalize="off"></label>
<label>Password, at least 8 characters<input name="apPass" type="password" minlength="8" maxlength="63" autocomplete="new-password" placeholder="Leave empty to keep the current one"></label>
<label>Channel<input name="apChannel" type="number" min="1" max="13" required></label>
<label class="row"><input type="checkbox" name="lowPower">Reduced Wi-Fi power, for small boards that drop the connection</label>
</section>
<section><h2>Flight controller port</h2>
<label>Baud rate<select name="baud"><option value="0">Automatic</option><option>57600</option><option>115200</option><option>230400</option><option>460800</option><option>921600</option><option>38400</option><option>19200</option><option>1500000</option></select></label>
<div class="three">
<label>RX pin<input name="rx" type="number" required></label>
<label>TX pin<input name="tx" type="number" required></label>
<label>LED pin, -1 for none<input name="led" type="number" min="-1" required></label>
</div>
<label class="row"><input type="checkbox" name="ledLow">LED lights when its pin is low</label>
<label class="row"><input type="checkbox" name="screen">Round status screen (GC9A01), wired like an ArduDeck display</label>
<p class="note" id="lednote" hidden>The LED is on the screen's DC pin, so it stays off while the screen is on.</p>
<p class="note">RX goes to the flight controller's TX, TX to its RX. Connect GND as well. 3.3 V signals only.</p>
</section>
<button id="save">Save and restart</button><p id="msg" role="status"></p>
</form>
</main><script>
const $=i=>document.getElementById(i),f=$('f');let filled=false;
const say=(t,c)=>{$('msg').textContent=t;$('msg').className=c||''};
const mode=()=>{$('sta').hidden=f.station.value!=='1'};f.station.onchange=mode;
let dc=-1;const ledNote=()=>{$('lednote').hidden=!(f.screen.checked&&+f.led.value===dc)};f.screen.onchange=f.led.oninput=ledNote;
const put=(i,t,c)=>{$(i).textContent=t;$(i).className=c||''};
const pitCall=b=>fetch('/api/cockpits',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(tick,()=>{});
$('pair').onclick=()=>pitCall({pair:true});let shown='';
function pits(s){$('nopit').hidden=s.cockpits.length>0;$('pair').disabled=s.pairing>0;$('pair').textContent=s.pairing?'Pairing, '+s.pairing+' s left':'Pair a cockpit board';
const now=JSON.stringify(s.cockpits);if(now===shown)return;shown=now;
$('pits').replaceChildren(...s.cockpits.map(c=>{const d=document.createElement('div'),n=document.createElement('span'),t=document.createElement('span');d.className='pit';
n.textContent=c.name;t.textContent=c.live?(c.via==='wifi'?'Connected over Wi-Fi':'Connected'+(c.rssi?', '+c.rssi+' dBm':'')):'Not in range';t.className=c.live?'ok':'warn';d.append(n,t);
if(c.via!=='wifi'){const b=document.createElement('button');b.type='button';b.textContent='Remove';b.onclick=()=>pitCall({remove:c.id});d.append(b)}return d}))}
async function tick(){try{const s=await(await fetch('/api/state',{cache:'no-store'})).json();
const live=s.heartbeatAge!==undefined&&s.heartbeatAge<5;
pits(s);put('fc',s.sim?'Simulator, only for cockpit displays':live?'Connected, system '+s.sysid:s.heartbeatAge!==undefined?'No data for '+Math.round(s.heartbeatAge)+' s':'No data yet, check the wiring',live||s.sim?'ok':'warn');
put('baud',s.baudFound||s.settings.baud?s.baud:'Searching, trying '+s.baud);
put('gcs',s.udp+' over UDP, '+s.tcp+' over TCP');put('from',s.fromVehicle);put('to',s.toVehicle);put('drop',s.dropped);
put('ip',[s.staIp&&s.staIp+' ('+s.rssi+' dBm)',s.apIp].filter(Boolean).join(', '));put('ver',s.version+', '+s.chip);
if(!filled){filled=true;const c=s.settings;$('defpass').hidden=!c.apDefaultPass;
for(const k of['apSsid','staSsid','apChannel','rx','tx','led'])f[k].value=c[k];
if(![...f.baud.options].some(o=>o.value==c.baud))f.baud.add(new Option(c.baud));f.baud.value=c.baud;
f.station.value=c.station?'1':'0';f.ledLow.checked=c.ledLow;f.lowPower.checked=c.lowPower;f.screen.checked=c.screen;dc=c.screenDc;mode();ledNote()}
}catch{put('fc','The bridge does not answer','bad')}}
f.onsubmit=async e=>{e.preventDefault();$('save').disabled=true;say('Saving...');
const b={station:f.station.value==='1',staOpen:f.staOpen.checked,ledLow:f.ledLow.checked,lowPower:f.lowPower.checked,screen:f.screen.checked};
for(const k of['apSsid','apPass','staSsid','staPass'])b[k]=f[k].value;for(const k of['apChannel','baud','rx','tx','led'])b[k]=+f[k].value;
try{const r=await(await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json','X-Bridge':'1'},body:JSON.stringify(b)})).json();
if(r.ok)say('Saved. The bridge restarts now. If you changed the Wi-Fi, join the new network and open this page again.','ok');else say(r.error,'bad')}
catch{say('The bridge did not answer. Nothing was saved.','bad')}$('save').disabled=false};
tick();setInterval(tick,1000);
</script></body></html>)HTML";
