import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_INPUT,SAMPLE_ACTIVITIES,planOuting,exportPlanJson,importPlanningJson} from '../planner.mjs';
import {restorePlanSelection} from '../workspace.mjs';

test('an exported alternative restores its newly computed plan instead of silently selecting the best', () => {
  const initial=planOuting(DEFAULT_INPUT),alternative=initial.plans[1];
  assert.ok(alternative);
  const encoded=exportPlanJson(initial.input,alternative,SAMPLE_ACTIVITIES),saved=JSON.parse(encoded);
  const restoredInput=importPlanningJson(encoded),computed=planOuting(restoredInput,saved.activities);
  const selection=restorePlanSelection(computed,saved.plan.id);
  assert.equal(selection.restored,true); assert.equal(selection.unavailable,false);
  assert.equal(selection.plan.id,alternative.id);
  assert.strictEqual(selection.plan,computed.plans.find(plan=>plan.id===alternative.id));
  assert.notStrictEqual(selection.plan,saved.plan);
  assert.notEqual(selection.plan.id,computed.plans[0].id);
});

test('no saved identity selects the current best without claiming restoration or unavailability', () => {
  const computed=planOuting(DEFAULT_INPUT);
  for (const absent of [undefined,null,'']) {
    const selection=restorePlanSelection(computed,absent);
    assert.strictEqual(selection.plan,computed.plans[0]);
    assert.equal(selection.restored,false); assert.equal(selection.unavailable,false);
  }
});

test('an unavailable saved identity selects the current best and explicitly reports the fallback', () => {
  const computed=planOuting(DEFAULT_INPUT);
  const selection=restorePlanSelection(computed,'plan-no-longer-available');
  assert.strictEqual(selection.plan,computed.plans[0]);
  assert.equal(selection.restored,false); assert.equal(selection.unavailable,true);
});

test('a changed budget cannot restore an alternative that now exceeds an individual limit', () => {
  const initial=planOuting(DEFAULT_INPUT),savedId=initial.plans[1].id;
  const changed=structuredClone(initial.input); changed.people[0].budget=200;
  const computed=planOuting(changed),selection=restorePlanSelection(computed,savedId);
  assert.ok(!computed.plans.some(plan=>plan.id===savedId));
  assert.strictEqual(selection.plan,computed.plans[0]); assert.ok(selection.plan.totalCost<=200);
  assert.equal(selection.restored,false); assert.equal(selection.unavailable,true);
});

test('a changed activity catalog cannot restore a route containing a removed place', () => {
  const initial=planOuting(DEFAULT_INPUT),alternative=initial.plans[1],removedId=alternative.stops[0].activityId;
  const computed=planOuting(initial.input,SAMPLE_ACTIVITIES.filter(activity=>activity.id!==removedId));
  const selection=restorePlanSelection(computed,alternative.id);
  assert.equal(selection.unavailable,true); assert.equal(selection.restored,false);
  assert.strictEqual(selection.plan,computed.plans[0]);
  assert.ok(selection.plan.stops.every(stop=>stop.activityId!==removedId));
});

test('matching an imported identity never imports forged costs, names, times or scores', () => {
  const computed=planOuting(DEFAULT_INPUT),target=computed.plans[1];
  const forged={id:target.id,title:'FORGED',totalCost:0,fairnessScore:100,stops:[{name:'FORGED',start:'00:00',end:'23:59'}]};
  const selection=restorePlanSelection(computed,forged.id);
  assert.strictEqual(selection.plan,target);
  assert.equal(selection.plan.totalCost,target.totalCost);
  assert.notEqual(selection.plan.title,forged.title);
  assert.ok(selection.plan.stops.every(stop=>stop.name!=='FORGED'));
  const objectAttempt=restorePlanSelection(computed,forged);
  assert.strictEqual(objectAttempt.plan,computed.plans[0]);
  assert.equal(objectAttempt.restored,false); assert.equal(objectAttempt.unavailable,true);
});

test('no-plan results stay empty and never resurrect a saved route', () => {
  const computed=planOuting(DEFAULT_INPUT,[]);
  assert.deepEqual(restorePlanSelection(computed),{plan:null,restored:false,unavailable:false});
  assert.deepEqual(restorePlanSelection(computed,'plan-saved'),{plan:null,restored:false,unavailable:true});
  assert.deepEqual(restorePlanSelection({status:'no-plan',plans:[{id:'plan-saved'}]},'plan-saved'),{plan:null,restored:false,unavailable:true});
});

test('restoration does not mutate a computed result or its ranking', () => {
  const computed=planOuting(DEFAULT_INPUT),before=JSON.stringify(computed);
  Object.freeze(computed.plans); Object.freeze(computed);
  restorePlanSelection(computed,computed.plans[2].id);
  assert.equal(JSON.stringify(computed),before);
});
