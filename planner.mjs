import {CATEGORIES, DEFAULT_INPUT, SAMPLE_ACTIVITIES} from './data.mjs';
export {DEFAULT_INPUT, SAMPLE_ACTIVITIES};

const MAX_IMPORT_BYTES = 100 * 1024;
const MAX_MONEY = 1_000_000;
const encoder = new TextEncoder();
const categorySet = new Set(CATEGORIES);
const reservedIds = new Set(['__proto__', 'constructor', 'prototype']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const error = message => { throw new Error(message); };
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const roundScore = value => Math.round(value * 100) / 100;
const hhmm = minutes => `${String(Math.floor(minutes / 60)).padStart(2,'0')}:${String(minutes % 60).padStart(2,'0')}`;

function text(value, field, max = 80) {
  if (typeof value !== 'string') error(`${field} must be text.`);
  const clean = value.trim().normalize('NFC');
  if (!clean || [...clean].length > max || /[\u0000-\u001f\u007f]/u.test(clean) || !clean.isWellFormed()) error(`${field} must contain 1–${max} characters without control characters.`);
  return clean;
}
function id(value, field) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value) || reservedIds.has(value)) error(`${field} must use 1–64 letters, numbers, underscores or hyphens.`);
  return value;
}
function minutes(value, field) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) error(`${field} must be a time from 00:00 to 23:59.`);
  const [hours, mins] = value.split(':').map(Number);
  return hours * 60 + mins;
}
function money(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_MONEY || Math.abs(value * 100 - Math.round(value * 100)) > 0.000001) error(`${field} must be a number from 0 to ${MAX_MONEY} with at most two decimal places.`);
  return Math.round(value * 100) / 100;
}
function integer(value, field, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) error(`${field} must be a whole number from ${min} to ${max}.`);
  return value;
}
function bool(value, field) {
  if (typeof value !== 'boolean') error(`${field} must be true or false.`);
  return value;
}
function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) error('Choose a date in YYYY-MM-DD format.');
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31,leap ? 29 : 28,31,30,31,30,31,31,30,31,30,31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) error('Choose a real calendar date.');
  return value;
}

/** Return a fresh, explicitly whitelisted planning input. */
export function validateInput(input) {
  if (!object(input) || input.version !== 1) error('This planner needs a version 1 planning input.');
  if (!Array.isArray(input.people) || input.people.length < 1 || input.people.length > 8) error('Add between 1 and 8 people.');
  if (!object(input.settings)) error('Planning settings are missing.');
  const ids = new Set();
  const people = input.people.map((person, index) => {
    const label = `Person ${index + 1}`;
    if (!object(person)) error(`${label} is invalid.`);
    const personId = id(person.id, `${label} ID`);
    if (ids.has(personId)) error('Each person needs a different ID.');
    ids.add(personId);
    const name = text(person.name, `${label} name`, 60);
    const from = minutes(person.availableFrom, `${name}'s start time`);
    const until = minutes(person.availableUntil, `${name}'s end time`);
    if (from >= until) error(`${name}'s availability must end after it starts, within one day.`);
    if (!Array.isArray(person.interests) || person.interests.length < 1 || person.interests.length > CATEGORIES.length || person.interests.some(value => !categorySet.has(value)) || new Set(person.interests).size !== person.interests.length) error(`Choose 1–5 different interests for ${name}.`);
    return {id:personId, name, budget:money(person.budget, `${name}'s budget`), availableFrom:hhmm(from), availableUntil:hhmm(until), interests:CATEGORIES.filter(category => person.interests.includes(category)), stepFree:bool(person.stepFree, `${name}'s step-free preference`)};
  });
  if (!['clear','rain'].includes(input.settings.weather)) error('Weather must be clear or rain.');
  return {version:1, date:date(input.date), people, settings:{weather:input.settings.weather, maxStops:integer(input.settings.maxStops, 'Maximum stops', 1, 3), transferMinutes:integer(input.settings.transferMinutes, 'Transfer time', 0, 120)}};
}

export function validateActivities(activities) {
  if (!Array.isArray(activities) || activities.length > 30) error('Use an activity list with at most 30 activities.');
  const ids = new Set();
  return activities.map((activity, index) => {
    if (!object(activity)) error(`Activity ${index + 1} is invalid.`);
    const activityId = id(activity.id, `Activity ${index + 1} ID`);
    if (ids.has(activityId)) error('Each activity needs a different ID.');
    ids.add(activityId);
    const name = text(activity.name, 'Activity name', 100);
    if (!categorySet.has(activity.category)) error(`${name} has an unknown interest category.`);
    const opens = minutes(activity.opens, `${name} opening time`);
    const closes = minutes(activity.closes, `${name} closing time`);
    if (opens >= closes) error(`${name} must close after it opens, within one day.`);
    const durationMinutes = integer(activity.durationMinutes, `${name} duration`, 1, 1439);
    if (typeof activity.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(activity.color)) error(`${name} needs a six-digit hexadecimal colour.`);
    return {id:activityId, name, category:activity.category, description:text(activity.description, `${name} description`, 600), durationMinutes, cost:money(activity.cost, `${name} price`), opens:hhmm(opens), closes:hhmm(closes), stepFree:bool(activity.stepFree, `${name} step-free access`), indoor:bool(activity.indoor, `${name} indoor setting`), area:text(activity.area, `${name} area`, 100), color:activity.color.toLowerCase()};
  }).sort((a,b) => compareText(a.id,b.id));
}

function constraints(input) {
  const from = Math.max(...input.people.map(person => minutes(person.availableFrom, 'Start time')));
  const until = Math.min(...input.people.map(person => minutes(person.availableUntil, 'End time')));
  return {from, until, budgetPaise:Math.min(...input.people.map(person => Math.round(person.budget * 100))), requiresStepFree:input.people.some(person => person.stepFree)};
}
function scoresFor(input, stops) {
  const covered = new Set(stops.map(stop => stop.category));
  // Sixtieths exactly represent coverage for 1–5 selected interests, so person
  // ordering cannot change a tie through floating-point summation.
  const units = input.people.map(person => person.interests.filter(category => covered.has(category)).length * (60 / person.interests.length));
  return {exactMinimum:Math.min(...units)/60, exactTotal:units.reduce((a,b) => a+b,0)/60, scores:input.people.map((person,index) => ({personId:person.id, name:person.name, matchedInterests:person.interests.filter(category => covered.has(category)), satisfaction:roundScore(units[index]/60 * 100)}))};
}
function digest(value) {
  let hash = 2166136261;
  for (const byte of encoder.encode(value)) { hash ^= byte; hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8,'0');
}
function planFromStops(input, stops) {
  const coverage = scoresFor(input,stops), bounds = constraints(input);
  const totalPaise = stops.reduce((sum,stop) => sum + Math.round(stop.cost * 100),0);
  const totalMinutes = minutes(stops.at(-1).end,'End') - minutes(stops[0].start,'Start');
  const transfer = input.settings.transferMinutes * (stops.length - 1);
  const waiting = totalMinutes - stops.reduce((sum,stop) => sum + stop.durationMinutes,0) - transfer;
  const categories = [...new Set(stops.map(stop => stop.category))];
  const title = categories.map(category => category[0].toUpperCase()+category.slice(1)).join(' + ') + ' together';
  const explanation = [
    `Every stop fits the shared ${hhmm(bounds.from)}–${hhmm(bounds.until)} availability window.`,
    `₹${(totalPaise/100).toFixed(2)} per person stays within everyone's budget (lowest: ₹${(bounds.budgetPaise/100).toFixed(2)}).`,
    `The least-covered person has ${roundScore(coverage.exactMinimum * 100)}% of their selected interests represented. Interest coverage is a planning measure, not a prediction of enjoyment.`
  ];
  for (const person of input.people) {
    const matched = coverage.scores.find(score => score.personId === person.id).matchedInterests;
    const missed = person.interests.filter(category => !matched.includes(category));
    if (missed.length) explanation.push(`${person.name}: ${missed.join(', ')} ${missed.length === 1 ? 'is' : 'are'} not represented in this plan.`);
  }
  if (input.settings.weather === 'rain') explanation.push('Rain setting: every selected activity is indoors.');
  if (bounds.requiresStepFree) explanation.push('Every selected activity is marked step-free in this activity list.');
  if (stops.length > 1) explanation.push(`${input.settings.transferMinutes} minutes are reserved between stops; these are user-set allowances, not measured travel times.`);
  if (waiting > 0) explanation.push(`${waiting} minutes of waiting are included for activity opening times.`);
  if (stops.length === 1 && input.settings.maxStops >= 2) explanation.push('A one-stop outing can be recommended: the stop setting is a maximum, and extra stops do not automatically improve interest coverage.');
  explanation.push('Activity details are supplied planning data. Bundled examples are fictional. Confirm real prices, opening hours, access and travel before making plans.');
  const key = stops.map(stop => `${stop.activityId}:${stop.start}:${stop.end}`).join('|');
  return {id:'plan-'+digest(input.date+'|'+key), title, stops, start:stops[0].start, end:stops.at(-1).end, totalCost:totalPaise/100, totalMinutes, scores:coverage.scores, fairnessScore:roundScore(coverage.exactMinimum * 100), explanation};
}

/** Exhaustively check bounded routes. No constraint is relaxed to obtain a result. */
export function planOuting(rawInput, rawActivities = SAMPLE_ACTIVITIES) {
  const input = validateInput(rawInput), activities = validateActivities(rawActivities), bounds = constraints(input);
  const excluded = {weather:0,accessibility:0,budget:0,openingHours:0};
  const diagnostics = {activitiesConsidered:activities.length, eligibleActivities:0, routesEvaluated:0, feasibleRoutes:0, distinctPlans:0, minimumStops:1, sharedWindow:{from:hhmm(bounds.from),until:hhmm(bounds.until),minutes:Math.max(0,bounds.until-bounds.from)}, budgetLimit:bounds.budgetPaise/100, requiresStepFree:bounds.requiresStepFree, excluded};
  if (bounds.from >= bounds.until) return {status:'no-plan',input,plans:[],reasons:['There is no shared availability window. Ask the group to choose overlapping times.'],diagnostics};
  const eligible = activities.filter(activity => {
    let usable = true;
    if (input.settings.weather === 'rain' && !activity.indoor) { excluded.weather++; usable = false; }
    if (bounds.requiresStepFree && !activity.stepFree) { excluded.accessibility++; usable = false; }
    if (Math.round(activity.cost * 100) > bounds.budgetPaise) { excluded.budget++; usable = false; }
    if (Math.max(bounds.from, minutes(activity.opens,'Opening')) + activity.durationMinutes > Math.min(bounds.until, minutes(activity.closes,'Closing'))) { excluded.openingHours++; usable = false; }
    return usable;
  });
  diagnostics.eligibleActivities = eligible.length;
  const candidates = new Map();
  function visit(stops, used, previousEnd, costPaise) {
    if (stops.length === input.settings.maxStops) return;
    for (const activity of eligible) {
      if (used.has(activity.id)) continue;
      diagnostics.routesEvaluated++;
      const nextCost = costPaise + Math.round(activity.cost * 100);
      if (nextCost > bounds.budgetPaise) continue;
      const start = Math.max(stops.length ? previousEnd+input.settings.transferMinutes : bounds.from, minutes(activity.opens,'Opening'));
      const end = start + activity.durationMinutes;
      if (end > bounds.until || end > minutes(activity.closes,'Closing')) continue;
      const stop = {activityId:activity.id,name:activity.name,category:activity.category,start:hhmm(start),end:hhmm(end),durationMinutes:activity.durationMinutes,cost:activity.cost,stepFree:activity.stepFree,indoor:activity.indoor,area:activity.area};
      const selected = [...stops,stop], nextUsed = new Set([...used,activity.id]);
      const setKey = [...nextUsed].sort(compareText).join('|');
      const orderKey = selected.map(item => item.activityId).join('|');
      const candidate = {stops:selected,costPaise:nextCost,end,start:minutes(selected[0].start,'Start'),orderKey,coverage:scoresFor(input,selected)};
      const prior = candidates.get(setKey);
      diagnostics.feasibleRoutes++;
      if (!prior || candidate.end < prior.end || (candidate.end === prior.end && (candidate.start < prior.start || (candidate.start === prior.start && compareText(candidate.orderKey,prior.orderKey) < 0)))) candidates.set(setKey,candidate);
      visit(selected,nextUsed,end,nextCost);
    }
  }
  visit([],new Set(),bounds.from,0);
  const selectable = [...candidates.values()];
  diagnostics.distinctPlans = selectable.length;
  selectable.sort((a,b) => b.coverage.exactMinimum-a.coverage.exactMinimum || b.coverage.exactTotal-a.coverage.exactTotal || a.costPaise-b.costPaise || a.end-b.end || a.start-b.start || compareText(a.orderKey,b.orderKey));
  if (!selectable.length) {
    const reasons = ['No complete activity fits every person’s current constraints. No budget, time, access or weather constraint was relaxed.'];
    if (!activities.length) reasons.push('The activity list is empty. Add at least one activity.');
    if (excluded.budget) reasons.push(`${excluded.budget} activities exceed the lowest individual budget of ₹${(bounds.budgetPaise/100).toFixed(2)}.`);
    if (excluded.openingHours) reasons.push(`${excluded.openingHours} activities cannot fit their opening hours and the shared availability window.`);
    if (excluded.accessibility) reasons.push(`${excluded.accessibility} activities are excluded because step-free access is required.`);
    if (excluded.weather) reasons.push(`${excluded.weather} outdoor activities are excluded by the rain setting.`);
    return {status:'no-plan',input,plans:[],reasons,diagnostics};
  }
  const plans = selectable.slice(0,3).map(candidate => planFromStops(input,candidate.stops));
  return {status:'ok',input,plans,reasons:[],diagnostics};
}

function validatedPlan(input, rawPlan, activities) {
  if (!object(rawPlan) || !Array.isArray(rawPlan.stops) || rawPlan.stops.length < 1 || rawPlan.stops.length > input.settings.maxStops) error('Choose a complete plan before exporting.');
  const bounds = constraints(input), ids = new Set(), catalog = activities && new Map(activities.map(activity => [activity.id,activity]));
  let priorEnd, paise = 0;
  const stops = rawPlan.stops.map((stop,index) => {
    if (!object(stop)) error('An exported stop is invalid.');
    const activityId = id(stop.activityId, 'Activity ID');
    if (ids.has(activityId)) error('A plan cannot visit the same activity twice.');
    ids.add(activityId);
    const name = text(stop.name,'Activity name',100);
    if (!categorySet.has(stop.category)) error('An exported stop has an unknown category.');
    const start = minutes(stop.start,'Stop start'), end = minutes(stop.end,'Stop end');
    const durationMinutes = integer(stop.durationMinutes,'Stop duration',1,1439);
    if (end-start !== durationMinutes || start < bounds.from || end > bounds.until || (index && start < priorEnd+input.settings.transferMinutes)) error('The exported plan has inconsistent timing or violates shared availability or transfer time.');
    priorEnd = end;
    const cost = money(stop.cost,'Stop cost'), stepFree = bool(stop.stepFree,'Step-free access'), indoor = bool(stop.indoor,'Indoor setting');
    paise += Math.round(cost*100);
    if (bounds.requiresStepFree && !stepFree) error('The exported plan violates a step-free requirement.');
    if (input.settings.weather === 'rain' && !indoor) error('The exported plan includes an outdoor stop despite the rain setting.');
    const area = text(stop.area,'Activity area',100);
    if (catalog) {
      const activity = catalog.get(activityId);
      if (!activity) error('The exported plan contains an activity missing from this activity list.');
      for (const [key,value] of Object.entries({name,category:stop.category,durationMinutes,cost,stepFree,indoor,area})) if (activity[key] !== value) error(`The exported stop ${name} no longer matches its activity details. Plan again before exporting.`);
      if (start < minutes(activity.opens,'Opening') || end > minutes(activity.closes,'Closing')) error('The exported plan violates activity opening hours.');
    }
    return {activityId,name,category:stop.category,start:hhmm(start),end:hhmm(end),durationMinutes,cost,stepFree,indoor,area};
  });
  if (paise > bounds.budgetPaise) error('The exported plan exceeds an individual budget.');
  const plan = planFromStops(input,stops);
  for (const key of ['start','end','totalCost','totalMinutes']) if (rawPlan[key] !== undefined && rawPlan[key] !== plan[key]) error(`The exported plan has an inconsistent ${key}.`);
  return plan;
}

export function exportPlanJson(rawInput, rawPlan, rawActivities) {
  const input = validateInput(rawInput), activities = rawActivities === undefined ? undefined : validateActivities(rawActivities), plan = validatedPlan(input,rawPlan,activities);
  const payload = {format:'dayweave-plan',version:1,input,plan,...(activities ? {activities} : {}),notice:'Supplied planning data; bundled examples are fictional. Not a booking or live availability claim. Times are local wall-clock times.'};
  let encoded = JSON.stringify(payload,null,2);
  if (encoder.encode(encoded).byteLength > MAX_IMPORT_BYTES) encoded = JSON.stringify(payload);
  if (encoder.encode(encoded).byteLength > MAX_IMPORT_BYTES) error('This plan file exceeds the 100 KB import limit. Shorten activity descriptions or remove unused activities, then plan again before exporting.');
  return encoded;
}

export function importPlanningJson(source) {
  if (typeof source !== 'string' || encoder.encode(source).byteLength > MAX_IMPORT_BYTES) error('Choose a JSON file no larger than 100 KB.');
  let parsed;
  try { parsed = JSON.parse(source); } catch { error('This file is not valid JSON.'); }
  if (!object(parsed)) error('This file does not contain a planning input.');
  if (parsed.format === 'dayweave-plan') {
    if (parsed.version !== 1) error('This plan file version is not supported.');
    const input = validateInput(parsed.input);
    const activities = parsed.activities === undefined ? undefined : validateActivities(parsed.activities);
    if (parsed.plan !== undefined) validatedPlan(input,parsed.plan,activities);
    return input;
  }
  return validateInput(parsed);
}

const calendarText = value => value.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
function foldCalendarLine(line) {
  const lines = []; let current = '', count = 0;
  for (const character of line) {
    const size = encoder.encode(character).byteLength;
    if (count+size > 75) { lines.push(current); current = ' '; count = 1; }
    current += character; count += size;
  }
  lines.push(current);
  return lines.join('\r\n');
}

/** RFC 5545 floating local times: intentionally no TZID or UTC suffix on DTSTART/DTEND. */
export function createCalendar(rawInput, rawPlan, rawActivities) {
  const input = validateInput(rawInput), activities = rawActivities === undefined ? undefined : validateActivities(rawActivities), plan = validatedPlan(input,rawPlan,activities);
  const compactDate = input.date.replace(/-/g,''), stamp = new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  const at = time => compactDate+'T'+time.replace(':','')+'00';
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Dayweave//Group Outing Planner//EN','CALSCALE:GREGORIAN'];
  for (const [index,stop] of plan.stops.entries()) {
    const description = `Planning-data snapshot. Bundled sample activities are fictional. Not a booking or a live price/access claim.\n₹${stop.cost.toFixed(2)} per person. ${stop.stepFree ? 'Marked step-free' : 'Not marked step-free'}. ${stop.indoor ? 'Indoors' : 'Outdoors'}.\nPart ${index+1} of ${plan.stops.length}. Local wall-clock times; confirm your timezone and travel.\nGroup: ${input.people.map(person => person.name).join(', ')}.`;
    lines.push('BEGIN:VEVENT',`UID:${plan.id}-${compactDate}-${stop.activityId}-${stop.start.replace(':','')}@dayweave.example`,`DTSTAMP:${stamp}`,`DTSTART:${at(stop.start)}`,`DTEND:${at(stop.end)}`,`SUMMARY:${calendarText(stop.name)}`,`LOCATION:${calendarText(stop.area)}`,`DESCRIPTION:${calendarText(description)}`,'STATUS:TENTATIVE','END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldCalendarLine).join('\r\n')+'\r\n';
}
