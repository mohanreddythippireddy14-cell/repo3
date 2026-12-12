import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  validateInput, planOuting, exportPlanJson, importPlanningJson, createCalendar
} from '../planner.mjs';

// Behavioral acceptance fixtures, intentionally independent of the bundled catalogue.
// The contract is PROJECT-BRIEF.md and ordinary group-planning expectations.
const person = (id, overrides = {}) => ({
  id, name: id === 'a' ? 'Asha' : id === 'b' ? 'Ben' : 'Chen',
  budget: 300, availableFrom: '09:00', availableUntil: '14:00',
  interests: ['art', 'food'], stepFree: false, ...overrides
});
const input = (overrides = {}) => ({
  version: 1, date: '2027-01-10', people: [person('a'), person('b')],
  settings: {weather: 'clear', maxStops: 3, transferMinutes: 15}, ...overrides
});
const activity = (id, category, overrides = {}) => ({
  id, name: `Sample ${id}`, category, description: `Fictional ${category} activity`,
  durationMinutes: 45, cost: 50, opens: '09:00', closes: '14:00',
  stepFree: true, indoor: true, area: 'Sample quarter', color: '#176652', ...overrides
});
const minutes = value => {
  assert.match(value, /^\d{2}:\d{2}$/, 'Published schedule times are HH:MM');
  const [hours, mins] = value.split(':').map(Number);
  assert.ok(hours < 24 && mins < 60, `Invalid schedule time ${value}`);
  return hours * 60 + mins;
};
const routeSet = plan => plan.stops.map(stop => stop.activityId).sort().join('|');
const signature = report => report.plans.map(plan => ({
  activities: routeSet(plan), start: plan.start, end: plan.end, cost: plan.totalCost
}));
const usefulError = error => error instanceof Error && error.message.trim().length >= 6;

function assertFeasible(report, requested, catalogue) {
  assert.equal(report.status, 'ok');
  assert.ok(report.plans.length >= 1 && report.plans.length <= 3);
  const availableFrom = Math.max(...requested.people.map(p => minutes(p.availableFrom)));
  const availableUntil = Math.min(...requested.people.map(p => minutes(p.availableUntil)));
  const ceiling = Math.min(...requested.people.map(p => p.budget));
  const source = new Map(catalogue.map(item => [item.id, item]));
  for (const plan of report.plans) {
    assert.ok(plan.stops.length >= 1 && plan.stops.length <= requested.settings.maxStops);
    assert.equal(new Set(plan.stops.map(stop => stop.activityId)).size, plan.stops.length,
      'An outing must not count the same activity twice');
    let previousEnd = null;
    for (const stop of plan.stops) {
      const original = source.get(stop.activityId);
      assert.ok(original, `Stop ${stop.activityId} comes from the supplied catalogue`);
      const start = minutes(stop.start), end = minutes(stop.end);
      assert.equal(end - start, original.durationMinutes);
      assert.equal(stop.durationMinutes, original.durationMinutes);
      assert.equal(stop.cost, original.cost);
      assert.equal(stop.category, original.category);
      assert.ok(start >= availableFrom && end <= availableUntil,
        'Each participant must be available for every stop');
      assert.ok(start >= minutes(original.opens) && end <= minutes(original.closes),
        'A stop must finish by its closing time');
      if (previousEnd !== null) assert.ok(start >= previousEnd + requested.settings.transferMinutes,
        'Transfer time must be reserved between consecutive stops');
      if (requested.people.some(p => p.stepFree)) assert.equal(original.stepFree, true);
      if (requested.settings.weather === 'rain') assert.equal(original.indoor, true);
      previousEnd = end;
    }
    const actualSpend = plan.stops.reduce((sum, stop) => sum + stop.cost, 0);
    assert.ok(Math.abs(plan.totalCost - actualSpend) < 0.005);
    assert.ok(plan.totalCost <= ceiling + 0.00001, 'Total spend must fit the least budget');
    assert.equal(plan.start, plan.stops[0].start);
    assert.equal(plan.end, plan.stops.at(-1).end);
    assert.equal(plan.totalMinutes, minutes(plan.end) - minutes(plan.start));
    for (const participant of requested.people) {
      const score = plan.scores.find(item => item.personId === participant.id);
      assert.ok(score, 'Every person receives an explanation of their own interest coverage');
      const expected = [...new Set(participant.interests)]
        .filter(interest => plan.stops.some(stop => stop.category === interest)).sort();
      assert.deepEqual([...score.matchedInterests].sort(), expected);
      assert.ok(Math.abs(score.satisfaction - expected.length / new Set(participant.interests).size * 100) <= 0.51);
    }
    assert.ok(Math.abs(plan.fairnessScore - Math.min(...plan.scores.map(score => score.satisfaction))) <= 0.51);
  }
}

test('the smallest personal budget caps total spending, including cumulative stops', () => {
  const request = input({people: [person('a', {budget: 250}), person('b', {budget: 70})]});
  const catalogue = [activity('gallery', 'art', {cost: 60}), activity('tea', 'food', {cost: 20}),
    activity('tasting', 'food', {cost: 100})];
  const report = planOuting(request, catalogue);
  assertFeasible(report, request, catalogue);
  assert.ok(report.plans.every(plan => plan.stops.length === 1),
    'Neither one expensive stop nor two individually affordable stops may exceed Ben’s total budget');
  assert.ok(report.plans.every(plan => !plan.stops.some(stop => stop.activityId === 'tasting')));
});

test('everyone shares one availability window, including an exact closing-time boundary', () => {
  const request = input({people: [person('a', {availableFrom: '09:00', availableUntil: '11:00'}),
    person('b', {availableFrom: '10:00', availableUntil: '12:00'})]});
  const catalogue = [activity('short', 'art', {durationMinutes: 60, closes: '11:00'}),
    activity('long', 'food', {durationMinutes: 90})];
  const report = planOuting(request, catalogue);
  assertFeasible(report, request, catalogue);
  assert.equal(report.plans[0].start, '10:00');
  assert.equal(report.plans[0].end, '11:00');
  assert.ok(report.plans.every(plan => !plan.stops.some(stop => stop.activityId === 'long')));
});

test('waiting for opening and transferring between stops consume real schedule time', () => {
  const catalogue = [activity('early-gallery', 'art', {durationMinutes: 30, opens: '10:00', closes: '10:30'}),
    activity('late-tea', 'food', {durationMinutes: 30, opens: '10:45', closes: '11:15'})];
  const broad = input({people: [person('a', {availableUntil: '11:15'}), person('b', {availableUntil: '11:15'})],
    settings: {weather: 'clear', maxStops: 2, transferMinutes: 15}});
  const full = planOuting(broad, catalogue);
  assertFeasible(full, broad, catalogue);
  assert.equal(full.plans[0].stops.length, 2);
  assert.equal(full.plans[0].start, '10:00');
  assert.equal(full.plans[0].end, '11:15');
  assert.equal(full.plans[0].totalMinutes, 75);
  const tight = {...broad, people: broad.people.map(p => ({...p, availableUntil: '11:00'}))};
  const reduced = planOuting(tight, catalogue);
  assertFeasible(reduced, tight, catalogue);
  assert.ok(reduced.plans.every(plan => plan.stops.length === 1),
    'A transfer cannot be omitted to fit an otherwise impossible two-stop outing');
});

test('one participant’s step-free requirement applies to every activity and cannot be relaxed', () => {
  const request = input({people: [person('a'), person('b', {stepFree: true})]});
  const catalogue = [activity('stairs-gallery', 'art', {stepFree: false, cost: 0}), activity('level-tea', 'food')];
  const report = planOuting(request, catalogue);
  assertFeasible(report, request, catalogue);
  assert.ok(report.plans.every(plan => plan.stops.every(stop => stop.activityId === 'level-tea')));
  const impossible = planOuting(request, [catalogue[0]]);
  assert.equal(impossible.status, 'no-plan');
  assert.deepEqual(impossible.plans, []);
  assert.match(impossible.reasons.join(' '), /step.?free|accessib/i);
});

test('rain excludes outdoor activities even when that leaves no feasible outing', () => {
  const catalogue = [activity('river-path', 'nature', {indoor: false, cost: 0})];
  const request = input({people: [person('a', {interests: ['nature']})],
    settings: {weather: 'clear', maxStops: 1, transferMinutes: 15}});
  assertFeasible(planOuting(request, catalogue), request, catalogue);
  const wet = planOuting({...request, settings: {...request.settings, weather: 'rain'}}, catalogue);
  assert.equal(wet.status, 'no-plan');
  assert.deepEqual(wet.plans, []);
  assert.match(wet.reasons.join(' '), /rain|weather|indoor|outdoor/i);
});

test('fair ranking serves the least-covered participant before favoring a cheaper polarized route', () => {
  const request = input({people: [person('a', {interests: ['art', 'culture']}),
    person('b', {interests: ['food', 'nature']})], settings: {weather: 'clear', maxStops: 2, transferMinutes: 15}});
  const catalogue = [activity('gallery', 'art', {cost: 1}), activity('museum', 'culture', {cost: 1}),
    activity('tea', 'food', {cost: 40}), activity('garden', 'nature', {cost: 50})];
  const report = planOuting(request, catalogue);
  assertFeasible(report, request, catalogue);
  const winner = report.plans[0];
  assert.equal(winner.fairnessScore, 50);
  assert.ok(winner.scores.every(score => score.matchedInterests.length === 1));
  assert.equal(routeSet(winner), 'gallery|tea', 'The least expensive equally fair shared-interest route wins');
});

test('total coverage breaks an equal fairness score and unmatched interests remain explicit', () => {
  const request = input({people: [person('a', {interests: ['art']}), person('b', {interests: ['food']}),
    person('c', {interests: ['active']})], settings: {weather: 'clear', maxStops: 2, transferMinutes: 15}});
  const catalogue = [activity('gallery', 'art', {cost: 10}), activity('tea', 'food', {cost: 50}),
    activity('museum', 'culture', {cost: 0})];
  const report = planOuting(request, catalogue);
  assertFeasible(report, request, catalogue);
  assert.equal(routeSet(report.plans[0]), 'gallery|tea');
  const chen = report.plans[0].scores.find(score => score.personId === 'c');
  assert.equal(chen.satisfaction, 0);
  assert.deepEqual(chen.matchedInterests, []);
  assert.match(report.plans[0].explanation.join(' '), /active|Chen/i,
    'A zero-coverage participant needs a visible explanation, not a false success claim');
});

test('maximum stops is a limit: an unnecessary paid stop cannot beat identical interest coverage', () => {
  const request = input({people: [person('a', {interests: ['art']}), person('b', {interests: ['art']})],
    settings: {weather: 'clear', maxStops: 2, transferMinutes: 15}});
  const catalogue = [activity('gallery', 'art', {cost: 50}), activity('tea', 'food', {cost: 100})];
  const report = planOuting(request, catalogue);
  assertFeasible(report, request, catalogue);
  assert.equal(routeSet(report.plans[0]), 'gallery');
  assert.equal(report.plans[0].totalCost, 50);
  assert.equal(report.plans[0].fairnessScore, 100);
});

test('ranked alternatives are bounded, distinct and repeatable regardless of participant entry order', () => {
  const request = input({people: [person('a', {interests: ['art']}), person('b', {interests: ['art']})],
    settings: {weather: 'clear', maxStops: 2, transferMinutes: 15}});
  const catalogue = [activity('a-gallery', 'art', {cost: 10}), activity('b-gallery', 'art', {cost: 10}),
    activity('c-gallery', 'art', {cost: 10}), activity('d-gallery', 'art', {cost: 10})];
  const first = planOuting(request, catalogue);
  assertFeasible(first, request, catalogue);
  assert.equal(first.plans.length, 3);
  assert.equal(new Set(first.plans.map(routeSet)).size, first.plans.length,
    'A reordered version of the same stops is not a useful alternative');
  assert.deepEqual(signature(planOuting(request, catalogue)), signature(first));
  assert.deepEqual(signature(planOuting({...request, people: [...request.people].reverse()}, catalogue)), signature(first));
});

test('infeasible budgets, disjoint schedules and an empty catalogue return actionable no-plan feedback', () => {
  const catalogue = [activity('paid-gallery', 'art', {cost: 10})];
  const scenarios = [
    {request: input({people: [person('a', {budget: 0})]}), catalogue, reason: /budget|cost|afford|spend/i},
    {request: input({people: [person('a', {availableFrom: '09:00', availableUntil: '10:00'}),
      person('b', {availableFrom: '11:00', availableUntil: '12:00'})]}), catalogue, reason: /overlap|common|availab|time/i},
    {request: input(), catalogue: [], reason: /activit|catalog|sample|option/i}
  ];
  for (const scenario of scenarios) {
    const report = planOuting(scenario.request, scenario.catalogue);
    assert.equal(report.status, 'no-plan');
    assert.deepEqual(report.plans, []);
    assert.ok(report.reasons.length > 0);
    assert.match(report.reasons.join(' '), scenario.reason);
  }
});

test('invalid real dates, numeric limits and ambiguous party details fail before producing a plan', () => {
  const invalid = [
    input({date: '2027-02-29'}), input({date: '2027-04-31'}),
    input({people: [person('a', {budget: Number.NaN})]}),
    input({people: [person('a', {budget: Number.POSITIVE_INFINITY})]}),
    input({people: [person('a', {budget: -1})]}),
    input({people: [person('a', {availableFrom: '25:00'})]}),
    input({people: [person('a', {availableFrom: '12:00', availableUntil: '11:00'})]}),
    input({people: [person('a'), person('a')]}), input({people: []}),
    input({people: Array.from({length: 9}, (_, index) => person(`p${index}`))}),
    input({people: [person('a', {interests: ['unknown-interest']})]}),
    input({settings: {weather: 'clear', maxStops: 4, transferMinutes: 15}})
  ];
  for (const request of invalid) assert.throws(() => validateInput(request), usefulError);
  assert.equal(validateInput(input({date: '2028-02-29'})).date, '2028-02-29');
});

test('planning respects a caller’s immutable input and catalogue without rewriting its choices', () => {
  const freeze = value => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  };
  const request = freeze(input());
  const catalogue = freeze([activity('gallery', 'art'), activity('tea', 'food')]);
  const before = JSON.stringify({request, catalogue});
  assertFeasible(planOuting(request, catalogue), request, catalogue);
  assert.equal(JSON.stringify({request, catalogue}), before);
});

test('portable JSON round-trips only approved planning fields and cannot carry provider secrets or prototypes', () => {
  const clean = input();
  const catalogue = [activity('gallery', 'art'), activity('tea', 'food')];
  const plan = planOuting(clean, catalogue).plans[0];
  const secret = 'acceptance-private-key-must-not-survive';
  const tainted = JSON.parse(JSON.stringify(clean));
  tainted.apiKey = secret;
  tainted.settings.providerKey = secret;
  tainted.people[0].token = secret;
  Object.defineProperty(tainted, '__proto__', {value: {acceptancePolluted: true}, enumerable: true});
  tainted.constructor = {prototype: {acceptancePolluted: true}};
  const imported = importPlanningJson(JSON.stringify({format: 'dayweave-plan', version: 1, input: tainted, plan}));
  assert.deepEqual(imported, validateInput(clean));
  assert.equal(Object.prototype.acceptancePolluted, undefined);
  assert.equal(Object.hasOwn(imported, '__proto__'), false);
  assert.equal(Object.hasOwn(imported, 'constructor'), false);
  const exported = exportPlanJson(tainted, plan);
  assert.equal(typeof exported, 'string');
  assert.ok(!exported.includes(secret));
  assert.ok(!exported.includes('acceptancePolluted'));
  assert.deepEqual(importPlanningJson(exported), validateInput(clean));
});

test('imports bound UTF-8 bytes before accepting large or malformed documents', () => {
  assert.throws(() => importPlanningJson('{not json'), usefulError);
  assert.throws(() => importPlanningJson(JSON.stringify({version: 99, input: input()})), usefulError);
  const largeASCII = JSON.stringify({...input(), ignoredNote: 'x'.repeat(105000)});
  const largeUnicode = JSON.stringify({...input(), ignoredNote: '雪'.repeat(40000)});
  assert.ok(largeUnicode.length < 100 * 1024);
  assert.ok(Buffer.byteLength(largeUnicode, 'utf8') > 100 * 1024);
  for (const text of [largeASCII, largeUnicode]) assert.throws(() => importPlanningJson(text), usefulError);
});

function calendarFixture() {
  const name = 'Café, art; calm \\ ' + '東京🌿'.repeat(7);
  const request = input({people: [person('a', {name: 'Zoë', interests: ['art']})],
    settings: {weather: 'clear', maxStops: 1, transferMinutes: 15}});
  const catalogue = [activity('unicode-gallery', 'art', {name, area: 'East, wing; level 1'})];
  return {request, catalogue, plan: planOuting(request, catalogue).plans[0], name};
}
const unfold = text => text.replace(/\r\n[ \t]/g, '');
const unescapeText = text => text.replace(/\\([nN,;\\])/g, (_, char) => /n/i.test(char) ? '\n' : char);

test('calendar export preserves the real local schedule, punctuation and Unicode within RFC5545 lines', () => {
  const {request, plan, name} = calendarFixture();
  const calendar = createCalendar(request, plan);
  assert.equal(typeof calendar, 'string');
  assert.ok(calendar.endsWith('\r\n'));
  assert.ok(!/(^|[^\r])\n|\r(?!\n)/.test(calendar), 'Calendar uses CRLF line endings');
  for (const line of calendar.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75,
    `Calendar line exceeds 75 UTF-8 octets (${Buffer.byteLength(line, 'utf8')})`);
  const lines = unfold(calendar).split('\r\n');
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.ok(lines.includes('VERSION:2.0'));
  assert.equal(lines.at(-2), 'END:VCALENDAR');
  assert.equal(lines.filter(line => line === 'BEGIN:VEVENT').length, plan.stops.length);
  assert.equal(lines.filter(line => line === 'END:VEVENT').length, plan.stops.length);
  assert.equal(lines.filter(line => /^UID:.+/.test(line)).length, plan.stops.length);
  assert.equal(lines.filter(line => /^DTSTAMP:\d{8}T\d{6}Z$/.test(line)).length, plan.stops.length);
  const date = request.date.replaceAll('-', '');
  assert.deepEqual(lines.filter(line => line.startsWith('DTSTART')).map(line => line.slice(8)),
    plan.stops.map(stop => `${date}T${stop.start.replace(':', '')}00`));
  assert.deepEqual(lines.filter(line => line.startsWith('DTEND')).map(line => line.slice(6)),
    plan.stops.map(stop => `${date}T${stop.end.replace(':', '')}00`));
  const textValues = lines.filter(line => /^(SUMMARY|DESCRIPTION|LOCATION):/.test(line))
    .map(line => unescapeText(line.slice(line.indexOf(':') + 1))).join('\n');
  assert.ok(textValues.includes(name), 'Folding and escaping preserve the activity’s Unicode name');
  assert.ok(!calendar.includes('\uFFFD'), 'Folding must never split a surrogate pair into replacement characters');
  assert.ok(unfold(calendar).includes('Café\\, art\\; calm \\\\ '), 'RFC5545 TEXT punctuation is escaped');
});

test('untrusted calendar text cannot inject an extra event or calendar property', () => {
  const {request, plan} = calendarFixture();
  const baseline = createCalendar(request, plan);
  const malicious = structuredClone(plan);
  malicious.stops[0].name = 'Gallery\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:INJECTED-ACCEPTANCE';
  malicious.title = 'Outing\r\nATTENDEE:mailto:unwanted@example.invalid';
  let exported;
  try { exported = createCalendar(request, malicious); }
  catch (error) { assert.ok(usefulError(error)); return; }
  const lines = unfold(exported).split('\r\n');
  assert.equal(lines.filter(line => line === 'BEGIN:VEVENT').length,
    unfold(baseline).split('\r\n').filter(line => line === 'BEGIN:VEVENT').length);
  assert.ok(!lines.includes('SUMMARY:INJECTED-ACCEPTANCE'));
  assert.ok(!lines.includes('ATTENDEE:mailto:unwanted@example.invalid'));
});

test('calendar export rejects a plan changed to leave the group’s agreed time window', () => {
  const {request, plan} = calendarFixture();
  const tampered = structuredClone(plan);
  tampered.stops[0].start = '22:00';
  tampered.stops[0].end = '22:45';
  tampered.start = '22:00'; tampered.end = '22:45';
  assert.throws(() => createCalendar(request, tampered), usefulError);
});
