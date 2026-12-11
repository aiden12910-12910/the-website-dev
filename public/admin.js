"use strict";
const $=id=>document.getElementById(id);
let turnstileToken=null,turnstileWidget=null,turnstileInitPromise=null,siteKey='',originalHtml='';
function status(message){const node=$('editorStatus')||$('status');if(node)node.textContent=message}
async function api(path,opts={}){
 const headers=Object.assign({'Content-Type':'application/json'},opts.headers||{});
 const response=await fetch(path,Object.assign({credentials:'include',cache:'no-store'},opts,{headers}));
 let body={};try{body=await response.json()}catch{}
 if(!response.ok)throw new Error(body.error||('Request failed: '+response.status));
 return body;
}
async function checkSession(){try{return (await api('/api/session')).authenticated===true}catch{return false}}
function showEditor(){$('login').hidden=true;$('editor').hidden=false;loadHtml()}
function showLogin(){$('login').hidden=false;$('editor').hidden=true;initTurnstile()}
async function initTurnstile(){
 if(turnstileWidget!==null)return;
 if(turnstileInitPromise)return turnstileInitPromise;
 turnstileInitPromise=(async()=>{
  try{
   const config=await api('/api/config');siteKey=config.turnstileSiteKey||'';
   if(!siteKey){status('Turnstile Site Key is not configured on the Worker.');return}
   if(!window.turnstile){status('Turnstile is loading. Please wait.');return}
   turnstileWidget=window.turnstile.render('#turnstile',{sitekey:siteKey,action:'login',
    callback:t=>{$('githubLogin').disabled=false;turnstileToken=t;status('Security check completed.')},
    'expired-callback':()=>{$('githubLogin').disabled=true;turnstileToken=null;status('Security check expired. Please verify again.')},
    'error-callback':()=>{$('githubLogin').disabled=true;turnstileToken=null;status('Security check failed. Please retry.')}
   });
  }catch(error){status('Could not initialize Turnstile: '+error.message)}
 })();
 try{await turnstileInitPromise}finally{turnstileInitPromise=null}
}
$('githubLogin').addEventListener('click',event=>{
 event.preventDefault();if(!turnstileToken)return;
 $('githubLogin').disabled=true;location.href='/auth/github?turnstile='+encodeURIComponent(turnstileToken);
});
async function loadHtml(){
 const button=$('reload');button.disabled=true;status('Loading public/index.html from GitHub…');
 try{
  const result=await api('/api/html');originalHtml=result.html;$('htmlSource').value=result.html;
  $('fileInfo').textContent='Editing aiden12910-12910/the-website / public/index.html';
  status('HTML loaded from GitHub. Make changes below, then click Save HTML.');
 }catch(error){status('Could not load HTML: '+error.message)}
 finally{button.disabled=false}
}
async function saveHtml(){
 const button=$('saveHtml');if(button.disabled)return;
 const html=$('htmlSource').value;
 if(!html.trim()){status('HTML cannot be empty.');return}
 if(html===originalHtml){status('No changes to save.');return}
 button.disabled=true;status('Saving public/index.html to GitHub…');
 try{
  const result=await api('/api/html',{method:'PUT',body:JSON.stringify({html})});
  originalHtml=html;status('Saved public/index.html to GitHub. Commit: '+(result.commit||'created')+'. Main-site deployment follows its repository settings.');
 }catch(error){status('Save failed: '+error.message)}
 finally{button.disabled=false}
}
$('saveHtml').addEventListener('click',event=>{event.preventDefault();saveHtml()});
$('reload').addEventListener('click',event=>{event.preventDefault();if($('htmlSource').value!==originalHtml&&!confirm('Discard your unsaved changes and reload from GitHub?'))return;loadHtml()});
$('download').addEventListener('click',()=>{
 const blob=new Blob([$('htmlSource').value],{type:'text/html;charset=utf-8'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='index.html';a.click();URL.revokeObjectURL(url);
});
$('logout').addEventListener('click',async()=>{try{await fetch('/auth/logout',{method:'POST',credentials:'same-origin'})}catch{}location.href='/'});
(async()=>{if(await checkSession())showEditor();else showLogin()})();
window.addEventListener('load',()=>{if(!$('login').hidden)initTurnstile()});
