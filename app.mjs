import {makeObjective, suggestMove, automaticPlan} from './engine.mjs';

const $ = id => document.getElementById(id);
const svg = $('map');
const ns = 'http://www.w3.org/2000/svg';
const size = 1000;
const score = new Intl.NumberFormat('ja-JP', {maximumSignificantDigits: 7});
let game;
let replayFrame=null, replayTimer=null;
let plotMarks=[];
const tooltip = $('point-tooltip');
const hideTooltip = () => { tooltip.hidden=true; };
const fmt = n => n == null ? '—' : score.format(n);
const best = list => list.reduce((a,b) => !a || b.value > a.value ? b : a, null);
const k = ({x,y}) => `${x},${y}`;
const axes = ({x,y}) => `X ${x.toFixed(3)} / Y ${y.toFixed(3)}`;
const coord = ({x,y}) => `${x.toFixed(3)}, ${y.toFixed(3)}`;
const node = (tag, attrs) => {
  const el = document.createElementNS(ns,tag);
  for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
  return el;
};
const point = (p, cls, r, alpha) => node('circle',{
  cx:p.x*size,cy:(1-p.y)*size,r,class:cls,...(alpha == null ? {} : {'fill-opacity':alpha})
});
const storageKey = 'optimization-arena:last-match:v1';
function showPrevious(match) {
  if (!match || !Number.isFinite(match.player) || !Number.isFinite(match.cpu)) return;
  const heading = document.createElement('strong');
  heading.textContent = '前回の対戦 · '+verdict(match.player,match.cpu);
  const line = document.createElement('span');
  line.textContent = `あなた ${fmt(match.player)} ／ CPU ${fmt(match.cpu)}（${match.rounds}試行）`;
  $('previous-match').replaceChildren(heading,line);
  $('previous-match').hidden=false;
}
const verdict = (p,c) => p===c ? '引き分け' : p>c ? 'あなたの勝ち！' : 'CPUの勝ち';
try { showPrevious(JSON.parse(localStorage.getItem(storageKey))); } catch {}
$('opacity-floor').addEventListener('input',()=>{
  $('opacity-value').textContent=$('opacity-floor').value+'%';
  if(game) plots();
});
const search = new URLSearchParams(location.search);
if (['easy','normal','hard'].includes(search.get('difficulty'))) $('difficulty').value = search.get('difficulty');
if (search.get('seed')) $('seed').value = search.get('seed').slice(0,80);
$('difficulty').addEventListener('change', () => { $('custom').open = $('difficulty').value === 'custom'; });

function describeStrategy(){
  const label=$('strategy').value==='auto' ? automaticPlan($('budget').valueAsNumber)?.label : '';
  $('strategy-plan').textContent=label ?? '';
  $('strategy-plan').hidden=!label;
}
$('strategy').addEventListener('change',describeStrategy);
$('budget').addEventListener('input',describeStrategy);
describeStrategy();

function plots() {
  hideTooltip();
  for(const child of Array.from(svg.children)) if(child!==game.terrain?.layer) child.remove();
  const heatVisible=game.revealed;
  $('peak-legend').hidden=!heatVisible;
  if(game.player.length===game.budget) {
    $('reveal').textContent=heatVisible?'地形を隠す':'関数と地形を表示';
    $('reveal').setAttribute('aria-pressed',String(heatVisible));
    $('reveal').hidden=false;
  }
  if (heatVisible && !game.terrain) game.terrain=buildTerrain();
  if(game.terrain){
    if(heatVisible && !game.terrain.layer.parentNode) svg.prepend(game.terrain.layer);
    if(!heatVisible) game.terrain.layer.remove();
  }
  const max=heatVisible?game.terrain.peak:null;
  const shown=replayFrame===null?game.player:game.player.slice(0,replayFrame);
  const topPoint=best(shown);
  const marks=shown.map((p,i)=>({p,cls:'player-point',turn:i+1,who:'あなた',top:p===topPoint,latest:i===shown.length-1}));
  if(replayFrame!==null){
    const cpu=game.cpu.slice(0,replayFrame), cpuBest=best(cpu);
    marks.push(...cpu.map((p,i)=>({p,cls:'cpu-point',turn:i+1,who:'CPU',top:p===cpuBest,latest:i===cpu.length-1})));
  }
  $('replay-cpu-legend').hidden=replayFrame===null;
  plotMarks=marks;
  const scores = (replayFrame===null?game.player:[...game.player,...game.cpu]).map(p=>p.value);
  const lo=Math.min(...scores), hi=Math.max(...scores);
  const floor = Number($('opacity-floor').value)/100;
  for (const [i,{p,cls,top,who,turn}] of marks.sort((a,b)=>a.p.value-b.p.value).entries()) {
    const alpha = hi>lo ? floor+(1-floor)*(p.value-lo)/(hi-lo) : 1;
    const marker = point(p,cls+(top?' best-point':''),top?17:13,alpha);
    marker.dataset.mark=String(i);
    marker.setAttribute('tabindex','0');
    marker.setAttribute('role','img');
    marker.setAttribute('aria-label',`${who} 第${turn}回、得点 ${fmt(p.value)}、座標 ${coord(p)}`);
    svg.append(marker);
  }
  for (const {p,latest} of marks) if (latest) svg.append(point(p,'last-point',24));
  const xy = read();
  if (xy && game.player.length < game.budget) svg.append(point(xy,'selected-point',20));
  if (max) renderPeak(max);
  else if(game.terrain?.detail?.isConnected) $('result').replaceChildren(game.verdict);
}

function read() {
  const x = $('x').valueAsNumber, y = $('y').valueAsNumber;
  if (![x,y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return null;
  return {x:Math.round(x*1000)/1000,y:Math.round(y*1000)/1000};
}
function place(x,y) {
  $('x').value = Math.max(0,Math.min(1,x)).toFixed(3);
  $('y').value = Math.max(0,Math.min(1,y)).toFixed(3);
  plots();
}
function buildTerrain() {
  const cells=40, points=[];
  for(let j=0;j<cells;j++) for(let i=0;i<cells;i++) {
    const x=(i+.5)/cells, y=1-(j+.5)/cells;
    points.push({i,j,x,y,value:game.obj.evaluate(x,y)});
  }
  const group = node('g',{class:'heat','aria-hidden':'true'});
  const max = best(points);
  const min = Math.min(...points.map(p=>p.value));
  for(const q of points) {
    const t=max.value>min ? (q.value-min)/(max.value-min) : .5;
    group.append(node('rect',{x:q.i*size/cells,y:q.j*size/cells,width:size/cells,height:size/cells,
      fill:`hsl(${230-185*t} 70% ${24+38*t}%)`}));
  }
  const boundaries=Array.from({length:cells+1},(_,i)=>i/cells).flatMap(u=>
    [[u,0],[u,1],[0,u],[1,u]].map(([x,y])=>({x,y,value:game.obj.evaluate(x,y)})));
  let peak=best([max,...boundaries,...game.player]);
  for(let step=1/cells;step>=.0001;step*=.25) {
    const candidates=[];
    for(let dx=-3;dx<=3;dx++) for(let dy=-3;dy<=3;dy++) {
      const x=Math.max(0,Math.min(1,peak.x+dx*step));
      const y=Math.max(0,Math.min(1,peak.y+dy*step));
      candidates.push({x,y,value:game.obj.evaluate(x,y)});
    }
    peak=best([peak,...candidates]);
  }
  return {layer:group,peak};
}
function renderPeak(max) {
  svg.append(point(max,'peak-point',18));
  if(game.terrain.detail?.isConnected) return;
  const detail = document.createElement('div');
  const label = document.createElement('p');
  label.textContent = `地形の推定最大：${fmt(max.value)} 点 · ${axes(max)}（格子探索と周辺の精査による近似）`;
  const formula=document.createElement('code');
  formula.style.overflowWrap='anywhere';
  formula.textContent=game.obj.formula;
  const seed=document.createElement('p');
  seed.textContent=`シード: ${game.obj.seed}`;
  detail.append(label,formula,seed);
  if (game.difficulty !== 'custom') {
    const link=document.createElement('a');
    link.href='?'+new URLSearchParams({difficulty:game.difficulty,seed:game.obj.seed,v:String(game.version)});
    link.textContent='同じ地形をもう一度';
    detail.append(link);
  }
  game.terrain.detail=detail;
  $('result').replaceChildren(game.verdict,detail);
}

$('setup').addEventListener('submit', e => {
  e.preventDefault();
  const difficulty = $('difficulty').value;
  const budget = $('budget').valueAsNumber;
  const chosenSeed = $('seed').value.trim();
  const seed = chosenSeed || Array.from(crypto.getRandomValues(new Uint32Array(2)), x=>x.toString(36)).join('-');
  const formula = difficulty === 'custom' ? $('formula').value.trim() : '';
  $('setup-error').textContent='';
  try {
    if (!Number.isInteger(budget) || budget < 3 || budget > 50) throw Error('試行回数は3〜50の整数で指定してください。');
    if (difficulty === 'custom' && !formula) throw Error('自由設定では数式を入力してください。');
    const version = chosenSeed && chosenSeed===search.get('seed') &&
      difficulty===search.get('difficulty') && search.get('v')!=='2' ? 1 : 2;
    const obj = makeObjective({difficulty:difficulty==='custom'?'normal':difficulty,seed,formula,version});
    game={obj,seed,version,budget,difficulty,strategy:$('strategy').value,player:[],cpu:[],revealed:false};
  } catch(err) {
    $('setup-error').textContent=err.message || String(err);
    return;
  }
  stopReplay(); replayFrame=null; $('replay').hidden=true;
  $('setup-panel').hidden=true; $('game').hidden=false;
  $('history').replaceChildren();
  $('latest-trial').hidden=true; $('latest-trial').replaceChildren();
  $('result').hidden=true; $('result').replaceChildren(); $('reveal').hidden=true;
  $('submit').disabled=$('x').disabled=$('y').disabled=false;
  $('player-best').textContent=$('cpu-best').textContent='—';
  $('player-best-xy').textContent='座標 —';
  $('round').textContent=`0 / ${budget}`;
  $('status').textContent='座標を選んで最初の試行を始めてください。';
  place(.5,.5);
  $('x').focus({preventScroll:true});
  $('game').scrollIntoView({block:'start'});
});
function showTooltip(mark, box) {
  const frame=svg.parentElement.getBoundingClientRect();
  const {p}=mark;
  const matches=plotMarks.filter(m=>k(m.p)===k(p));
  tooltip.replaceChildren(...matches.map(({p,who,turn})=>{
    const row=document.createElement('div');
    row.textContent=`${who} · 第${turn}回：${fmt(p.value)} 点`;
    return row;
  }));
  tooltip.hidden=false;
  const width=tooltip.offsetWidth,height=tooltip.offsetHeight;
  const x=box.left-frame.left+p.x*box.width;
  const y=box.top-frame.top+(1-p.y)*box.height;
  tooltip.style.left=Math.max(0,Math.min(x-width/2,frame.width-width))+'px';
  tooltip.style.top=(y>height+10?y-height-8:y+10)+'px';
}
function nearPoint(e,box) {
  const radius=e.pointerType==='touch'?19:11;
  let nearest=null, min=radius;
  for (const mark of plotMarks) {
    const p=mark.p;
    const d=Math.hypot(e.clientX-box.left-p.x*box.width,e.clientY-box.top-(1-p.y)*box.height);
    if (d<=min) { nearest=mark;min=d; }
  }
  return nearest;
}
svg.addEventListener('pointermove',e=>{
  if (!game || e.pointerType==='touch') return;
  const box=svg.getBoundingClientRect(), mark=nearPoint(e,box);
  if(mark) showTooltip(mark,box); else hideTooltip();
});
svg.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch') hideTooltip();});
svg.addEventListener('focusin',e=>{
  const mark=plotMarks[Number(e.target.dataset.mark)];
  if(mark) showTooltip(mark,svg.getBoundingClientRect());
});
svg.addEventListener('focusout',hideTooltip);
svg.addEventListener('keydown',e=>{if(e.key==='Escape') hideTooltip();});
svg.addEventListener('pointerup', e => {
  if (!game) return;
  const box=svg.getBoundingClientRect(), mark=nearPoint(e,box);
  if (e.pointerType==='touch' && mark) {showTooltip(mark,box);return;}
  if(game.player.length>=game.budget){if(!mark) hideTooltip();return;}
  place((e.clientX-box.left)/box.width,1-(e.clientY-box.top)/box.height);
});
for (const id of ['x','y']) $(id).addEventListener('input',()=>{if(game) plots();});
$('guess').addEventListener('submit', e => {
  e.preventDefault();
  if (!game || game.player.length>=game.budget) return;
  const xy=read();
  if (!xy) return;
  if (game.player.some(p=>k(p)===k(xy))) {
    $('status').textContent='その座標は試行済みです。別の座標を選んでください。'; return;
  }
  try {
    const cpu = suggestMove(game.strategy,game.cpu,{seed:game.seed+'/cpu',turn:game.cpu.length,budget:game.budget});
    const p={...xy,value:game.obj.evaluate(xy.x,xy.y)}, c={...cpu,value:game.obj.evaluate(cpu.x,cpu.y)};
    if (![p.value,c.value].every(Number.isFinite)) throw Error('この座標で有限のスコアが得られませんでした。');
    game.player.push(p);game.cpu.push(c);
    const n=game.player.length;
    $('round').textContent=`${n} / ${game.budget}`;
    const pBest=best(game.player), cBest=best(game.cpu);
    const a=pBest.value,b=cBest.value;
    $('player-best-xy').textContent=axes(pBest);
    $('player-best').textContent=fmt(a);$('cpu-best').textContent=fmt(b);
    const row=document.createElement('tr');
    for (const value of [n,coord(p),fmt(p.value),fmt(c.value)]) {
      const td=document.createElement('td');td.textContent=value;row.append(td);
    }
    row.classList.add('latest-row');
    $('history').querySelector('.latest-row')?.classList.remove('latest-row');
    $('history').prepend(row);
    showTrial(n,p,c);
    $('status').textContent='';
    if(n===game.budget) {
      game.verdict=document.createElement('strong');
      game.verdict.textContent=verdict(a,b);
      const match={player:a,cpu:b,rounds:n};
      showPrevious(match);
      try { localStorage.setItem(storageKey,JSON.stringify(match)); } catch {}
      $('result').replaceChildren(game.verdict);
      $('result').hidden=$('reveal').hidden=false;
      $('submit').disabled=$('x').disabled=$('y').disabled=true;
      $('reveal').focus({preventScroll:true});
    }
    if(n===game.budget) { openReplay(); } else { plots(); }
  } catch(err) { $('status').textContent=err.message || String(err); }
});
function showTrial(n,p,c,replaying=false) {
  const heading=document.createElement('strong');
  heading.textContent=`${replaying?'リプレイ':'直前の試行'} · 第${n}回`;
  const yours=document.createElement('span');
  const theirs=document.createElement('span');
  yours.textContent=`あなた ${fmt(p.value)}  ·  (${coord(p)})`;
  theirs.textContent=`CPU ${fmt(c.value)}`;
  $('latest-trial').hidden=false;
  $('latest-trial').replaceChildren(heading,yours,theirs);
}
function stopReplay() {
  if(replayTimer!==null) clearInterval(replayTimer);
  replayTimer=null;
  $('replay-play').textContent='再生';
}
function drawReplayChart(n){
  const chart=$('replay-chart'), layout={left:73,right:502,top:18,bottom:128};
  chart.replaceChildren();
  const values=[...game.player,...game.cpu].map(p=>p.value);
  const lo=Math.min(...values),hi=Math.max(...values);
  const x=i=>layout.left+(layout.right-layout.left)*i/(game.budget-1);
  const y=v=>layout.bottom-(layout.bottom-layout.top)*(hi===lo?.5:(v-lo)/(hi-lo));
  const label=(content,x,y,anchor='start')=>{
    const t=node('text',{x,y,'text-anchor':anchor,class:'replay-label'});
    t.textContent=content;
    chart.append(t);
  };
  for(const t of [0,.5,1]){
    const v=lo+(hi-lo)*t, yy=hi===lo?layout.bottom-(layout.bottom-layout.top)*t:y(v);
    chart.append(node('line',{x1:layout.left,x2:layout.right,y1:yy,y2:yy,class:'replay-grid'}));
    if(hi!==lo||t===.5) label(fmt(v),layout.left-6,yy+4,'end');
  }
  label('第1回',layout.left,150);
  label(`第${game.budget}回`,layout.right,150,'end');
  for(const [list,cls] of [[game.player,'replay-you'],[game.cpu,'replay-cpu']]){
    let top=-Infinity;
    const coords=list.slice(0,n).map((p,i)=>{top=Math.max(top,p.value);return [x(i),y(top)];});
    chart.append(node('polyline',{points:coords.map(p=>p.join(',')).join(' '),class:cls}));
    const [cx,cy]=coords.at(-1);
    chart.append(node('circle',{cx,cy,r:4,class:cls}));
  }
}
function showReplay(n) {
  if(!game || game.player.length!==game.budget) return;
  const final=n===game.budget;
  replayFrame=n;
  $('replay-frame').value=n;
  $('replay-progress').textContent=`${n} / ${game.budget}`;
  const a=game.player[n-1],b=game.cpu[n-1];
  const pBest=best(game.player.slice(0,n)), cBest=best(game.cpu.slice(0,n));
  $('round').textContent=`${n} / ${game.budget}`;
  $('player-best').textContent=fmt(pBest.value);
  $('cpu-best').textContent=fmt(cBest.value);
  $('player-best-xy').textContent=axes(pBest);
  showTrial(n,a,b,!final);
  $('replay-scores').textContent=`第${n}回の得点　あなた ${fmt(a.value)} ／ CPU ${fmt(b.value)}（${axes(b)}）`;
  drawReplayChart(n);
  plots();
  if(final) stopReplay();
}
function playReplay(){
  stopReplay();
  const n=Number($('replay-frame').value);
  if(n>=game.budget) showReplay(1); else showReplay(n);
  $('replay-play').textContent='一時停止';
  const delay=Math.max(220,Math.min(650,Math.round(6600/game.budget)));
  replayTimer=setInterval(()=>showReplay(Number($('replay-frame').value)+1),delay);
}
function openReplay(){
  $('replay').hidden=false;
  $('replay-frame').max=game.budget;
  showReplay(game.budget);
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches) playReplay();
}
$('replay-play').addEventListener('click',()=>{if(replayTimer!==null) stopReplay(); else if(game) playReplay();});
$('replay-frame').addEventListener('input',()=>{stopReplay();showReplay(Number($('replay-frame').value));});
$('replay-end').addEventListener('click',()=>{if(game) showReplay(game.budget);});
$('reveal').addEventListener('click',()=>{
  if(game && game.player.length===game.budget){
    game.revealed=!game.revealed; plots();
  }
});
$('restart').addEventListener('click',()=>{
  stopReplay(); replayFrame=null;
  game=null;$('game').hidden=true;$('setup-panel').hidden=false;$('start').focus();
});
