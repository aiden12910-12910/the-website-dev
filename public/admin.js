"use strict";
const $=id=>document.getElementById(id);
let data=null,selected=0,turnstileToken=null,turnstileWidget=null,siteKey='';
function status(s){$('status').textContent=s}
async function api(path,opts={}){
  const headers=Object.assign({'Content-Type':'application/json'},opts.headers||{});
  const r=await fetch(path,Object.assign({credentials:'same-origin',cache:'no-store'},opts,{headers}));
  let body={};try{body=await r.json()}catch{}
  if(!r.ok)throw new Error(body.error||('Request failed: '+r.status));
  return body;
}
async function checkSession(){
  try{await api('/api/content');return true}catch{return false}
}
function showEditor(){ $('login').hidden=true;$('editor').hidden=false;loadContent() }
function showLogin(){ $('login').hidden=false;$('editor').hidden=true;initTurnstile() }
async function initTurnstile(){
  if(turnstileWidget!==null)return;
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
}
$('githubLogin').onclick=()=>{
  if(!turnstileToken)return;
  $('githubLogin').disabled=true;
  location.href='/auth/github?turnstile='+encodeURIComponent(turnstileToken);
};
async function loadContent(){try{data=await api('/api/content');render()}catch(e){status(e.message);showLogin()}}
function normalize(){
  data.items.sort((a,b)=>(a.order??a.id)-(b.order??b.id));
  const last=data.items.find(x=>x.lockedLast);
  if(last){data.items=data.items.filter(x=>x!==last);data.items.push(last)}
  data.items.forEach((x,i)=>x.order=i);
}
function render(){
  $('items').innerHTML='';
  data.items.forEach((x,i)=>{
    const b=document.createElement('button');b.textContent=x.id+' · '+(x.name||x.type);
    b.onclick=()=>{selected=i;fill()};$('items').append(b);
  });
  $('json').value=JSON.stringify(data,null,2);
  if(data.items.length){selected=Math.min(selected,data.items.length-1);fill()}
}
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
  normalize();render();status('Item updated locally. Click Save to Worker to persist it.');
};
function move(d){
  const j=selected+d;
  if(j<0||j>=data.items.length||data.items[j].lockedLast)return;
  [data.items[selected],data.items[j]]=[data.items[j],data.items[selected]];
  selected=j;normalize();render();
}
$('up').onclick=()=>move(-1);$('down').onclick=()=>move(1);
$('remove').onclick=()=>{
  if(data.items[selected]?.lockedLast)return;
  data.items.splice(selected,1);selected=Math.max(0,selected-1);normalize();render();
};
$('applyJson').onclick=()=>{
  try{const v=JSON.parse($('json').value);if(!Array.isArray(v.items))throw new Error('items must be an array');data=v;normalize();render()}
  catch(e){alert('Invalid JSON: '+e.message)}
};
$('save').onclick=async()=>{
  try{$('save').disabled=true;normalize();await api('/api/content',{method:'PUT',body:JSON.stringify(data)});status('Saved successfully.');render()}
  catch(e){status(e.message)}finally{$('save').disabled=false}
};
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
