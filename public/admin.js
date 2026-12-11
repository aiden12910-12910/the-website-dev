"use strict";
const $=id=>document.getElementById(id);
let data=null,selected=0,turnstileToken=null,turnstileWidget=null,turnstileInitPromise=null,siteKey='';
const DEFAULT_MODULE_ORDER=['announcements','instructions','promo','links','issues','moreInfo','navigation'];
const MODULE_LABELS={announcements:'Announcements',instructions:'How to use / 使用说明',promo:'Promotion box',links:'Game links',issues:'Issues / Feedback',moreInfo:'More Info / 更多信息',navigation:'Navigation'};
function ensureData(){if(!data||!Array.isArray(data.items))data={items:[],settings:{}};if(!data.settings||typeof data.settings!=='object')data.settings={};if(!Array.isArray(data.settings.layout))data.settings.layout=DEFAULT_MODULE_ORDER.slice();}
function status(s){for(const id of ['status','editorStatus']){const node=$(id);if(node)node.textContent=s}}
async function api(path,opts={}){
  const headers=Object.assign({'Content-Type':'application/json'},opts.headers||{});
  const r=await fetch(path,Object.assign({credentials:'include',cache:'no-store'},opts,{headers}));
  let body={};try{body=await r.json()}catch{}
  if(!r.ok)throw new Error(body.error||('Request failed: '+r.status));
  return body;
}
async function checkSession(){
  try{const session=await api('/api/session');return session.authenticated===true}catch{return false}
}
function showEditor(){ $('login').hidden=true;$('editor').hidden=false;loadContent() }
function showLogin(){ $('login').hidden=false;$('editor').hidden=true;initTurnstile() }
async function initTurnstile(){
  if(turnstileWidget!==null)return;
  if(turnstileInitPromise)return turnstileInitPromise;
  turnstileInitPromise=(async()=>{
  try{
    const config=await api('/api/config');
    siteKey=config.turnstileSiteKey||'';
    if(!siteKey){status('Turnstile Site Key is not configured on the Worker.');return}
    if(!window.turnstile){status('Turnstile is loading. Please wait.');return}
    turnstileWidget=window.turnstile.render('#turnstile',{
      sitekey:siteKey,action:'login',
      callback:t=>{$('githubLogin').disabled=false;turnstileToken=t;status('Security check completed.')},
      'expired-callback':()=>{$('githubLogin').disabled=true;turnstileToken=null;status('Security check expired. Please verify again.')},
      'error-callback':()=>{$('githubLogin').disabled=true;turnstileToken=null;status('Security check failed. Please retry.')}
    });
  }catch(e){status('Could not initialize Turnstile: '+e.message)}
  })();
  try{await turnstileInitPromise}finally{turnstileInitPromise=null}
}
$('githubLogin').onclick=()=>{
  if(!turnstileToken)return;
  $('githubLogin').disabled=true;
  location.href='/auth/github?turnstile='+encodeURIComponent(turnstileToken);
};
async function loadContent(){status('Loading content from GitHub…');try{data=await api('/api/content');ensureData();render();status('Content loaded from GitHub.')}catch(e){status('Could not load content: '+e.message)}}
function normalize(){
  data.items.sort((a,b)=>(a.order??a.id)-(b.order??b.id));
  const last=data.items.find(x=>x.lockedLast);
  if(last){data.items=data.items.filter(x=>x!==last);data.items.push(last)}
  data.items.forEach((x,i)=>x.order=i);
}
function render(){
  ensureData();
  $('items').innerHTML='';
  data.items.forEach((x,i)=>{
    const b=document.createElement('button');b.textContent=x.id+' · '+(x.name||x.type);
    b.onclick=()=>{selected=i;fill()};$('items').append(b);
  });
  $('json').value=JSON.stringify(data,null,2);
  renderModuleOrder();
  if(data.items.length){selected=Math.min(selected,data.items.length-1);fill()}
}
function renderModuleOrder(){
  const host=$('moduleOrder');if(!host)return;host.innerHTML='';
  data.settings.layout.forEach((key,index)=>{
    const row=document.createElement('div');row.className='module-order-row';
    const label=document.createElement('span');label.textContent=(index+1)+'. '+(MODULE_LABELS[key]||key);row.append(label);
    const up=document.createElement('button');up.type='button';up.textContent='↑';up.disabled=index===0;up.title='Move up';up.onclick=()=>moveModule(index,-1);
    const down=document.createElement('button');down.type='button';down.textContent='↓';down.disabled=index===data.settings.layout.length-1;down.title='Move down';down.onclick=()=>moveModule(index,1);
    row.append(up,down);host.append(row);
  });
}
function moveModule(index,delta){const next=index+delta;if(next<0||next>=data.settings.layout.length)return;[data.settings.layout[index],data.settings.layout[next]]=[data.settings.layout[next],data.settings.layout[index]];render();status('Module order changed locally. Click Save to GitHub to persist it.');}
function fill(){
  const x=data.items[selected];if(!x)return;
  [['id','id'],['type','type'],['name','name'],['content','content'],['url','url'],['open','open']].forEach(([a,b])=>$(a).value=x[b]??'');
  $('enabled').checked=x.enabled!==false;
  $('bg').value=x.colors?.background||'#ffffff';$('fg').value=x.colors?.text||'#222222';$('border').value=x.colors?.border||'#dddddd';
}
function add(type){
  const id=Math.max(-1,...data.items.map(x=>Number(x.id)||0))+1;
  data.items.push({id,order:data.items.length,type,name:'New '+type,content:'',url:'',open:'href',enabled:true,colors:{background:'#ffffff',text:'#222222',border:'#dddddd'}});
  normalize();selected=data.items.length-1;render();
}
$('addBox').onclick=()=>add('box');$('addLink').onclick=()=>add('link');$('addPromo').onclick=()=>add('promo');
$('addAnnouncement').onclick=()=>add('announcement');$('addNav').onclick=()=>add('nav');
$('importLegacy').onclick=async()=>{
  if(!confirm('Import the original website content into this editor? Existing items with matching IDs will be kept. Click Save to GitHub after reviewing.'))return;
  try{
    const response=await fetch('/migration/legacy-content.json',{cache:'no-store'});if(!response.ok)throw new Error('Migration data could not be loaded: '+response.status);
    const legacy=await response.json();if(!Array.isArray(legacy.items))throw new Error('Migration data format is invalid.');
    ensureData();const ids=new Set(data.items.map(x=>String(x.id)));let added=0;
    legacy.items.forEach(item=>{if(!ids.has(String(item.id))){data.items.push(item);ids.add(String(item.id));added++}});
    if((!data.settings.layout||data.settings.layout.length===0)&&Array.isArray(legacy.settings?.layout))data.settings.layout=legacy.settings.layout.slice();
    normalize();selected=Math.max(0,data.items.length-1);render();status('Imported '+added+' original items. Review the list, then click Save to GitHub.');
  }catch(e){status('Import failed: '+e.message)}
};
$('applyItem').onclick=()=>{
  const x=data.items[selected];
  if(!x)return;
  const rawId=$('id').value.trim();
  const nextId=Number(rawId);
  if(rawId===''||!Number.isSafeInteger(nextId)){
    status('ID must be a whole number.');
    $('id').focus();
    return;
  }
  if(data.items.some((item,i)=>i!==selected&&String(item.id)===String(nextId))){
    status('That ID is already in use. Choose a unique ID.');
    $('id').focus();
    return;
  }
  Object.assign(x,{id:nextId,type:$('type').value,name:$('name').value,content:$('content').value,url:$('url').value,open:$('open').value,enabled:$('enabled').checked,colors:{background:$('bg').value,text:$('fg').value,border:$('border').value}});
  normalize();selected=data.items.indexOf(x);render();status('Item updated locally. Click Save to GitHub to persist it.');
};
function move(d){
  const j=selected+d;
  if(j<0||j>=data.items.length||data.items[j].lockedLast)return;
  [data.items[selected],data.items[j]]=[data.items[j],data.items[selected]];
  data.items.forEach((item,index)=>{item.order=index});
  selected=j;normalize();render();
}
$('up').onclick=()=>move(-1);$('down').onclick=()=>move(1);
$('remove').onclick=()=>{
  if(data.items[selected]?.lockedLast)return;
  data.items.splice(selected,1);selected=Math.max(0,selected-1);normalize();render();
};
$('applyJson').onclick=()=>{
  try{const v=JSON.parse($('json').value);if(!Array.isArray(v.items))throw new Error('items must be an array');data=v;ensureData();normalize();render()}
  catch(e){alert('Invalid JSON: '+e.message)}
};
async function saveContent(){
  const button=$('save');
  if(button.disabled)return;
  if(!data||!Array.isArray(data.items)){status('Content is not ready yet. Reload from GitHub and try again.');return}
  button.disabled=true;
  status('Saving to GitHub…');
  try{
    normalize();
    const result=await api('/api/content',{method:'PUT',body:JSON.stringify(data)});
    render();
    status('Saved to GitHub. Commit: '+(result.commit||'created')+'. Main-site deployment follows its repository settings.');
  }catch(e){status('Save failed: '+e.message)}
  finally{button.disabled=false}
}
$('save').addEventListener('click',event=>{event.preventDefault();saveContent()});
$('refresh').onclick=loadContent;
$('export').onclick=()=>{
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='content.json';a.click();URL.revokeObjectURL(a.href);
};
async function logout(){
  try{await fetch('/auth/logout',{method:'POST',credentials:'same-origin'})}catch{}
  location.href='/';
}
$('logout').onclick=logout;
(async()=>{
  if(await checkSession())showEditor();else showLogin();
})();
window.addEventListener('load',()=>{if(!$('login').hidden)initTurnstile()});
