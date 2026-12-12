import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_INPUT,SAMPLE_ACTIVITIES,validateInput,validateActivities,planOuting,exportPlanJson,importPlanningJson,createCalendar} from '../planner.mjs';

const copy = value => structuredClone(value);
const person = (id,interests=['art'],extra={}) => ({id,name:id,budget:500,availableFrom:'09:00',availableUntil:'18:00',interests,stepFree:false,...extra});
const input = (people=[person('A')],settings={}) => ({version:1,date:'2028-02-29',people,settings:{weather:'clear',maxStops:3,transferMinutes:15,...settings}});
const activity = (id,category='art',extra={}) => ({id,name:id,category,description:'Fictional activity',durationMinutes:60,cost:50,opens:'09:00',closes:'18:00',stepFree:true,indoor:true,area:'Fictional Quarter',color:'#556677',...extra});
const start = time => Number(time.slice(0,2))*60+Number(time.slice(3));

test('sample produces three deterministic distinct feasible plans without mutating defaults', () => {
  const before=JSON.stringify(DEFAULT_INPUT), first=planOuting(DEFAULT_INPUT), second=planOuting(DEFAULT_INPUT);
  assert.deepEqual(first,second); assert.equal(first.status,'ok'); assert.equal(first.plans.length,3);
  assert.equal(JSON.stringify(DEFAULT_INPUT),before); assert.equal(new Set(first.plans.map(plan => plan.stops.map(stop=>stop.activityId).sort().join('|'))).size,3);
  assert.ok(SAMPLE_ACTIVITIES.length>=10&&SAMPLE_ACTIVITIES.length<=12);
  for (const plan of first.plans) {
    assert.ok(plan.stops.length>=2&&plan.stops.length<=3); assert.ok(plan.totalCost<=500);
    assert.ok(plan.stops.every(stop=>stop.stepFree)); assert.ok(start(plan.start)>=630); assert.ok(start(plan.end)<=960);
  }
});

test('worst-served participant coverage outranks total interest coverage', () => {
  const people=[person('A',['art']),person('B',['art']),person('C',['nature','food'])];
  const result=planOuting(input(people,{maxStops:2}),[activity('art','art',{cost:0}),activity('nature','nature',{cost:20}),activity('food','food',{cost:30})]);
  assert.equal(result.plans[0].fairnessScore,50);
  assert.deepEqual(result.plans[0].stops.map(stop=>stop.category).sort(),['art','nature']);
  assert.equal(result.plans[0].scores.find(score=>score.personId==='C').satisfaction,50);
});

test('total coverage breaks an equal minimum-coverage tie', () => {
  const result=planOuting(input([person('A',['art']),person('B',['nature','food']),person('C',['active'])],{maxStops:2}),[activity('art','art'),activity('nature','nature'),activity('food','food')]);
  assert.deepEqual(result.plans[0].stops.map(stop=>stop.category).sort(),['art','food']);
  assert.equal(result.plans[0].fairnessScore,0);
  assert.match(result.plans[0].explanation.join(' '),/C: active is not represented/);
});

test('lower total spend breaks equal fairness and coverage ties', () => {
  const result=planOuting(input([person('A',['art'])],{maxStops:2}),[activity('pricey','art',{cost:200}),activity('cheap','art',{cost:10}),activity('middle','art',{cost:20})]);
  assert.equal(result.plans[0].totalCost,10);
  assert.deepEqual(result.plans[0].stops.map(stop=>stop.activityId),['cheap']);
});

test('activity and participant ordering cannot change the winning activity set', () => {
  const data=[activity('c','culture'),activity('a','art'),activity('b','nature')], people=[person('A',['art','nature']),person('B',['culture'])];
  const one=planOuting(input(people,{maxStops:2}),data),two=planOuting(input([...people].reverse(),{maxStops:2}),[...data].reverse());
  assert.deepEqual(one.plans.map(plan=>plan.stops),two.plans.map(plan=>plan.stops));
});

test('costs are added in integer paise at exact individual budget boundaries', () => {
  const data=[activity('a','art',{cost:0.1}),activity('b','food',{cost:0.2})];
  const result=planOuting(input([person('A',['art','food'],{budget:0.3})],{maxStops:2}),data);
  assert.equal(result.plans[0].stops.length,2); assert.equal(result.plans[0].totalCost,0.3);
  const lower=planOuting(input([person('A',['art','food'],{budget:0.29})],{maxStops:2}),data);
  assert.ok(lower.plans.every(plan=>plan.stops.length===1));
});

test('joint availability, opening windows, waiting and transfers are respected', () => {
  const people=[person('A',['art','food'],{availableFrom:'10:00',availableUntil:'13:00'}),person('B',['food'],{availableFrom:'10:30',availableUntil:'12:30'})];
  const result=planOuting(input(people,{maxStops:2,transferMinutes:20}),[activity('early','art',{durationMinutes:30,closes:'11:00'}),activity('late','food',{durationMinutes:30,opens:'12:00',closes:'12:30'})]);
  const plan=result.plans[0];
  assert.deepEqual(plan.stops.map(stop=>[stop.activityId,stop.start,stop.end]),[['early','10:30','11:00'],['late','12:00','12:30']]);
  assert.equal(plan.totalMinutes,120); assert.match(plan.explanation.join(' '),/40 minutes of waiting/);
});

test('permutations collapse into one route with earliest feasible finish', () => {
  const result=planOuting(input([person('A',['art','food'])],{maxStops:2}),[activity('early','art',{closes:'10:00'}),activity('late','food',{opens:'11:00'})]);
  assert.equal(result.plans.filter(plan=>plan.stops.length===2).length,1); assert.deepEqual(result.plans[0].stops.map(stop=>stop.activityId),['early','late']);
});

test('maxStops is a maximum and extra stops are not forced when they add only cost', () => {
  const data=[activity('a','art'),activity('b','food')];
  assert.equal(planOuting(input([person('A')],{maxStops:2}),data).plans[0].stops.length,1);
  const result=planOuting(input([person('A',['art'],{availableUntil:'10:00'})],{maxStops:2}),data);
  assert.equal(result.plans[0].stops.length,1); assert.match(result.plans[0].explanation.join(' '),/one-stop outing/);
  assert.equal(planOuting(input([person('A')],{maxStops:1}),data).plans[0].stops.length,1);
});

test('rain and any participant’s step-free needs are hard constraints', () => {
  const data=[activity('outdoor','nature',{indoor:false}),activity('stairs','art',{stepFree:false}),activity('accessible','food')];
  const result=planOuting(input([person('A',['art']),person('B',['food'],{stepFree:true})],{weather:'rain'}),data);
  assert.equal(result.plans.length,1); assert.equal(result.plans[0].stops[0].activityId,'accessible');
  assert.equal(result.diagnostics.excluded.weather,1); assert.equal(result.diagnostics.excluded.accessibility,1);
});

test('no shared availability returns a useful no-plan result', () => {
  const result=planOuting(input([person('A',['art'],{availableUntil:'10:00'}),person('B',['art'],{availableFrom:'10:00'})]),[activity('a')]);
  assert.equal(result.status,'no-plan'); assert.deepEqual(result.plans,[]); assert.match(result.reasons.join(' '),/no shared availability/);
});

test('infeasible and empty activity catalogs explain failure without changing constraints', () => {
  const settings=input([person('A',['art'],{budget:10,stepFree:true})],{weather:'rain'});
  const result=planOuting(settings,[activity('bad','art',{cost:20,stepFree:false,indoor:false,opens:'20:00',closes:'21:00'})]);
  assert.equal(result.status,'no-plan'); assert.deepEqual(result.input,validateInput(settings));
  for (const phrase of ['budget','opening hours','step-free','rain']) assert.match(result.reasons.join(' '),new RegExp(phrase));
  assert.equal(planOuting(settings,[]).status,'no-plan');
});

test('actual dates, bounded fields and finite numerical constraints are validated', () => {
  for (const invalidDate of ['2027-02-29','1900-02-29','2028-04-31','0000-01-01','2028-2-01']) assert.throws(()=>validateInput({...input(),date:invalidDate}),/date/);
  assert.equal(validateInput({...input(),date:'2000-02-29'}).date,'2000-02-29');
  for (const budget of [NaN,Infinity,-1,0.001,'50']) assert.throws(()=>validateInput(input([person('A',['art'],{budget})])),/budget/);
  for (const availableFrom of ['24:00','09:60','9:00']) assert.throws(()=>validateInput(input([person('A',['art'],{availableFrom})])),/time/);
  for (const maxStops of [0,4,1.5]) assert.throws(()=>validateInput(input(undefined,{maxStops})),/stops/);
  for (const transferMinutes of [-1,121,2.5]) assert.throws(()=>validateInput(input(undefined,{transferMinutes})),/Transfer/);
});

test('participants and activity catalogs reject ambiguous identities and overlarge inputs', () => {
  assert.throws(()=>validateInput(input([])),/1 and 8/);
  assert.throws(()=>validateInput(input(Array.from({length:9},(_,i)=>person('p'+i)))),/1 and 8/);
  assert.throws(()=>validateInput(input([person('A'),person('A')])),/different ID/);
  assert.throws(()=>validateInput(input([person('constructor')])),/ID/);
  assert.throws(()=>validateInput(input([person('A',[])])),/interests/);
  assert.throws(()=>validateInput(input([person('A',['art','art'])])),/interests/);
  assert.throws(()=>planOuting(input(),[activity('a'),activity('a')]),/different ID/);
  assert.throws(()=>planOuting(input(),Array.from({length:31},(_,i)=>activity('a'+i))),/30/);
});

test('thirty activities and eight people complete with bounded route enumeration', () => {
  const result=planOuting(input(Array.from({length:8},(_,i)=>person('p'+i,['art','food','nature','culture','active']))),Array.from({length:30},(_,i)=>activity('a'+String(i).padStart(2,'0'),['art','food','nature','culture','active'][i%5],{durationMinutes:20,cost:i})));
  assert.equal(result.status,'ok'); assert.equal(result.plans.length,3); assert.ok(result.diagnostics.routesEvaluated<=30+30*29+30*29*28);
});

test('exports round-trip fresh sanitized inputs and never include unrelated secret fields', () => {
  const source=copy(DEFAULT_INPUT); source.apiKey='must-not-export'; source.people[0].secret='hidden';
  const result=planOuting(source), exported=exportPlanJson(source,result.plans[0]);
  assert.deepEqual(importPlanningJson(exported),validateInput(source)); assert.ok(!exported.includes('must-not-export')); assert.ok(!exported.includes('hidden'));
  const raw=JSON.stringify({...source,__proto__:null}); assert.deepEqual(importPlanningJson(raw),validateInput(source));
});

test('import bytes, malformed JSON and unsupported versions are rejected', () => {
  assert.throws(()=>importPlanningJson(' '.repeat(102401)),/100 KB/);
  assert.throws(()=>importPlanningJson('🌱'.repeat(26000)),/100 KB/);
  assert.throws(()=>importPlanningJson('{'),/valid JSON/);
  assert.throws(()=>importPlanningJson('null'),/planning input/);
  assert.throws(()=>importPlanningJson(JSON.stringify({...input(),version:2})),/version 1/);
});

test('prototype-sensitive imported properties are ignored without copying them', () => {
  const encoded=JSON.stringify(input()).replace('"version":1','"version":1,"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}');
  const result=importPlanningJson(encoded);
  assert.equal(Object.hasOwn(result,'__proto__'),false); assert.equal(Object.hasOwn(result,'constructor'),false); assert.equal({}.polluted,undefined);
});

test('custom activity catalogs are sanitized and exported with matching complete snapshots', () => {
  const request=input([person('A',['art'])],{maxStops:1}),data=[activity('custom','art')];
  data[0].apiKey='catalog-secret'; data[0].arbitrary={secret:true};
  assert.equal(Object.hasOwn(validateActivities(data)[0],'apiKey'),false);
  const plan=planOuting(request,data).plans[0],encoded=exportPlanJson(request,plan,data),parsed=JSON.parse(encoded);
  assert.deepEqual(parsed.activities,validateActivities(data)); assert.ok(!encoded.includes('catalog-secret')); assert.deepEqual(importPlanningJson(encoded),validateInput(request));
  const changed=copy(data); changed[0].cost=75;
  assert.throws(()=>exportPlanJson(request,plan,changed),/no longer matches/);
  const closed=copy(data); closed[0].opens='11:00';
  assert.throws(()=>createCalendar(request,plan,closed),/opening hours/);
});

test('a maximum multibyte catalog cannot produce a plan file that its own importer rejects for size', () => {
  const request=copy(DEFAULT_INPUT);
  const catalog=Array.from({length:30},(_,index)=>activity('custom-'+index,'art',{
    name:'🌼'.repeat(100),area:'🌿'.repeat(100),description:'🌱'.repeat(600)
  }));
  const plan=planOuting(request,catalog).plans[0];
  let encoded;
  try { encoded=exportPlanJson(request,plan,catalog); }
  catch (error) {
    assert.match(error.message,/100\s*KB|too large|size limit/i,'Oversized export should explain its file-size limit.');
    return;
  }
  assert.ok(new TextEncoder().encode(encoded).byteLength<=100*1024,'Every successfully exported plan must stay within the importer’s 100 KiB limit.');
  assert.deepEqual(importPlanningJson(encoded),validateInput(request));
});

test('tampered plan costs, timing, access and exported totals are refused', () => {
  const request=input([person('A',['art','food'],{budget:100,stepFree:true})],{weather:'rain',maxStops:2});
  const original=planOuting(request,[activity('a','art'),activity('b','food')]).plans[0];
  for (const mutate of [plan=>plan.stops[0].cost=101,plan=>plan.stops[1].start='09:30',plan=>plan.stops[0].stepFree=false,plan=>plan.stops[0].indoor=false,plan=>plan.totalCost=0,plan=>plan.stops[1].activityId='a']) {
    const changed=copy(original); mutate(changed);
    assert.throws(()=>exportPlanJson(request,changed)); assert.throws(()=>createCalendar(request,changed));
  }
});

test('calendar exports one floating-time event per complete stop with CRLF and UTC creation stamp', () => {
  const result=planOuting(DEFAULT_INPUT),plan=result.plans[0],calendar=createCalendar(result.input,plan),unfolded=calendar.replace(/\r\n /g,'');
  assert.equal((calendar.match(/BEGIN:VEVENT/g)||[]).length,plan.stops.length);
  assert.ok(calendar.endsWith('END:VCALENDAR\r\n')); assert.ok(!calendar.replace(/\r\n/g,'').includes('\n'));
  assert.match(calendar,/DTSTAMP:\d{8}T\d{6}Z/); assert.match(calendar,/DTSTART:20261213T\d{6}\r\n/);
  assert.ok(!calendar.includes('TZID')); assert.match(unfolded,/Not a booking/);
});

test('calendar escaping prevents content injection and folding respects UTF-8 characters', () => {
  const data=[activity('unicode','art',{name:'🌼'.repeat(40)+', tea; \\ prints',area:'East, Wing; \\ Courtyard'})];
  const request=input([person('Renée, 李',['art'])],{maxStops:1}); request.people[0].id='renee';
  const result=planOuting(request,data),calendar=createCalendar(request,result.plans[0]);
  const unfolded=calendar.replace(/\r\n /g,'');
  assert.match(unfolded,/SUMMARY:🌼/); assert.ok(unfolded.includes('\\, tea\\; \\\\ prints')); assert.ok(unfolded.includes('LOCATION:East\\, Wing\\; \\\\ Courtyard'));
  for (const line of calendar.split('\r\n')) assert.ok(new TextEncoder().encode(line).byteLength<=75,`Overlong line: ${line}`);
  assert.ok(!calendar.includes('\ufffd')); assert.ok(calendar.includes('\r\n '));
  const bad=copy(result.plans[0]); bad.stops[0].name='A\r\nBEGIN:VEVENT'; assert.throws(()=>createCalendar(request,bad),/control/);
});
