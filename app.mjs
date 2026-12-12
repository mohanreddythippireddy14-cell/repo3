import {DEFAULT_INPUT, SAMPLE_ACTIVITIES, validateInput, validateActivities, planOuting, exportPlanJson, importPlanningJson, createCalendar} from './planner.mjs';
import {runPlanningAgents, explainPlan, runAgentNetwork, createPlanningActions} from './agent-runtime.mjs';
import {restorePlanSelection} from './workspace.mjs';

const $ = selector => document.querySelector(selector);
const clone = value => structuredClone(value);
const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money = value => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(value);
const categories = ['art','food','nature','culture','active'];
const categoryLabel = category => category[0].toUpperCase()+category.slice(1);
const STORAGE = 'dayweave.workspace.v1';
const MAX_FILE_BYTES = 100*1024;
const icons = {
  art:'<path d="M4 19V7h16v12H4ZM6 7l2-4h8l2 4M9 11v4m6-4v4"/>',
  food:'<path d="M5 3v6c0 4 6 4 6 0V3M8 3v18m10-18v18m-3-18v8h3"/>',
  nature:'<path d="M12 21V9m0 8C3 17 3 8 5 3c8 1 10 8 7 14m1-2c2-7 7-8 10-7-1 6-5 10-10 9"/>',
  culture:'<path d="m3 8 9-5 9 5H3Zm2 3v8m5-8v8m4-8v8m5-8v8M3 21h18"/>',
  active:'<circle cx="15" cy="4" r="2"/><path d="m5 10 5-3 5 5h5M10 8l-2 7 6 3v4m-6-7-4 6"/>'
};
const icon = category => `<svg viewBox="0 0 26 26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[category]||icons.culture}</svg>`;
const uid = prefix => `${prefix}-${crypto.randomUUID().slice(0,12)}`;
const duration = minutes => `${Math.floor(minutes/60)?`${Math.floor(minutes/60)}h `:''}${minutes%60?`${minutes%60}m`:''}`.trim() || '0m';
const dateLabel = value => new Intl.DateTimeFormat('en-IN',{weekday:'long',day:'numeric',month:'long'}).format(new Date(`${value}T12:00:00`));
let draft = clone(DEFAULT_INPUT), activities = clone(SAMPLE_ACTIVITIES), lastResult = null, selectedPlan = null;
let dirty = true, runController = null, explanationController = null, version = 0, explanationVersion = 0, importGeneration = 0, showAllPlaces = false, initialPlanId = null;

function readInput() {
  return {version:1,date:$('#outing-date').value,people:[...$('#people').querySelectorAll('.person-card')].map(card=>({
    id:card.dataset.person,
    name:card.querySelector('[data-field="name"]').value,
    budget:Number(card.querySelector('[data-field="budget"]').value || NaN),
    availableFrom:card.querySelector('[data-field="availableFrom"]').value,
    availableUntil:card.querySelector('[data-field="availableUntil"]').value,
    interests:[...card.querySelectorAll('[data-interest]:checked')].map(input=>input.value),
    stepFree:card.querySelector('[data-field="stepFree"]').checked
  })),settings:{weather:$('#rain-mode').checked?'rain':'clear',maxStops:Number($('#max-stops').value),transferMinutes:Number($('#transfer-minutes').value||NaN)}};
}

function renderPeople(people, openId = null) {
  $('#people').innerHTML = people.map((person,index)=>`<details class="person-card" data-person="${esc(person.id)}" ${person.id===openId?'open':''}>
    <summary><span class="avatar avatar-${index%3}" aria-hidden="true">${esc(person.name.trim().slice(0,1)||'?')}</span><span class="person-brief"><strong>${esc(person.name||'Someone new')}</strong><small>${esc(money(person.budget))} max · ${esc(person.availableFrom)}–${esc(person.availableUntil)}</small></span><span class="edit-label">Edit</span></summary>
    <div class="person-fields"><div class="setting-row"><div class="field"><label for="name-${esc(person.id)}">Name</label><input id="name-${esc(person.id)}" data-field="name" type="text" maxlength="60" required value="${esc(person.name)}" autocomplete="off"></div><div class="field"><label for="budget-${esc(person.id)}">Budget (₹ / person)</label><input id="budget-${esc(person.id)}" data-field="budget" type="number" min="0" max="1000000" step="0.01" required value="${esc(person.budget)}"></div></div>
    <div class="setting-row"><div class="field"><label for="from-${esc(person.id)}">Free from</label><input id="from-${esc(person.id)}" data-field="availableFrom" type="time" value="${esc(person.availableFrom)}" required></div><div class="field"><label for="until-${esc(person.id)}">Until</label><input id="until-${esc(person.id)}" data-field="availableUntil" type="time" value="${esc(person.availableUntil)}" required></div></div>
    <span class="interest-label" id="interest-label-${esc(person.id)}">A little of what I love</span><div class="interests" role="group" aria-labelledby="interest-label-${esc(person.id)}">${categories.map(category=>`<label class="interest-chip"><input type="checkbox" data-interest value="${category}" ${person.interests.includes(category)?'checked':''}>${categoryLabel(category)}</label>`).join('')}</div>
    <label class="check-row"><input type="checkbox" data-field="stepFree" ${person.stepFree?'checked':''}><span>I need step-free places</span></label>
    <button type="button" class="text-button remove-person" data-remove-person="${esc(person.id)}" ${people.length===1?'disabled':''}>Remove ${esc(person.name||'this person')}</button></div></details>`).join('');
  $('#people-count').textContent = `${people.length} ${people.length===1?'person':'people'}`;
  $('#add-person').disabled = people.length>=8;
}

function renderInputs(input, openId=null) {
  renderPeople(input.people,openId);
  $('#outing-date').value=input.date;
  $('#max-stops').value=String(input.settings.maxStops);
  $('#transfer-minutes').value=String(input.settings.transferMinutes);
  $('#rain-mode').checked=input.settings.weather==='rain';
}

function invalidate(message='Your group changed. Make a fresh plan to see what fits.') {
  dirty=true; version++;
  runController?.abort(); resetExplanation('Planning details changed. Make a current plan before requesting an explanation.');
  $('#make-plan').disabled=false;
  $('#planning-form').removeAttribute('aria-busy');
  $('#results').classList.add('muted-previous');
  $('#plan-status').textContent=message;
  $('#plan-status').classList.add('stale');
  $('#explain-plan').disabled=true;
  $('#save-status').textContent='Changes aren’t saved yet. Make a fresh plan to save them.';
  for (const button of $('#results').querySelectorAll('button')) button.disabled=true;
}

function resetExplanation(message) {
  explanationVersion++;
  explanationController?.abort(); explanationController=null;
  $('#provider-explanation').hidden=true;$('#provider-explanation').textContent='';
  $('#cancel-explanation').disabled=true;
  $('#provider-status').textContent=message;
  $('#explain-plan').disabled=dirty||!selectedPlan;
}

function saveWorkspace(input) {
  try {
    localStorage.setItem(STORAGE,JSON.stringify({input,activities,selectedPlanId:dirty?null:selectedPlan?.id||null}));
    $('#save-status').textContent='Saved in this browser. Export a copy to keep it.';
  } catch { $('#save-status').textContent='Browser storage is unavailable. Export a copy to keep your plan.'; }
}

function formError(message) {
  const node=$('#form-error'); node.textContent=message; node.hidden=false; node.focus();
  document.title='Check your details — Dayweave';
}

function renderTrace(result) {
  const reports=result.agentReports||{};
  const steps=[
    ['Budget check', `Each person can afford the full outing. The shared ceiling is ${money(Math.min(...result.input.people.map(person=>person.budget)))} per person.`],
    ['Schedule check', 'Shared availability, opening hours, visit length and the transfer estimate are checked together.'],
    ['Interests check', 'Plans are compared by the lowest individual interest match first, then the whole group and cost.']
  ];
  $('#agent-trace').innerHTML=steps.map(([name,description])=>`<li><strong>${name}.</strong> ${esc(description)}</li>`).join('')+`<li><strong>Result.</strong> ${result.status==='ok'?`${result.plans.length} feasible ${result.plans.length===1?'option':'options'} returned.`:'No feasible option found. Your limits were kept.'}</li>`;
  if (result.status!=='ok') $('#agent-trace').firstElementChild.lastChild.textContent=' The group’s budget ceiling was checked. No suitable complete plan passed all constraints.';
}

function renderPlan() {
  const output=$('#results'); output.classList.remove('muted-previous');
  if(!lastResult||lastResult.status!=='ok'||!selectedPlan) {
    const reasons=lastResult?.reasons?.length?lastResult.reasons:['Add some places and adjust the group details, then try again.'];
    output.innerHTML=`<section class="no-plan"><span class="no-plan-icon" aria-hidden="true">◔</span><h3>This day needs another look.</h3><p>No plan fits all the current limits. Nothing was silently changed.</p><ul>${reasons.map(reason=>`<li>${esc(typeof reason==='string'?reason:JSON.stringify(reason))}</li>`).join('')}</ul><p>Try a wider shared time window, another place, or a different stop count. Only change a person’s budget or access needs with their agreement.</p><button type="button" class="button outline" id="edit-group">Review our group</button></section>`;
    $('#explain-plan').disabled=true; return;
  }
  const plan=selectedPlan,input=lastResult.input;
  const alternate=lastResult.plans.filter(item=>item.id!==plan.id);
  const categoriesInPlan=[...new Set(plan.stops.map(stop=>categoryLabel(stop.category)))];
  output.innerHTML=`<article class="plan-card" aria-label="Selected outing plan"><header class="plan-card-header"><span class="best-fit"><span aria-hidden="true">✳</span> ${plan.id===lastResult.plans[0].id?'YOUR BEST FIT':'YOUR CHOSEN ALTERNATIVE'}</span><p class="plan-date">${esc(dateLabel(input.date))}</p><h3>${esc(categoriesInPlan.join(', ').replace(/, ([^,]*)$/,' & $1'))}. A little together.</h3><div class="plan-metrics"><span class="metric"><strong>${esc(money(plan.totalCost))}</strong> / person</span><span class="metric"><strong>${esc(duration(plan.totalMinutes))}</strong> together</span><span class="metric"><strong>${plan.stops.length}</strong> ${plan.stops.length===1?'stop':'stops'}</span></div></header>
      <div class="itinerary">${plan.stops.map((stop,index)=>{const activity=activities.find(item=>item.id===stop.activityId);return `<section class="stop"><time class="stop-time">${esc(stop.start)}</time><div class="stop-node category-${esc(stop.category)}">${icon(stop.category)}</div><div class="stop-body"><div class="stop-top"><h4>${esc(stop.name)}</h4><span class="stop-cost">${stop.cost===0?'Free':esc(money(stop.cost))}</span></div><p class="stop-description">${esc(activity?.description||stop.area)}</p><div class="stop-meta"><span>${esc(duration(stop.durationMinutes))} · until ${esc(stop.end)}</span><span>${esc(stop.area)}</span>${stop.indoor?'<span>Indoors</span>':''}${stop.stepFree?'<span>Step-free listed</span>':''}</div>${index<plan.stops.length-1?`<p class="transfer">${input.settings.transferMinutes} min transfer allowance${timeDifference(plan.stops[index+1].start,stop.end)>input.settings.transferMinutes?` + ${timeDifference(plan.stops[index+1].start,stop.end)-input.settings.transferMinutes} min waiting`:''}</p>`:''}</div></section>`;}).join('')}</div>
      <div class="fit-section"><h4>Something for everyone</h4>${plan.scores.map((score,index)=>{const person=input.people.find(item=>item.id===score.personId);return `<div class="fit-person"><span class="avatar avatar-${index%3}" aria-hidden="true">${esc(score.name.slice(0,1))}</span><strong>${esc(score.name)}</strong><progress class="fit-track" value="${score.satisfaction}" max="100" aria-label="${esc(score.name)} interest coverage">${score.satisfaction}%</progress><span class="fit-value">${score.matchedInterests.length} of ${person.interests.length} interests</span></div>`;}).join('')}<p class="fit-note">Interest coverage measures what’s in the plan, not how much someone will enjoy it. ${esc(plan.explanation.filter(value=>/not covered|not represented|unmatched|not include|missing|uncovered/i.test(value)).join(' '))}</p></div>
      <div class="plan-actions"><button id="export-calendar" type="button" class="button dark">Add to calendar</button><button id="export-json" type="button" class="button outline">Save this plan</button><span class="plan-export-note">Times use your calendar’s local zone.</span></div></article>
      ${alternate.length?`<section class="alternatives"><div class="alternatives-heading"><h3>Another way to spend the day</h3><span>Same limits, different possibilities</span></div><div class="alternative-grid">${alternate.map(item=>`<button type="button" class="alternative" data-plan="${esc(item.id)}"><small>CHOOSE THIS PLAN</small><strong>${esc(item.stops.map(stop=>stop.name).join(' + '))}</strong><span class="alternative-bottom"><span>${esc(money(item.totalCost))} / person</span><span>${esc(duration(item.totalMinutes))}</span></span></button>`).join('')}</div></section>`:''}`;
  $('#explain-plan').disabled=dirty;
}

function timeDifference(later,earlier) {
  const toMinutes=value=>value.split(':').reduce((hours,mins)=>Number(hours)*60+Number(mins));
  return toMinutes(later)-toMinutes(earlier);
}

async function makePlan({focus=false,preferredPlanId=null}={}) {
  $('#form-error').hidden=true; document.title='Dayweave — One good plan for everyone';
  let input;
  try {input=validateInput(readInput());activities=validateActivities(activities);} catch(error) {formError(error.message);return;}
  dirty=true;resetExplanation('No provider has been contacted for this plan.');
  for(const button of $('#results').querySelectorAll('button'))button.disabled=true;
  const thisVersion=++version; runController?.abort(); runController=new AbortController();
  $('#make-plan').disabled=true; $('#planning-form').setAttribute('aria-busy','true');
  $('#plan-status').textContent='Checking budgets, time and everyone’s interests…';
  $('#plan-status').classList.remove('stale');
  try {
    const result=await runPlanningAgents(input,{activities,signal:runController.signal});
    if(thisVersion!==version)return;
    const selection=restorePlanSelection(result,preferredPlanId);
    lastResult=result; selectedPlan=selection.plan; draft=result.input; dirty=false;
    $('#plan-status').textContent=result.status==='ok'?`${result.plans.length} ${result.plans.length===1?'plan fits':'plans fit'} your group. Every hard limit checked.`:'No plan fits yet. See what needs a second look.';
    if(selection.restored)$('#plan-status').textContent+=' Your chosen plan is restored.';
    if(selection.unavailable)$('#plan-status').textContent+=' The saved choice no longer fits; the current best option is shown.';
    saveWorkspace(result.input); renderPlan();renderTrace(result);
    if(focus)$('#results').focus({preventScroll:true});
  } catch(error) {
    if(thisVersion!==version)return;
    formError(error.name==='AbortError'?'Planning stopped. You can try again.':error.message);
    $('#plan-status').textContent='Planning needs your attention.';
  } finally {if(thisVersion===version){$('#make-plan').disabled=false;$('#planning-form').removeAttribute('aria-busy');}}
}

function renderPlaces() {
  const visible=showAllPlaces?activities:activities.slice(0,8);
  const customCount=activities.filter(activity=>!SAMPLE_ACTIVITIES.some(sample=>Object.keys(sample).every(key=>sample[key]===activity[key]))).length;
  const sampleCount=activities.length-customCount;
  $('#catalog-mode').textContent=!activities.length?'No places added':customCount?`${customCount} of your places · ${sampleCount} fictional samples`:'Fictional sample neighborhood';
  $('#place-list').innerHTML=visible.length?visible.map(activity=>`<article class="place-card"><div class="place-art category-${esc(activity.category)}"><span class="place-type">${categoryLabel(activity.category)}</span>${icon(activity.category)}</div><div class="place-content"><h3>${esc(activity.name)}</h3><p>${esc(activity.description)}</p><div class="place-info"><span>${activity.cost===0?'Free':esc(money(activity.cost))}</span><span>${esc(duration(activity.durationMinutes))}</span><span>${esc(activity.opens)}–${esc(activity.closes)}</span></div><div class="place-access"><span>${activity.indoor?'Indoors':'Outdoors'} · ${activity.stepFree?'Step-free listed':'Steps or unverified access'}</span><button class="remove-place" type="button" data-remove-place="${esc(activity.id)}" aria-label="Remove ${esc(activity.name)}">Remove</button></div></div></article>`).join(''):'<p class="empty-places">Your list is empty. Add places you know, or reset the example to explore the planner.</p>';
  $('#show-all-places')?.remove();
  if(!showAllPlaces&&activities.length>8) {
    const button=document.createElement('button');button.id='show-all-places';button.type='button';button.className='text-button';button.textContent=`Show all ${activities.length} places`;button.addEventListener('click',()=>{showAllPlaces=true;renderPlaces();});$('#place-list').after(button);
  }
  $('#add-place').disabled=activities.length>=30;
}

function download(content,type,filename) {
  const url=URL.createObjectURL(new Blob([content],{type}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download=filename;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

$('#planning-form').addEventListener('submit',event=>{event.preventDefault();makePlan({focus:true});});
$('#planning-form').addEventListener('input',event=>{
  const card=event.target.closest('.person-card');
  if(card){const name=card.querySelector('[data-field="name"]').value;card.querySelector('.person-brief strong').textContent=name||'Someone new';card.querySelector('.avatar').textContent=name.trim().slice(0,1)||'?';const budget=card.querySelector('[data-field="budget"]').value;card.querySelector('.person-brief small').textContent=`${budget===''?'Budget needed':money(Number(budget))} max · ${card.querySelector('[data-field="availableFrom"]').value}–${card.querySelector('[data-field="availableUntil"]').value}`;}
  invalidate();
});
$('#add-person').addEventListener('click',()=>{const input=readInput();if(input.people.length>=8)return;const person={id:uid('person'),name:`Friend ${input.people.length+1}`,budget:500,availableFrom:'10:00',availableUntil:'17:00',interests:['food'],stepFree:false};input.people.push(person);renderPeople(input.people,person.id);invalidate();$(`#name-${person.id}`).focus();});
$('#people').addEventListener('click',event=>{const button=event.target.closest('[data-remove-person]');if(!button)return;const input=readInput();if(input.people.length<=1)return;input.people=input.people.filter(person=>person.id!==button.dataset.removePerson);renderPeople(input.people);invalidate();$('#add-person').focus();});
$('#results').addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button||button.disabled)return;
  if(button.id==='edit-group'){const first=$('.person-card');if(first){first.open=true;first.querySelector('input').focus();}return;}
  if(dirty||!selectedPlan)return;
  if(button.dataset.plan){selectedPlan=lastResult.plans.find(plan=>plan.id===button.dataset.plan);resetExplanation('You selected another plan. Its optional explanation is ready when you are.');renderPlan();saveWorkspace(lastResult.input);$('#results').focus({preventScroll:true});return;}
  try {
    if(button.id==='export-calendar')download(createCalendar(lastResult.input,selectedPlan,activities),'text/calendar;charset=utf-8',`dayweave-${lastResult.input.date}.ics`);
    if(button.id==='export-json')download(exportPlanJson(lastResult.input,selectedPlan,activities),'application/json',`dayweave-${lastResult.input.date}.json`);
  }catch(error){formError(error.message);}
});
$('#reset-sample').addEventListener('click',()=>{invalidate();draft=clone(DEFAULT_INPUT);activities=clone(SAMPLE_ACTIVITIES);showAllPlaces=false;renderInputs(draft);renderPlaces();makePlan();});
$('#import-label').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();$('#import-file').click();}});
$('#import-file').addEventListener('change',async event=>{
  const file=event.target.files?.[0];if(!file)return;
  const importVersion=version, thisImport=++importGeneration;
  try {if(file.size>MAX_FILE_BYTES)throw new Error('Use a plan file smaller than 100 KiB.');const raw=await file.text();if(version!==importVersion||thisImport!==importGeneration)return;const input=importPlanningJson(raw);const parsed=JSON.parse(raw);const catalog=parsed.activities===undefined?clone(SAMPLE_ACTIVITIES):validateActivities(parsed.activities);invalidate();draft=input;activities=catalog;renderInputs(input);renderPlaces();await makePlan({focus:true,preferredPlanId:typeof parsed.plan?.id==='string'?parsed.plan.id:null});if(thisImport===importGeneration)$('#plan-status').textContent+= ' Imported your saved group and places.';}catch(error){if(version===importVersion&&thisImport===importGeneration)formError(`Could not import: ${error.message}`);}finally{if(thisImport===importGeneration)event.target.value='';}
});
$('#add-place').addEventListener('click',()=>{$('#place-form').reset();$('#place-error').hidden=true;$('#place-dialog').showModal();$('#place-name').focus();});
$('#close-place').addEventListener('click',()=>$('#place-dialog').close());
$('#place-form').addEventListener('submit',event=>{
  event.preventDefault();
  try {
    const category=$('#place-category').value;
    const next={id:uid('custom'),name:$('#place-name').value,category,description:$('#place-description').value.trim()||'A place added by your group. Confirm the details before you go.',durationMinutes:Number($('#place-duration').value||NaN),cost:Number($('#place-cost').value||NaN),opens:$('#place-opens').value,closes:$('#place-closes').value,stepFree:$('#place-stepfree').checked,indoor:$('#place-indoor').checked,area:$('#place-area').value,color:'#64885c'};
    activities=validateActivities([...activities,next]);showAllPlaces=true;renderPlaces();invalidate('Your places changed. Make a fresh plan with the updated list.');saveWorkspace(draft);$('#save-status').textContent='Places saved. Make a fresh plan to save group edits.';$('#place-dialog').close();$('#make-plan').focus();
  }catch(error){$('#place-error').textContent=error.message;$('#place-error').hidden=false;}
});
$('#place-list').addEventListener('click',event=>{const button=event.target.closest('[data-remove-place]');if(!button)return;activities=activities.filter(activity=>activity.id!==button.dataset.removePlace);renderPlaces();invalidate('Your places changed. Make a fresh plan with the updated list.');saveWorkspace(draft);$('#save-status').textContent='Places saved. Make a fresh plan to save group edits.';});

function approveProvider(proposal) {
  return new Promise(resolve=>{
    const dialog=$('#consent-dialog');let settled=false;
    const done=approved=>{if(settled)return;settled=true;dialog.close();$('#approve-consent').removeEventListener('click',yes);$('#deny-consent').removeEventListener('click',no);dialog.removeEventListener('cancel',cancel);proposal.signal?.removeEventListener('abort',no);resolve(approved);};
    const yes=()=>done(true),no=()=>done(false),cancel=event=>{event.preventDefault();done(false);};
    if(proposal.signal?.aborted){resolve(false);return;}
    $('#consent-content').textContent=JSON.stringify({destination:proposal.url||proposal.origin,model:proposal.model,purpose:proposal.purpose,data:proposal.payload},null,2);
    $('#approve-consent').addEventListener('click',yes);$('#deny-consent').addEventListener('click',no);dialog.addEventListener('cancel',cancel);proposal.signal?.addEventListener('abort',no,{once:true});dialog.showModal();$('#deny-consent').focus();
  });
}

$('#explain-plan').addEventListener('click',async()=>{
  if(dirty||!selectedPlan)return;
  const epoch=++explanationVersion;explanationController?.abort();explanationController=new AbortController();
  $('#explain-plan').disabled=true;$('#cancel-explanation').disabled=false;$('#provider-explanation').hidden=true;$('#provider-status').textContent='Preparing a request for your review…';
  try {
    const provider={endpoint:$('#provider-endpoint').value,model:$('#provider-model').value,key:$('#provider-key').value};
    const teamMode=$('#provider-mode').value==='team';
    const common={input:lastResult.input,provider,approve:approveProvider,signal:explanationController.signal};
    const explanation=teamMode
      ? await runAgentNetwork({...common,actions:createPlanningActions({input:lastResult.input,activities,plan:selectedPlan})})
      : await explainPlan({...common,plan:selectedPlan,activities});
    if(epoch!==explanationVersion)return;
    $('#provider-explanation').textContent=explanation.text;$('#provider-explanation').hidden=false;$('#provider-status').textContent=`${teamMode?'Agent team response':'Explanation'} returned by ${explanation.origin||new URL(provider.endpoint).origin}. The checked plan is unchanged.`;
  }catch(error){if(epoch===explanationVersion)$('#provider-status').textContent=error.name==='AbortError'?'Request stopped. No further request will be sent.':error.message;}
  finally {if(epoch===explanationVersion){$('#explain-plan').disabled=dirty||!selectedPlan;$('#cancel-explanation').disabled=true;}}
});
$('#cancel-explanation').addEventListener('click',()=>explanationController?.abort());
$('#clear-key').addEventListener('click',()=>{resetExplanation('API key cleared from this tab.');$('#provider-key').value='';});

try {
  const stored=localStorage.getItem(STORAGE);
  if(stored&&new TextEncoder().encode(stored).byteLength<=200*1024){const parsed=JSON.parse(stored);draft=validateInput(parsed.input);activities=validateActivities(parsed.activities);initialPlanId=typeof parsed.selectedPlanId==='string'?parsed.selectedPlanId:null;}
}catch {$('#save-status').textContent='Saved details could not be read. The example is ready instead.';}
renderInputs(draft);renderPlaces();await makePlan({preferredPlanId:initialPlanId});
window.Dayweave=Object.freeze({planOuting,runPlanningAgents,version:'0.2.0'});
