const LIMIT = 1e9;
const clamp = x => Math.max(0, Math.min(1, x));
const round = x => Math.round(clamp(x) * 1000) / 1000;
const sq = x => x * x;
function rngFor(seed) {
  let s = 2166136261;
  for (const c of String(seed)) s = Math.imul(s ^ c.codePointAt(0), 16777619);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function compileFormula(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > 320)
    throw new Error('数式は1〜320文字で入力してください。');
  const parts = [];
  const token = /\s*(?:(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?|([a-z]+)|([+*/^(),-]))/y;
  const input = source.trim().toLowerCase();
  while (token.lastIndex < input.length) {
    const m = token.exec(input);
    if (!m) throw new Error('未対応の文字があります。');
    parts.push(m[1] ? Number(m[1] + (m[2] || '')) : (m[3] || m[4]));
    if (parts.length > 160) throw new Error('数式が複雑すぎます。');
  }
  const node = (calc, a, b = a) => {
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.max(Math.abs(a), Math.abs(b)) > LIMIT)
      throw new Error('計算値が範囲を超える可能性があります。');
    return {calc, a, b};
  };
  let i = 0;
  function take(expected) {
    if (parts[i] === expected) { i++; return true; }
    return false;
  }
  function demand(expected) {
    if (!take(expected)) throw new Error(`「${expected}」が必要です。`);
  }
  function expr() {
    let n = product();
    while (parts[i] === '+' || parts[i] === '-') {
      const op = parts[i++], l = n, r = product();
      n = op === '+' ? node((x,y)=>l.calc(x,y)+r.calc(x,y), l.a+r.a, l.b+r.b)
        : node((x,y)=>l.calc(x,y)-r.calc(x,y), l.a-r.b, l.b-r.a);
    }
    return n;
  }
  function product() {
    let n = signed();
    while (parts[i] === '*' || parts[i] === '/') {
      const op = parts[i++], l = n, r = signed();
      if (op === '/' && r.a <= 0 && r.b >= 0)
        throw new Error('分母が0になる可能性があります（xとyは0〜1）。');
      const values = [l.a,l.b].flatMap(a=>[r.a,r.b].map(b=>op==='*'?a*b:a/b));
      n = node((x,y)=>op==='*'?l.calc(x,y)*r.calc(x,y):l.calc(x,y)/r.calc(x,y), Math.min(...values), Math.max(...values));
    }
    return n;
  }
  function signed() {
    if (take('+')) return signed();
    if (take('-')) {
      const a = signed();
      return node((x,y)=>-a.calc(x,y), -a.b, -a.a);
    }
    const b = primary();
    if (!take('^')) return b;
    const p = parts[i++];
    if (!Number.isInteger(p) || p < 0 || p > 8) throw new Error('指数は0〜8の整数を指定してください。');
    const values = [b.a ** p, b.b ** p];
    if (p > 0 && p % 2 === 0 && b.a <= 0 && b.b >= 0) values.push(0);
    return node((x,y)=>b.calc(x,y)**p, Math.min(...values), Math.max(...values));
  }
  function primary() {
    if (take('(')) { const n=expr(); demand(')'); return n; }
    const t = parts[i++];
    if (typeof t === 'number') return node(()=>t,t);
    if (t === 'x') return node(x=>x, 0, 1);
    if (t === 'y') return node((x,y)=>y, 0, 1);
    if (t === 'pi') return node(()=>Math.PI,Math.PI);
    if (t === 'e') return node(()=>Math.E,Math.E);
    if (!['sin','cos','exp','abs','sqrt','min','max'].includes(t))
      throw new Error('数値、x、y、または対応する関数を入力してください。');
    demand('(');
    const a = expr();
    if (t === 'min' || t === 'max') {
      demand(','); const b = expr(); demand(')');
      const f=t==='min'?Math.min:Math.max;
      return node((x,y)=>f(a.calc(x,y),b.calc(x,y)),f(a.a,b.a),f(a.b,b.b));
    }
    demand(')');
    if (t==='sin' || t==='cos') return node((x,y)=>Math[t](a.calc(x,y)),-1,1);
    if (t==='exp') return node((x,y)=>Math.exp(a.calc(x,y)),Math.exp(a.a),Math.exp(a.b));
    if (t==='sqrt') {
      if (a.a<0) throw new Error('平方根の中が負になる可能性があります。');
      return node((x,y)=>Math.sqrt(a.calc(x,y)),Math.sqrt(a.a),Math.sqrt(a.b));
    }
    return node((x,y)=>Math.abs(a.calc(x,y)),a.a<=0&&a.b>=0?0:Math.min(Math.abs(a.a),Math.abs(a.b)),Math.max(Math.abs(a.a),Math.abs(a.b)));
  }
  const result = expr();
  if (i !== parts.length) throw new Error('演算子または括弧を確認してください。');
  return (x,y) => {
    if (![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))
      throw new Error('xとyは0〜1の範囲で入力してください。');
    return result.calc(x,y);
  };
}

// Independent, bounded triangular observation noise. The true terrain is
// never perturbed. Each side has its own deterministic measurement stream.
export const COMPLEX_NOISE_LIMIT = 12;
const COMPLEX_NOISE_SD = COMPLEX_NOISE_LIMIT / Math.sqrt(6);

export function makeObjective({difficulty='normal',seed='',formula='',version=2}={}) {
  const key = String(seed).trim() || String(globalThis.crypto?.randomUUID?.() ?? Date.now());
  if (String(formula).trim()) {
    const evaluate=compileFormula(formula);
    return {seed:key, formula:String(formula).trim(), family:'custom', evaluate, observe:evaluate, noiseLimit:0};
  }
  const noisy=difficulty==='complex';
  const terrainLevel=noisy?'hard':difficulty;
  const terrainSeed=noisy?key+':complex-v1':key;
  const rand=rngFor(terrainSeed+':'+terrainLevel);
  const c=()=> (0.15+rand()*0.7).toFixed(3);
  const f=(lo,hi)=>Number((lo+(hi-lo)*rand()).toFixed(3));
  const a=c(), b=c(), d=c(), e=c();
  const gauss=(cx,cy,w,h)=>`exp(-${w}*(x-${cx})^2-${h}*(y-${cy})^2)`;
  const easy=[
    ['parabola',`100-${f(24,52)}*(x-${a})^2-${f(24,52)}*(y-${b})^2`],
    ['bell',`30+70*${gauss(a,b,f(6,15),f(6,15))}`],
    ['tilted',`100-${f(12,23)}*((x-${a})+${f(.2,.7)}*(y-${b}))^2-${f(18,42)}*(y-${b})^2`],
  ];
  const normal=[
    ['double-bell',`20+${f(52,74)}*${gauss(a,b,f(18,29),f(14,32))}+${f(20,49)}*${gauss(d,e,f(14,32),f(16,35))}`],
    ['ripple',`50+${f(15,32)}*sin(${f(9,17)}*(x-${a}))*cos(${f(6,13)}*(y-${b}))+${f(5,19)}*${gauss(d,e,10,10)}`],
    ['ridge',`90-${f(35,59)}*(y-${b}-.28*sin(${f(5,9)}*(x-${a})))^2-${f(12,33)}*(x-${d})^2`],
  ];
  const hard=[
    ['ripple-spike',`35+${f(40,61)}*${gauss(a,b,f(65,110),f(65,110))}+${f(12,22)}*cos(${f(14,28)}*(x+y))*sin(${f(16,24)}*(x-y))`],
    ['multiscale',`30+45*${gauss(a,b,f(70,120),f(70,120))}+32*${gauss(d,e,f(19,50),f(25,60))}+12*sin(${f(12,20)}*x)*cos(${f(16,25)}*y)`],
    ['folded',`55+19*sin(${f(10,18)}*x+${f(5,10)}*cos(11*y))*cos(${f(10,18)}*y)-18*abs(x-y-${a}+.5)+28*${gauss(d,e,75,98)}`],
  ];
  const list=terrainLevel==='easy'?easy:terrainLevel==='hard'?hard:normal;
  const [family, expression]=terrainLevel==='easy'||(!noisy&&version===1)
    ?list[Math.floor(rand()*list.length)]
    :expandedTerrain(terrainLevel,terrainSeed,list);
  const evaluate=compileFormula(expression);
  const observe=noisy?(x,y,{side,turn})=>{
    const draw=rngFor(JSON.stringify([key,'complex-noise-v1',side,turn]));
    return evaluate(x,y)+COMPLEX_NOISE_LIMIT*(draw()-draw());
  }:evaluate;
  return {seed:key, formula:expression, family, evaluate, observe, noiseLimit:noisy?COMPLEX_NOISE_LIMIT:0};
}

// Nine shapes and three different overlays produce 27 additional structures
// per difficulty. The generator only emits expressions our parser accepts.
function expandedTerrain(level, seed, originals) {
  const rand=rngFor(seed+':terrain-v2:'+level);
  const f=(lo,hi)=>Number((lo+(hi-lo)*rand()).toFixed(3));
  const hard=level==='hard';
  const index=Math.floor(rand()*30);
  if(index<3) return originals[index];
  const variant=index-3, kind=variant%9, treatment=Math.floor(variant/9);
  const x=f(.18,.82), y=f(.18,.82), u=f(.17,.83), v=f(.17,.83);
  const X=`(x-${x})`, Y=`(y-${y})`, U=`(x-${u})`, V=`(y-${v})`;
  const skew=f(.35,.8), width=hard?f(52,94):f(14,31);
  const freq=hard?f(17,30):f(6,12);
  const bump=(a,b,w,h=w)=>`exp(-${w}*${a}^2-${h}*${b}^2)`;
  const shapes=[
    ['saddle', `60+60*${X}*${Y}-150*(${X}^4+${Y}^4)`],
    ['ring', `28+65*exp(-${hard?140:54}*(${X}^2+${Y}^2-${f(.06,.15)})^2)`],
    ['fork', `30+55*exp(-${width}*(abs(${Y})-${skew}*abs(${X}))^2-8*${X}^2)`],
    ['mesa', `24+62*exp(-${hard?290:85}*(${X}^4+${Y}^4))`],
    ['twin-ridges', `28+57*max(${bump(`(${X}+${skew}*${Y})`,Y,width,5)},${bump(`(${U}-${skew}*${V})`,V,width,5)})`],
    ['crater', `30+76*${bump(X,Y,8)}-61*${bump(X,Y,width+18)}`],
    ['lattice', `57+19*cos(${freq}*${X})+17*cos(${freq}*(${Y}+${skew}*${X}))`],
    ['terraces', `35+56/(1+${hard?420:120}*${X}^4)+9*cos(${freq}*${Y})`],
    ['banana', `23+65*exp(-${width}*(${Y}-${f(.8,1.5)}*${X}^2)^2-10*${X}^2)`],
  ];
  const [shape, base]=shapes[kind];
  const overlays=[
    ['satellite', `+${f(15,30)}*${bump(U,V,width,width*2)}`],
    ['ravine', `-${f(14,29)}*exp(-${width}*(${U}+${skew}*${V})^2)+8*${Y}`],
    ['wave', `+${hard?f(14,22):f(7,12)}*sin(${freq}*${U}+cos(7*${V}))*cos(${freq}*${V})`],
  ];
  const [name, overlay]=overlays[treatment];
  // Hard mode keeps additional narrow local maxima even for broad shapes.
  const extra=hard?`+11*${bump(V,U,105,77)}`:'';
  return [shape+'-'+name,base+overlay+extra];
}

// Matérn 5/2 uses sqrt(5) / lengthScale.
const kernel = (p,q,rate) => {
  const r=Math.hypot(p.x-q.x,p.y-q.y)*rate;
  return (1+r+r*r/3)*Math.exp(-r);
};
function gp(observations, noisy, {absolute=false}={}) {
  const n=observations.length;
  const mean=observations.reduce((s,p)=>s+p.value,0)/n;
  const observedScale=Math.sqrt(observations.reduce((s,p)=>s+sq(p.value-mean),0)/n);
  // One or two similar observations should not create a map-wide claim
  // of near-certainty. Blend in a weak score-scale prior in the display.
  const typicalScale=16;
  const displayScale=absolute?Math.hypot(observedScale,typicalScale/Math.sqrt(n)):observedScale;
  const scale=noisy?Math.max(COMPLEX_NOISE_SD,displayScale):displayScale||1;
  const noiseVariance=noisy?sq(COMPLEX_NOISE_SD/scale):1e-6;
  const ys=observations.map(p=>(p.value-mean)/scale);
  function fit(rate) {
    const lower=[];
    for (let i=0;i<n;i++) {
      const row=[];
      for (let j=0;j<=i;j++) {
        let t=kernel(observations[i],observations[j],rate)+(i===j?noiseVariance:0);
        for (let k=0;k<j;k++) t-=row[k]*(i===j ? row[k] : lower[j][k]);
        row.push(i===j?Math.sqrt(Math.max(t,1e-12)):t/lower[j][j]);
      }
      lower.push(row);
    }
    const solve=b=>{
      const z=[];
      for (let i=0;i<n;i++) {
        let t=b[i];
        for (let j=0;j<i;j++) t-=lower[i][j]*z[j];
        z.push(t/lower[i][i]);
      }
      return z;
    };
    const z=solve(ys);
    // Negative log marginal likelihood, with a weak log-scale prior.
    const loss=z.reduce((sum,v,i)=>sum+.5*v*v+Math.log(lower[i][i]),sq(Math.log(rate/7)));
    return {rate,solve,z,loss};
  }
  let model=fit(7);
  // Keep the map and sparse or constant histories on the original prior.
  if(!absolute && n>=4 && observedScale>0) {
    for(const rate of [3,4.5,10,14,20,30,45]){
      const candidate=fit(rate);
      if(candidate.loss<model.loss) model=candidate;
    }
  }
  const {rate,solve,z}=model;
  const posterior=p=>{
    const v=solve(observations.map(q=>kernel(p,q,rate)));
    let m=0,s=1;
    for (let i=0;i<n;i++) { m+=z[i]*v[i]; s-=v[i]*v[i]; }
    return [m,Math.sqrt(Math.max(0,s))];
  };
  // In noisy mode compare with the best fitted latent value, not the
  // highest lucky measurement.
  if(absolute) return p=>{
    const [m,s]=posterior(p);
    const sd=s*scale;
    return {mean:m*scale+mean, sd, observationSD:noisy?Math.hypot(sd,COMPLEX_NOISE_SD):sd};
  };
  const best=Math.max(...(noisy?observations.map(p=>posterior(p)[0]):ys));
  return p=>[...posterior(p),best];
}
// App predictions accept only the player-supplied observations. Values and
// standard deviations are returned in original score units.
export function estimateField(observations, {noisy=false}={}) {
  const data=observations.filter(p=>[p.value,p.x,p.y].every(Number.isFinite));
  return data.length ? gp(data,noisy,{absolute:true}) : null;
}
const density=x=>Math.exp(-0.5*x*x)/Math.sqrt(2*Math.PI);
const cdf=x=>{
  const t=1/(1+.2316419*Math.abs(x));
  const tail=density(x)*t*(.31938153+t*(-.356563782+t*(1.781477937+t*(-1.821255978+1.330274429*t))));
  return x<0?tail:1-tail;
};
// Automatic mode chooses stages from the configured budget, not the
// objective or the player's scores. Explicit CPU choices remain available.
export function automaticPlan(budget) {
  if (!Number.isInteger(budget) || budget<3 || budget>50) return null;
  if (budget<=8) return {starts:Math.min(2,budget-1), refineFrom:Math.min(2,budget-1), probes:false,
    label:'短期型：初手を絞って早めに有望点を詰める'};
  if (budget<=20) return {starts:3, refineFrom:Math.ceil(budget*.5), probes:false,
    label:'バランス型：前半は別の山を探し、後半は有望点を詰める'};
  return {starts:5, refineFrom:Math.ceil(budget*.67), probes:true,
    label:'広域型：前半は山を見比べ、最後の約3分の1で詰める'};
}
export function automaticStage(budget, turn) {
  const plan=automaticPlan(budget) ?? automaticPlan(12);
  if(turn<plan.starts) return 'grid';
  if(turn>=plan.refineFrom) return 'gp-ei';
  if(plan.probes && (turn-plan.starts+1)%5===0) return 'grid';
  return 'gp-ucb';
}
export function suggestMove(strategy, observations=[], {seed='', turn=observations.length, budget, noisy=false}={}) {
  const isAuto=strategy==='auto';
  if(isAuto) {
    budget=automaticPlan(budget) ? budget : 12;
    strategy=automaticStage(budget,turn);
  }
  const seen=new Set(observations.map(p=>`${round(p.x)},${round(p.y)}`));
  const data=observations.filter(p=>Number.isFinite(p.value)&&Number.isFinite(p.x)&&Number.isFinite(p.y));
  const rand=rngFor(`${seed}:${strategy}:${turn}:cpu`);
  const fresh=(x,y)=>({x:round(x),y:round(y)});
  const valid=p=>!seen.has(`${p.x},${p.y}`);
  const random=()=>fresh(rand(),rand());
  const grid=()=>{
    // Radical-inverse coordinates sample uncovered cells without oracle calls.
    function inverse(k,base) { let x=0,f=1/base;while(k){x+=(k%base)*f;k=Math.floor(k/base);f/=base;}return x; }
    for (let k=Math.max(1,turn+1);k<turn+10020;k++) {
      const p=fresh(inverse(k,2),inverse(k,3));
      if(valid(p)) return p;
    }
    return random();
  };
  if(strategy==='grid') return grid();
  // A finite trial budget favors broad, separated starts and local refinement late.
  const shortGP=Number.isInteger(budget)&&budget>=3&&(strategy==='gp-ei'||strategy==='gp-ucb');
  if(shortGP && data.length<(isAuto?automaticPlan(budget).starts:Math.min(3,budget-1))) return grid();
  if(strategy==='random'||(!shortGP&&data.length<3)||data.length===0) {
    for(let i=0;i<256;i++){const p=random();if(valid(p))return p;}
    return grid();
  }
  let top=data.slice().sort((a,b)=>b.value-a.value)[0];
  if(noisy&&strategy==='hill') {
    const sums=new Map();
    for(const p of data){
      const key=`${round(p.x)},${round(p.y)}`;
      const row=sums.get(key)??{p,total:0,n:0};
      row.total+=p.value;
      row.n++;
      sums.set(key,row);
    }
    top=[...sums.values()].sort((a,b)=>b.total/b.n-a.total/a.n)[0].p;
  }
  if(strategy==='hill') {
    const radius=Math.max(.025,.3/Math.sqrt(1+turn/3));
    if(rand()<.14) { const p=random();if(valid(p))return p; }
    for(let i=0;i<100;i++){const p=fresh(top.x+(rand()-.5)*2*radius,top.y+(rand()-.5)*2*radius);if(valid(p))return p;}
    return grid();
  }
  const predict=gp(data.length>70?[...data.slice(-69),top]:data,noisy);
  const repeats=noisy?[...new Map(data.map(p=>[`${round(p.x)},${round(p.y)}`,fresh(p.x,p.y)])).values()]:[];
  if(noisy) top=repeats.reduce((a,b)=>predict(b)[0]>predict(a)[0]?b:a);
  const remaining = budget-turn;
  const squeeze = shortGP ? Math.max(0,1-remaining/Math.max(4,Math.ceil(budget*.60))) : 0;
  const count=960;
  const globals=Math.round(count*(.75-.45*squeeze));
  let best=null,max=-Infinity;
  function consider(p,repeat=false){
    if(!repeat&&!valid(p))return;
    const [m,s,b]=predict(p), adjusted=s*(1-.76*squeeze), delta=m-b-.02*(1-squeeze);
    const score=shortGP&&remaining<=1 ? m+(strategy==='gp-ucb' ? .25*s : 0) :
      strategy==='gp-ucb' ? m+(2-.7*squeeze)*s :
      (adjusted>1e-8?delta*cdf(delta/adjusted)+adjusted*density(delta/adjusted):Math.max(0,delta));
    if(score>max){max=score;best=p;}
  }
  for(let i=0;i<count;i++){
    const radius=shortGP ? [.28,.13,.055,.022][(i-globals)&3]*(1-.25*squeeze) : .11;
    consider(i<globals?random():fresh(top.x+(rand()-.5)*2*radius,top.y+(rand()-.5)*2*radius));
  }
  for(const p of repeats) consider(p,true);
  // Refine the acquisition maximum down to the arena's coordinate precision.
  for(const step of [.032,.016,.008,.004,.002,.001]){
    if(!best) break;
    const center=best;
    for(const dx of [-step,0,step]) for(const dy of [-step,0,step]){
      if(dx||dy) consider(fresh(center.x+dx,center.y+dy));
    }
  }
  return best??grid();
}

/** Find the best evaluated coordinate, ignoring observation noise at settlement. */
export function bestTrial(trials, evaluate) {
  let top = null;
  for (const trial of trials) {
    const value = evaluate ? evaluate(trial.x, trial.y) : trial.value;
    if (top === null || value > top.value) top = {...trial, value};
  }
  return top;
}
