// The picture behind the clock when the shared display is covered: the sky as it
// is outside, over hills that are a little different every day. Drawn, so there
// is nothing to download or keep in memory. Twin of Scene.java in the wrapper.

function familySceneRandom(seed,n){ const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); }
function familySceneMix(a,b,t){ return a.map((v,i)=>v + (b[i] - v) * t); }
const familySceneColor = (c,alpha = 1)=>`rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;

// Minutes from sunrise or sunset: the sky from top to bottom, then the far and near hills.
const FAMILY_SKY = {
  night:[[8,13,36],[22,31,68],[58,62,104],[44,54,90],[10,16,32]],
  early:[[33,43,92],[116,86,138],[232,150,134],[124,104,146],[30,33,58]],
  low:[[62,98,158],[206,142,150],[250,200,138],[168,136,150],[46,62,68]],
  day:[[38,112,172],[92,160,206],[190,220,226],[134,176,174],[38,94,78]]
};
// How light it is and which colours: before sunrise and after sunset run the same way.
function familySceneSky(minute,rise,set){
  const inside = Math.min(minute - rise,set - minute);
  const steps = [[-75,'night'],[-22,'early'],[18,'low'],[95,'day']];
  if(inside <= steps[0][0]) return {colors:FAMILY_SKY.night,dark:1};
  for(let i = 1;i < steps.length;i++) if(inside <= steps[i][0]){
    const t = (inside - steps[i - 1][0]) / (steps[i][0] - steps[i - 1][0]);
    return {colors:FAMILY_SKY[steps[i][1]].map((c,n)=>familySceneMix(FAMILY_SKY[steps[i - 1][1]][n],c,t)),dark:Math.max(0,Math.min(1,-inside / 75))};
  }
  return {colors:FAMILY_SKY.day,dark:0};
}

// sky: {rise, set, code}: minutes of the day, and the weather code of the forecast.
function familyScene(ctx,w,h,day,minute,sky){
  const rise = sky.rise, set = sky.set, code = sky.code, look = familySceneSky(minute,rise,set), grey = code === 3 || code > 44 ? .5 : 0, u = Math.min(w,h);
  const flat = c=>familySceneMix(c,Array(3).fill(c[0] * .35 + c[1] * .45 + c[2] * .2),grey), [top,mid,low,far,near] = look.colors.map(flat);
  const back = ctx.createLinearGradient(0,0,0,h * .84);
  back.addColorStop(0,familySceneColor(top)); back.addColorStop(.58,familySceneColor(mid)); back.addColorStop(1,familySceneColor(low));
  ctx.fillStyle = back;
  ctx.fillRect(0,0,w,h);

  if(look.dark > .05 && !grey) for(let n = 0;n < 110;n++){
    const x = familySceneRandom(3,n) * w, y = Math.pow(familySceneRandom(5,n),1.4) * h * .68, size = u * (.0012 + familySceneRandom(7,n) * .0022);
    ctx.fillStyle = `rgba(255,250,235,${(look.dark * (.25 + familySceneRandom(9,n) * .65)).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(x,y,size,0,7); ctx.fill();
  }

  // The sun crosses by day, the moon by night, low at both ends.
  const sun = minute >= rise - 12 && minute <= set + 12, night = 1440 - set + rise;
  const along = sun ? (minute - rise) / (set - rise) : ((minute - set + 1440) % 1440) / night;
  const x = w * (.1 + .8 * along), y = h * (.72 - Math.sqrt(Math.sin(Math.PI * Math.max(0,Math.min(1,along)))) * .62), r = u * (sun ? .052 : .04);
  if(grey < .5 || sun){
    const reach = r * (sun ? 7 : 5), glow = ctx.createRadialGradient(x,y,r * .6,x,y,reach), tint = sun ? [255,226,168] : [214,224,255], strength = (sun ? .55 : .22) * (1 - grey);
    glow.addColorStop(0,familySceneColor(tint,strength)); glow.addColorStop(.35,familySceneColor(tint,strength * .32)); glow.addColorStop(1,familySceneColor(tint,0));
    ctx.fillStyle = glow;
    ctx.fillRect(x - reach,y - reach,reach * 2,reach * 2);
    ctx.fillStyle = sun ? `rgba(255,242,208,${1 - grey * 1.4})` : 'rgb(238,240,248)';
    ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill();
    if(!sun){ ctx.fillStyle = familySceneColor(flat([214,218,232])); for(const [dx,dy,k] of [[-.3,-.2,.22],[.25,.3,.28],[.3,-.38,.14]]){ ctx.beginPath(); ctx.arc(x + dx * r,y + dy * r,r * k,0,7); ctx.fill(); } }
  }

  const clouds = code < 2 ? 0 : code === 2 ? 3 : 4;
  for(let n = 0;n < clouds;n++){
    const cx = ((familySceneRandom(day,n + 20) + minute / 1440 * (.6 + n * .13)) % 1.3 - .15) * w, cy = h * (.1 + familySceneRandom(day,n + 40) * .36), size = u * (.1 + familySceneRandom(day,n + 60) * .09);
    ctx.fillStyle = familySceneColor(familySceneMix(mid,[255,250,244],.55 - look.dark * .42),.34);
    ctx.beginPath();
    for(const [dx,dy,k] of [[-1.25,.18,.42],[-.62,-.08,.62],[.08,-.24,.78],[.8,-.02,.6],[1.38,.2,.4]]){ ctx.moveTo(cx + (dx + k) * size,cy + dy * size); ctx.arc(cx + dx * size,cy + dy * size,k * size,0,7); }
    ctx.fill();
  }

  // Five rows of hills, hazy far away.
  for(let row = 0;row < 5;row++){
    const t = row / 4, base = h * (.66 + t * .235), tall = h * (.085 - t * .012), a = familySceneRandom(day,row) * 6.3, b = familySceneRandom(day,row + 9) * 6.3, wide = 2.1 + row * .55;
    ctx.fillStyle = familySceneColor(familySceneMix(far,near,Math.pow(t,.85)));
    ctx.beginPath();
    ctx.moveTo(0,h);
    for(let i = 0;i <= 60;i++){
      const at = i / 60 * wide * Math.max(1,w / h * .72);
      ctx.lineTo(w * i / 60,base - tall * (.62 * Math.sin(at * 1.7 + a) + .38 * Math.sin(at * 3.9 + b)));
    }
    ctx.lineTo(w,h); ctx.closePath(); ctx.fill();
  }

  const snow = code >= 71 && code <= 77 || code === 85 || code === 86, rain = !snow && code >= 51;
  if(snow){
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    for(let n = 0;n < 90;n++){ ctx.beginPath(); ctx.arc(familySceneRandom(minute,n) * w,familySceneRandom(minute,n + 200) * h,u * (.002 + familySceneRandom(1,n) * .004),0,7); ctx.fill(); }
  }else if(rain){
    ctx.strokeStyle = 'rgba(230,240,250,.28)'; ctx.lineWidth = Math.max(1,u * .0022);
    ctx.beginPath();
    for(let n = 0;n < 90;n++){ const rx = familySceneRandom(minute,n) * w, ry = familySceneRandom(minute,n + 200) * h, len = u * (.025 + familySceneRandom(2,n) * .03); ctx.moveTo(rx,ry); ctx.lineTo(rx - len * .28,ry + len); }
    ctx.stroke();
  }
}
