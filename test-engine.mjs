import test from 'node:test';
import assert from 'node:assert/strict';
import {compileFormula,makeObjective,suggestMove,automaticPlan,automaticStage,estimateField,bestTrial} from './engine.mjs';

test('formulas obey precedence and generated values are replayable',()=>{
  assert.equal(compileFormula('max(x,y) - -x^2 + min(3, sqrt(4)) ')(.5,.7),2.95);
  for (const level of ['easy','normal','hard']) {
    const families=new Set();
    for(let key=0;key<600;key++){
      const opts={difficulty:level,seed:'test-'+key};
      const a=makeObjective(opts), b=makeObjective(opts);
      families.add(a.family);
      assert.equal(a.formula,b.formula);
      assert.equal(a.evaluate(.31,.82),b.evaluate(.31,.82));
      assert.equal(a.evaluate(0,0),compileFormula(a.formula)(0,0));
      for(let i=0;i<=10;i++)for(let j=0;j<=10;j++) assert.ok(Number.isFinite(a.evaluate(i/10,j/10)));
    }
    assert.equal(families.size,level==='easy'?3:30);
  }
});

test('custom formula permits safe functions and rejects singular or executable input',()=>{
  assert.equal(makeObjective({formula:'exp(-x^2-y^2) / (x+1)'}).evaluate(0,0),1);
  for(const s of ['1/(x-.3141)','sqrt(x-1)','exp(54)','x^0.5','x^99','constructor(x)','x;alert(1)','x+=y','y[0]','sqrt(x,y)','1e+99','1/exp(-900)'])
    assert.throws(()=>compileFormula(s),s);
  assert.throws(()=>compileFormula('x+y')(-0.01,0));
});

test('each solver proposes reproducible on-grid fresh points using only its own data',()=>{
  for(const strategy of ['random','grid','hill','gp-ei','gp-ucb']){
    const history=[], points=new Set();
    for(let turn=0;turn<30;turn++) {
      const opts={seed:'fixture',turn};
      const p=suggestMove(strategy,history,opts);
      assert.deepEqual(p,suggestMove(strategy,history,opts));
      assert.ok(p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
      const key=JSON.stringify(p);
      assert.ok(!points.has(key));
      points.add(key);
      history.push({...p,value:10-(p.x-.4)**2-(p.y-.6)**2});
    }
    if(strategy.startsWith('gp-')) assert.ok(Math.max(...history.map(p=>p.value))>9.99);
  }
});

 test('versioned seeds preserve the original three families',()=>{
  for(const difficulty of ['easy','normal','hard']){
    const seen=new Set();
    for(let k=0;k<100;k++) {
      const opts={difficulty,seed:'saved-'+k};
      const old=makeObjective({...opts,version:1});
      seen.add(old.family);
      if(difficulty==='easy') assert.equal(old.formula,makeObjective(opts).formula);
    }
    assert.equal(seen.size,3);
  }
});

test('budget-aware GP starts spread out and concentrates near an observed peak on the last trial',()=>{
  for (const strategy of ['gp-ei','gp-ucb']) {
    const seed='short-trial';
    const observations=[];
    const goal=(x,y)=>10-(x-.41)**2-(y-.63)**2;
    for(let turn=0;turn<12;turn++){
      const opt={seed,turn,budget:12};
      const p=suggestMove(strategy,observations,opt);
      assert.deepEqual(p,suggestMove(strategy,observations,opt));
      assert.ok(!observations.some(q=>q.x===p.x&&q.y===p.y));
      if(turn===11) assert.ok(Math.hypot(p.x-.41,p.y-.63)<.20);
      observations.push({...p,value:goal(p.x,p.y)});
    }
    assert.ok(Math.hypot(observations[0].x-observations[1].x,observations[0].y-observations[1].y)>.25);
  }
});

test('automatic CPU follows distinct stage plans and produces fresh moves at every budget',()=>{
  for(const [budget,starts,refine] of [[3,2,2],[8,2,2],[9,3,5],[12,3,6],[20,3,10],[21,5,15],[50,5,34]]){
    const plan=automaticPlan(budget);
    assert.equal(plan.starts,starts);
    assert.equal(plan.refineFrom,refine);
    assert.equal(automaticStage(budget,starts-1),'grid');
    assert.equal(automaticStage(budget,starts),starts===refine?'gp-ei':'gp-ucb');
    assert.equal(automaticStage(budget,budget-1),'gp-ei');
    const observations=[];
    for(let turn=0;turn<budget;turn++){
      const opts={seed:'auto-fixture',budget,turn};
      const p=suggestMove('auto',observations,opts);
      assert.ok(!observations.some(q=>q.x===p.x&&q.y===p.y));
      assert.deepEqual(p,suggestMove('auto',observations,opts));
      observations.push({...p,value:1-(p.x-.3)**2-(p.y-.7)**2});
    }
  }
  assert.equal(automaticStage(50,9),'grid');
  assert.equal(automaticPlan(NaN),null);
});

test('Complex repeats vary independently, replay by seed and keep the true terrain fixed',()=>{
  const opts={difficulty:'complex',seed:'noisy-fixture'};
  const a=makeObjective(opts), b=makeObjective(opts), truth=a.evaluate(.5,.5);
  assert.equal(a.noiseLimit,12);
  assert.equal(a.formula,b.formula);
  assert.equal(a.evaluate(.5,.5),compileFormula(a.formula)(.5,.5));
  const observed=new Set();
  for(let turn=0;turn<40;turn++){
    const options={side:'player',turn};
    const score=a.observe(.5,.5,options);
    observed.add(score);
    assert.equal(score,b.observe(.5,.5,options));
    assert.notEqual(score,a.observe(.5,.5,{...options,side:'cpu'}));
    assert.ok(Math.abs(score-truth)<=a.noiseLimit);
    assert.equal(a.evaluate(.5,.5),truth);
  }
  assert.equal(observed.size,40);
  for(const difficulty of ['easy','normal','hard']){
    const o=makeObjective({difficulty,seed:opts.seed});
    assert.equal(o.noiseLimit,0);
    assert.equal(o.observe(.5,.5,{side:'cpu',turn:12}),o.evaluate(.5,.5));
  }
});

test('Complex GP handles repeated observations and can sample an observed point again',()=>{
  const o=makeObjective({difficulty:'complex',seed:'repeat-fixture'});
  for(const strategy of ['auto','gp-ei','gp-ucb','hill','grid','random']){
    const observations=[];
    for(let turn=0;turn<12;turn++){
      const options={noisy:true,seed:'repeat-fixture',turn,budget:12};
      const p=suggestMove(strategy,observations,options);
      assert.deepEqual(p,suggestMove(strategy,observations,options));
      assert.ok(p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
      observations.push({...p,value:o.observe(p.x,p.y,{side:'cpu',turn})});
    }
  }
  const samePoint=[...Array.from({length:7}, (_,i)=>({x:.5,y:.5,value:60+(i%3)-1})),
    {x:.1,y:.1,value:12},{x:.9,y:.1,value:12},{x:.9,y:.9,value:12},{x:.1,y:.9,value:12}];
  const options={noisy:true,seed:'repeat-fixture',turn:11,budget:12};
  assert.deepEqual(suggestMove('gp-ei',samePoint,options),{x:.5,y:.5});
  assert.notDeepEqual(suggestMove('gp-ei',samePoint,{...options,noisy:false}),{x:.5,y:.5});
});

test('prediction reports original score units and distinguishes terrain from observation noise',()=>{
  assert.equal(estimateField([]),null);
  const data=[{x:.2,y:.2,value:40},{x:.75,y:.67,value:72},{x:.1,y:.8,value:23}];
  const exact=estimateField(data);
  assert.ok(Math.abs(exact(data[1]).mean-72)<.001);
  assert.ok(exact(data[1]).sd<exact({x:.7,y:.1}).sd);
  const noise=estimateField([...data,{x:.75,y:.67,value:62}],{noisy:true})(data[1]);
  assert.ok(noise.mean>62&&noise.mean<72);
  assert.ok(noise.sd>0&&noise.observationSD>noise.sd);
  assert.ok(Math.abs(noise.observationSD**2-noise.sd**2-24)<1e-10);
});

test('settlement ignores lucky observations and repeated draws',()=>{
  const p=[{x:.2,y:0,value:31},{x:.8,y:0,value:6},{x:.2,y:0,value:99}];
  const c=[{x:.6,y:0,value:85}];
  const truth=x=>x*10;
  assert.ok(bestTrial(p).value>bestTrial(c).value);
  assert.equal(bestTrial(p,truth).x,.8);
  assert.ok(bestTrial(p,truth).value>bestTrial(c,truth).value);
  assert.ok(bestTrial(p.slice(0,1),truth).value<bestTrial(c,truth).value);
  assert.equal(bestTrial(p,truth).value,bestTrial([{x:.8,y:0,value:-999}],truth).value);
  assert.equal(p[1].value,6);
  assert.equal(bestTrial([]),null);
});

test('last EI move refines a smooth peak to arena precision at different spacings',()=>{
  for(const spacing of [.1,.2]){
    const data=[];
    for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++){
      if(i||j) data.push({x:.5+i*spacing,y:.5+j*spacing,value:-i*i-j*j});
    }
    assert.deepEqual(suggestMove('gp-ei',data,{budget:25}),{x:.5,y:.5});
  }
});
