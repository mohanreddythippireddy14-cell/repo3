import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_INPUT,SAMPLE_ACTIVITIES,planOuting,exportPlanJson} from '../planner.mjs';

// This is an event/state fixture for the actual app module, not a rendered
// browser or a layout/accessibility test. Every fetch is an in-memory fixture.
const STORAGE='dayweave.workspace.v1';
const clone=value=>structuredClone(value);
const unescapeHTML=value=>value.replace(/&(amp|lt|gt|quot|#39);/g,(_,entity)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"}[entity]));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
let fixtureNumber=0;

function deferred() {
  let settle,settled=false;
  const promise=new Promise(resolve=>{settle=resolve;});
  return {promise,resolve:value=>{if(!settled){settled=true;settle(value);}}};
}
async function until(condition,message='Expected asynchronous state was not reached') {
  for(let attempt=0;attempt<40;attempt++){if(condition())return;await flush();}
  assert.ok(condition(),message);
}

async function setup(t,initialWorkspace) {
  const nodes=new Map(),storage=new Map(),requests=[],inFlight=new Set(),fileReads=[];
  if(initialWorkspace)storage.set(STORAGE,JSON.stringify(initialWorkspace));
  let document;
  class Element {
    constructor(id='',tag='div') {
      this.id=id;this.tag=tag;this.value='';this.textContent='';this.hidden=false;this.disabled=false;this.checked=false;this.open=false;
      this.dataset={};this.events=new Map();this.children=[];this.buttons=[];this.attributes=new Map();this.classes=new Set();
      this.classList={add:(...names)=>names.forEach(name=>this.classes.add(name)),remove:(...names)=>names.forEach(name=>this.classes.delete(name)),contains:name=>this.classes.has(name)};
    }
    addEventListener(kind,listener){if(!this.events.has(kind))this.events.set(kind,[]);this.events.get(kind).push(listener);}
    removeEventListener(kind,listener){this.events.set(kind,(this.events.get(kind)||[]).filter(item=>item!==listener));}
    emit(kind,event={}) {
      const work=[...(this.events.get(kind)||[])].map(listener=>{
        const pending=Promise.resolve(listener({target:this,preventDefault(){},...event}));
        inFlight.add(pending);pending.then(()=>inFlight.delete(pending),()=>inFlight.delete(pending));return pending;
      });
      return Promise.all(work);
    }
    click(){return this.disabled?Promise.resolve():this.emit('click');}
    setAttribute(name,value){this.attributes.set(name,value);}
    removeAttribute(name){this.attributes.delete(name);}
    focus(){document.activeElement=this;}
    after(){} append(){} remove(){} reset(){}
    close(){this.open=false;}
    showModal(){this.open=true;}
    closest(selector){
      if(selector==='button')return this.tag==='button'?this:null;
      if(selector==='.person-card')return this.personCard||null;
      if(selector==='[data-remove-place]')return this.dataset.removePlace?this:null;
      if(selector==='[data-remove-person]')return this.dataset.removePerson?this:null;
      return null;
    }
    set innerHTML(html) {
      this.html=html;
      if(this.id==='people') {
        this.children=[...html.matchAll(/<details class="person-card" data-person="([^"]+)"[^>]*>([\s\S]*?)<\/details>/g)].map(match=>{
          const card=new Element();card.dataset.person=unescapeHTML(match[1]);card.personCard=card;card.fields=new Map();card.interests=[];
          const named={'.person-brief strong':new Element(),'.person-brief small':new Element(),'.avatar':new Element()};
          for(const input of match[2].matchAll(/<input\b([^>]+)>/g)) {
            const attributes=input[1],id=/\bid="([^"]*)"/.exec(attributes)?.[1]||'',field=/data-field="([^"]+)"/.exec(attributes)?.[1];
            const element=new Element(id,'input');element.personCard=card;element.value=unescapeHTML(/\bvalue="([^"]*)"/.exec(attributes)?.[1]||'');element.checked=/\bchecked\b/.test(attributes);
            if(id)nodes.set(id,element);if(field)card.fields.set(field,element);if(attributes.includes('data-interest'))card.interests.push(element);
          }
          card.querySelector=selector=>{const field=/data-field="([^"]+)"/.exec(selector)?.[1];return field?card.fields.get(field):selector==='input'?card.fields.get('name'):named[selector];};
          card.querySelectorAll=selector=>selector==='[data-interest]:checked'?card.interests.filter(element=>element.checked):[];
          return card;
        });
      }
      if(this.id==='results') {
        this.buttons=[...html.matchAll(/<button\b([^>]+)>/g)].map(match=>{
          const attributes=match[1],id=/\bid="([^"]*)"/.exec(attributes)?.[1]||'',element=new Element(id,'button');
          const plan=/data-plan="([^"]*)"/.exec(attributes)?.[1];if(plan)element.dataset.plan=unescapeHTML(plan);
          element.disabled=/\bdisabled\b/.test(attributes);if(id)nodes.set(id,element);return element;
        });
      }
      if(this.id==='agent-trace')this.firstElementChild={lastChild:{textContent:''}};
    }
    get innerHTML(){return this.html||'';}
    querySelectorAll(selector){if(this.id==='people'&&selector==='.person-card')return this.children;if(selector==='button')return this.buttons;return [];}
    querySelector(){return null;}
  }
  const node=id=>{if(!nodes.has(id))nodes.set(id,new Element(id));return nodes.get(id);};
  document={title:'',activeElement:null,querySelector:selector=>selector.startsWith('#')?node(selector.slice(1)):selector==='.person-card'?node('people').children[0]||null:null,createElement:tag=>new Element('',tag),body:new Element()};
  const globals=new Map(['document','window','localStorage','fetch'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  Object.defineProperty(globalThis,'document',{configurable:true,writable:true,value:document});
  Object.defineProperty(globalThis,'window',{configurable:true,writable:true,value:{}});
  Object.defineProperty(globalThis,'localStorage',{configurable:true,writable:true,value:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)}});
  Object.defineProperty(globalThis,'fetch',{configurable:true,writable:true,value:async(url,options)=>{
    const response=deferred();requests.push({url,options,response});return response.promise;
  }});
  t.after(async()=>{
    await node('cancel-explanation').emit('click');
    if(node('consent-dialog').open)await node('deny-consent').emit('click');
    for(const read of fileReads)read.deferred.resolve(read.raw);
    for(const request of requests)request.response.resolve(completion('Fixture cleanup.'));
    await Promise.allSettled([...inFlight]);await flush();
    for(const [key,descriptor]of globals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
  });
  const appURL=new URL('../app.mjs',import.meta.url);appURL.searchParams.set('ui-state-fixture',String(++fixtureNumber));
  await import(appURL.href);
  assert.equal(node('form-error').hidden,true,'Initial application setup should not fail validation.');
  const trigger=(id,kind,event={})=>node(id).emit(kind,event);
  const buttonEvent=dataset=>{const button=new Element('','button');button.dataset=dataset;return {target:button};};
  const choosePlan=id=>trigger('results','click',buttonEvent({plan:id}));
  const beginImport=raw=>{
    const read={raw,deferred:deferred()};fileReads.push(read);
    node('import-file').files=[{size:new TextEncoder().encode(raw).byteLength,text:()=>read.deferred.promise}];
    const pending=trigger('import-file','change');
    return {pending,release:()=>read.deferred.resolve(raw)};
  };
  const beginExplanation=()=>{
    node('provider-endpoint').value='https://fixture.example/v1/chat/completions';node('provider-model').value='fixture-model';node('provider-key').value='fixture-only';
    return trigger('explain-plan','click');
  };
  return {node,storage,requests,trigger,choosePlan,beginImport,beginExplanation,buttonEvent};
}

function completion(content) {
  return new Response(JSON.stringify({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]}),{headers:{'Content-Type':'application/json'}});
}
async function approveExplanation(fixture) {
  await until(()=>fixture.node('consent-dialog').open,'The explanation should request explicit consent.');
  const index=fixture.requests.length;
  await fixture.trigger('approve-consent','click');
  await until(()=>fixture.requests.length>index,'Approved explanation should reach only the fixture transport.');
  return fixture.requests[index];
}
function namedInput(name) {const input=clone(DEFAULT_INPUT);input.people[0].name=name;return input;}

test('custom-place explanations validate against the active catalog and contact nobody before approval', async t=>{
  const input=clone(DEFAULT_INPUT);input.people=[input.people[0]];input.people[0].interests=['art'];input.settings.maxStops=1;
  const activities=[{id:'custom-gallery',name:'My Custom Gallery',category:'art',description:'User-supplied planning data',durationMinutes:30,cost:0,opens:'09:00',closes:'18:00',stepFree:true,indoor:true,area:'My neighborhood',color:'#64885c'}];
  const fixture=await setup(t,{input,activities});
  const pending=fixture.beginExplanation();
  await until(()=>fixture.node('consent-dialog').open);
  assert.match(fixture.node('consent-content').textContent,/My Custom Gallery/);
  assert.equal(fixture.requests.length,0);
  await fixture.trigger('deny-consent','click');await pending;
  assert.equal(fixture.requests.length,0);assert.match(fixture.node('provider-status').textContent,/declined/i);
});

test('replanning cancels an alternative’s explanation and cannot display its late response on the best plan', async t=>{
  const fixture=await setup(t),alternative=planOuting(DEFAULT_INPUT).plans[1];
  await fixture.choosePlan(alternative.id);
  const pending=fixture.beginExplanation(),request=await approveExplanation(fixture);
  await fixture.trigger('planning-form','submit');
  await until(()=>fixture.node('plan-status').textContent.includes('Every hard limit checked'));
  request.response.resolve(completion('OLD ALTERNATIVE EXPLANATION'));
  await pending;await flush();
  assert.equal(request.options.signal.aborted,true);
  assert.match(fixture.node('results').innerHTML,/YOUR BEST FIT/);
  assert.equal(fixture.node('provider-explanation').hidden,true);
  assert.ok(!fixture.node('provider-explanation').textContent.includes('OLD ALTERNATIVE'));
  assert.equal(fixture.node('cancel-explanation').disabled,true);
});

test('changing the selected plan resets cancelled explanation controls and status', async t=>{
  const fixture=await setup(t),alternative=planOuting(DEFAULT_INPUT).plans[1];
  const pending=fixture.beginExplanation(),request=await approveExplanation(fixture);
  await fixture.choosePlan(alternative.id);request.response.resolve(completion('LATE EXPLANATION'));await pending;
  assert.equal(request.options.signal.aborted,true);
  assert.equal(fixture.node('cancel-explanation').disabled,true);
  assert.equal(fixture.node('explain-plan').disabled,false);
  assert.equal(fixture.node('provider-explanation').hidden,true);
  assert.doesNotMatch(fixture.node('provider-status').textContent,/Preparing|returned by/i);
});

test('custom-place additions and removals persist before the user replans', async t=>{
  const fixture=await setup(t);
  for(const [id,value]of Object.entries({'place-category':'art','place-name':'A Place We Know','place-description':'Details supplied by our group','place-duration':'30','place-cost':'0','place-opens':'09:00','place-closes':'18:00','place-area':'Our neighborhood'}))fixture.node(id).value=value;
  fixture.node('place-stepfree').checked=true;fixture.node('place-indoor').checked=true;
  await fixture.trigger('place-form','submit');
  const saved=JSON.parse(fixture.storage.get(STORAGE)),added=saved.activities.find(activity=>activity.name==='A Place We Know');
  assert.ok(added);assert.match(fixture.node('place-list').innerHTML,/A Place We Know/);assert.equal(saved.selectedPlanId,null);
  await fixture.trigger('place-list','click',fixture.buttonEvent({removePlace:added.id}));
  assert.ok(!JSON.parse(fixture.storage.get(STORAGE)).activities.some(activity=>activity.id===added.id));
});

test('importing an exported alternative restores that choice through the actual UI', async t=>{
  const fixture=await setup(t),computed=planOuting(DEFAULT_INPUT),alternative=computed.plans[1];
  const imported=fixture.beginImport(exportPlanJson(computed.input,alternative,SAMPLE_ACTIVITIES));imported.release();await imported.pending;
  assert.equal(JSON.parse(fixture.storage.get(STORAGE)).selectedPlanId,alternative.id);
  assert.match(fixture.node('results').innerHTML,/YOUR CHOSEN ALTERNATIVE/);
  assert.match(fixture.node('plan-status').textContent,/chosen plan is restored/i);
});

for(const completionOrder of ['older-first','newer-first']) {
  test(`overlapping file imports keep the newer selection when reads resolve ${completionOrder}`, async t=>{
    const fixture=await setup(t);
    const older=fixture.beginImport(JSON.stringify(namedInput('Older import')));
    const newer=fixture.beginImport(JSON.stringify(namedInput('Newer import')));
    if(completionOrder==='older-first'){older.release();await older.pending;newer.release();await newer.pending;}
    else {newer.release();await newer.pending;older.release();await older.pending;}
    assert.equal(fixture.node('name-mira').value,'Newer import','The latest file selection, not whichever read finishes first, must own the UI.');
    assert.equal(JSON.parse(fixture.storage.get(STORAGE)).input.people[0].name,'Newer import');
  });
}

test('resetting the example supersedes a pending import instead of allowing a late overwrite', async t=>{
  const fixture=await setup(t),pending=fixture.beginImport(JSON.stringify(namedInput('Late import')));
  await fixture.trigger('reset-sample','click');
  await until(()=>fixture.node('plan-status').textContent.includes('Every hard limit checked'));
  pending.release();await pending.pending;
  assert.equal(fixture.node('name-mira').value,DEFAULT_INPUT.people[0].name);
  assert.equal(JSON.parse(fixture.storage.get(STORAGE)).input.people[0].name,DEFAULT_INPUT.people[0].name);
});

test('team mode presents its real tool-enabled request for consent and declining contacts nobody', async t=>{
  const fixture=await setup(t);fixture.node('provider-mode').value='team';
  const pending=fixture.beginExplanation();
  await until(()=>fixture.node('consent-dialog').open,'The team workflow must ask before provider contact.');
  const proposal=JSON.parse(fixture.node('consent-content').textContent);
  assert.equal(proposal.destination,'https://fixture.example/v1/chat/completions');
  assert.ok(proposal.data.tools.some(tool=>tool.function.name==='budget_agent'),'The request must execute the team path, not the explanation-only path.');
  assert.ok(proposal.data.tools.some(tool=>tool.function.name==='website_plan_outing'),'The registered local planner should be visible in the reviewed tool catalog.');
  assert.equal(fixture.requests.length,0);
  await fixture.trigger('deny-consent','click');await pending;
  assert.equal(fixture.requests.length,0);assert.match(fixture.node('provider-status').textContent,/declined/i);
  assert.equal(fixture.node('cancel-explanation').disabled,true);
});

test('editing and replanning cancels the team workflow and cannot display its late output', async t=>{
  const fixture=await setup(t);fixture.node('provider-mode').value='team';
  const pending=fixture.beginExplanation(),request=await approveExplanation(fixture);
  assert.ok(JSON.parse(request.options.body).tools.some(tool=>tool.function.name==='budget_agent'));
  fixture.node('name-mira').value='Mira edited';
  await fixture.trigger('planning-form','input',{target:fixture.node('name-mira')});
  assert.equal(request.options.signal.aborted,true);
  await fixture.trigger('planning-form','submit');
  await until(()=>fixture.node('plan-status').textContent.includes('Every hard limit checked'));
  request.response.resolve(completion('LATE TEAM OUTPUT FOR THE OLD GROUP'));await pending;await flush();
  assert.equal(JSON.parse(fixture.storage.get(STORAGE)).input.people[0].name,'Mira edited');
  assert.equal(fixture.node('provider-explanation').hidden,true);
  assert.ok(!fixture.node('provider-explanation').textContent.includes('LATE TEAM OUTPUT'));
  assert.equal(fixture.node('cancel-explanation').disabled,true);
  assert.equal(fixture.node('explain-plan').disabled,false);
  assert.equal(fixture.requests.length,1,'Cancellation must not cause another provider call.');
});
