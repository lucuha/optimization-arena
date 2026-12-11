import {makeObjective, suggestMove} from './engine.mjs';

const $ = id => document.getElementById(id);
const svg = $('map');
const ns = 'http://www.w3.org/2000/svg';
const size = 1000;
const score = new Intl.NumberFormat('ja-JP', {maximumSignificantDigits: 7});
let game;
const fmt = n => n == null ? '—' : score.format(n);
const best = list => list.reduce((a,b) => !a || b.value > a.value ? b : a, null);
const k = ({x,y}) => `${x},${y}`;
const coord = ({x,y}) => `${x.toFixed(3)}, ${y.toFixed(3)}`;
const node = (tag, attrs) => {
  const el = document.createElementNS(ns,tag);
  for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
  return el;
};
const point = (p, cls, r) => node('circle',{cx:p.x*size,cy:(1-p.y)*size,r,class:cls});
const search = new URLSearchParams(location.search);
if (['easy','normal','hard'].includes(search.get('difficulty'))) $('difficulty').value = search.get('difficulty');
if (search.get('seed')) $('seed').value = search.get('seed').slice(0,80);
$('difficulty').addEventListener('change', () => { $('custom').open = $('difficulty').value === 'custom'; });

function plots() {
  svg.replaceChildren();
  if (game.revealed) drawHeat();
  for (const [list, cls] of [[game.player,'player-point'],[game.cpu,'cpu-point']]) {
    for (const p of list) svg.append(point(p,cls,13));
    if (list.length) svg.append(point(best(list),cls+' best-point',19));
  }
  const xy = read();
  if (xy && game.player.length < game.budget) svg.append(point(xy,'selected-point',20));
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
function drawHeat() {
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
  svg.append(group,point(max,'peak-point',18));
  const detail = document.createElement('div');
  const label = document.createElement('p');
  label.textContent = `地形の目安（40×40の格子）: 最大 ${fmt(max.value)}  @  ${coord(max)}。厳密な最大値ではありません。`;
  const formula=document.createElement('code');
  formula.style.overflowWrap='anywhere';
  formula.textContent=game.obj.formula;
  const seed=document.createElement('p');
  seed.textContent=`シード: ${game.obj.seed}`;
  detail.append(label,formula,seed);
  if (game.difficulty !== 'custom') {
    const link=document.createElement('a');
    link.href='?'+new URLSearchParams({difficulty:game.difficulty,seed:game.obj.seed});
    link.textContent='同じ地形をもう一度';
    detail.append(link);
  }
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
    const obj = makeObjective({difficulty:difficulty==='custom'?'normal':difficulty,seed,formula});
    game={obj,seed,budget,difficulty,strategy:$('strategy').value,player:[],cpu:[],revealed:false};
  } catch(err) {
    $('setup-error').textContent=err.message || String(err);
    return;
  }
  $('setup-panel').hidden=true; $('game').hidden=false;
  $('history').replaceChildren();
  $('result').hidden=true; $('result').replaceChildren(); $('reveal').hidden=true;
  $('submit').disabled=$('x').disabled=$('y').disabled=false;
  $('player-best').textContent=$('cpu-best').textContent='—';
  $('round').textContent=`0 / ${budget}`;
  $('status').textContent='座標を選んで最初の試行を始めてください。';
  place(.5,.5);
  $('x').focus({preventScroll:true});
  $('game').scrollIntoView({block:'start'});
});
svg.addEventListener('pointerup', e => {
  if (!game || game.player.length>=game.budget) return;
  const box=svg.getBoundingClientRect();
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
    const cpu = suggestMove(game.strategy,game.cpu,{seed:game.seed+'/cpu',turn:game.cpu.length});
    const p={...xy,value:game.obj.evaluate(xy.x,xy.y)}, c={...cpu,value:game.obj.evaluate(cpu.x,cpu.y)};
    if (![p.value,c.value].every(Number.isFinite)) throw Error('この座標で有限のスコアが得られませんでした。');
    game.player.push(p);game.cpu.push(c);
    const n=game.player.length;
    $('round').textContent=`${n} / ${game.budget}`;
    const a=best(game.player).value,b=best(game.cpu).value;
    $('player-best').textContent=fmt(a);$('cpu-best').textContent=fmt(b);
    const row=document.createElement('tr');
    for (const value of [n,coord(p),fmt(p.value),coord(c),fmt(c.value)]) {
      const td=document.createElement('td');td.textContent=value;row.append(td);
    }
    $('history').prepend(row);
    $('status').textContent=`第${n}試行: あなた ${fmt(p.value)}、CPU ${fmt(c.value)}`;
    if(n===game.budget) {
      game.verdict=document.createElement('strong');
      game.verdict.textContent=a===b?'引き分け':a>b?'あなたの勝ち！':'CPUの勝ち';
      $('result').replaceChildren(game.verdict);
      $('result').hidden=$('reveal').hidden=false;
      $('submit').disabled=$('x').disabled=$('y').disabled=true;
      $('reveal').focus({preventScroll:true});
    }
    plots();
  } catch(err) { $('status').textContent=err.message || String(err); }
});
$('reveal').addEventListener('click',()=>{if(game && game.player.length===game.budget){game.revealed=true;plots();$('reveal').hidden=true;}});
$('restart').addEventListener('click',()=>{
  game=null;$('game').hidden=true;$('setup-panel').hidden=false;$('start').focus();
});
