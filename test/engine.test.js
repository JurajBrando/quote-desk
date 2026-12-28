const t=require('node:test'),a=require('node:assert/strict'),E=require('../public/engine.js'),S=require('../public/samples.js');
const run=(i,ch=q=>q,items=S.SAMPLE_PRICES)=>{const q=ch({...E.clean(S.SAMPLES[i].reading),discount:0,vat:23});return E.price(q,items,{markup:25})};
const near=(x,y)=>a.ok(Math.abs(x-y)<1e-6,`${x} vs ${y}`);
t('numbers',()=>{for(const[s,v]of[['1 234,50',1234.5],['1,234.50',1234.5],['1.234,50',1234.5],['2,6',2.6],['€ 12.5',12.5],['abc',null],['',null],['1/7',null],[0,0],['1\u00a0500',1500]])a.equal(E.num(s),v,s)});
t('formulas',()=>{near(E.calc('2*(3+4)-6/2',{}).value,11);near(E.calc('-2*3+ceil(1.2)',{}).value,-4);near(E.calc('8/2/2',{}).value,2);
 for(const f of['constructor(1)','__proto__','a.b','1+','2 3','alert(1)','','1/0','x=1','toString'])a.equal(E.calc(f,{}).value,null,f);a.deepEqual(E.calc('a*2+b',{a:null,b:1}).missing,['a'])});
t('plan: wall area and slab',()=>{const p=run(0);near(p.lines[0].raw,3.6);near(p.lines[3].raw,(12+6.8)*2.6-2.88-1.89);a.equal(p.lines[3].qty,46.316);a.ok(p.checks.every(c=>c.pass));a.equal(p.ready,false);a.deepEqual(p.flags.map(f=>f.kind).sort(),['assumed','unsure'])});
t('plan ready once confirmed',()=>{const p=run(0,q=>{q.measures.forEach(m=>m.ok=true);q.lines.forEach(l=>l.ok=true);return q});a.ok(p.ready);near(p.gross,E.cents(p.net+p.vat));near(p.sub,E.cents(p.lines.reduce((s,l)=>s+l.total,0)))});
t('a misread dimension is caught by the sum check',()=>{const p=run(0,q=>{q.measures.find(m=>m.id==='a2').value=3.8;return q});a.ok(p.flags.some(f=>f.kind==='check'&&f.level==='block'))});
t('missing dimension never priced',()=>{const p=run(0,q=>{const m=q.measures.find(m=>m.id==='hgt');m.value=null;return q});a.equal(p.lines[3].total,undefined);a.ok(p.flags.some(f=>f.kind==='missing'));a.equal(p.ready,false)});
t('workshop: bars, sheet, coating',()=>{const p=run(1);near(p.lines[0].raw,84);a.equal(p.lines[0].qty,90);near(p.lines[1].raw,8.64);a.equal(p.lines[2].qty,24);near(p.lines[4].raw,30.72);a.ok(p.ready)});
t('warehouse: stock, packs, unknown item',()=>{const p=run(2);a.equal(p.lines[2].qty,1600);a.ok(p.flags.some(f=>f.kind==='stock'));a.ok(p.flags.some(f=>f.kind==='price'));a.equal(p.ready,false);a.equal(p.unpriced,1);near(p.lines[4].raw,170)});
t('unit mismatch blocks',()=>{const p=run(2,q=>{q.lines[0].unit='m2';return q});a.ok(p.flags.some(f=>f.kind==='unit'))});
t('typed quantity is kept exactly',()=>{const p=run(1,q=>{q.lines[0].qty=85;return q});a.equal(p.lines[0].qty,85)});
t('clean survives rubbish',()=>{for(const x of[null,{},{measures:'x',lines:[null,1,{}],checks:{}},{measures:[{id:'min',value:'2,5'},{id:'1a',value:'?'},{id:'1a',value:3}],lines:[{formula:'1a*2',code:5}]}]){const c=E.clean(x);E.price({...c,vat:0},[],{})}
 const c=E.clean({measures:[{id:'min',value:'2,5',unit:'m',source:'written',sure:1}],lines:[{formula:'min*2',unit:'m'}]});near(E.price(c,[],{}).lines[0].raw,5);
 a.equal(E.clean({measures:[{id:'a',value:5,source:'missing'}]}).measures[0].value,null)});
t('search',()=>{a.equal(E.find('osb dosky 18 mm',S.SAMPLE_PRICES)[0].code,'OSB-18');a.equal(E.find('skrutky 5x80',S.SAMPLE_PRICES)[0].code,'SKR-580');a.equal(E.find('flexi lepidlo',S.SAMPLE_PRICES)[0].code,'LEP-FLEX')});
