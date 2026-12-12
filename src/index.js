const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const enc=new TextEncoder();
const SESSION_TTL=86400;
const REPO='aiden12910-12910/the-website';
const CF_SCRIPT='the-website';

function b64url(bytes){let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')}
function decode64(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return atob(s)}
async function sign(payload,secret){
 const body=b64url(enc.encode(JSON.stringify(payload)));
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(body)));
 return body+'.'+b64url(sig);
}
async function validSession(token,secret){
 try{
  if(!token||!secret)return false;
  const parts=token.split('.');
  if(parts.length!==2)return false;
  const [body,sig]=parts;
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const bytes=Uint8Array.from(decode64(sig),c=>c.charCodeAt(0));
  if(!await crypto.subtle.verify('HMAC',key,bytes,enc.encode(body)))return false;
  const p=JSON.parse(decode64(body));
  return p.exp>Date.now()&&p.iat<=Date.now()&&p.exp-p.iat<=SESSION_TTL*1000&&p.role==='developer'&&typeof p.email==='string';
 }catch{return false}
}
function cookieValue(request,name){
 const header=request.headers.get('Cookie')||'';
 for(const part of header.split(';')){
  const i=part.indexOf('=');
  if(i<0)continue;
  if(part.slice(0,i).trim()===name)return decodeURIComponent(part.slice(i+1).trim());
 }
 return '';
}
async function auth(request,env){return validSession(cookieValue(request,'twd_session'),env.AUTH_SECRET)}
function allowedEmails(env){return (env.DEVELOPER_EMAILS||'').split(/[\r\n,;]+/).map(x=>x.trim().toLowerCase()).filter(Boolean)}
function sameOrigin(request){return request.headers.get('Origin')===new URL(request.url).origin}
async function verifyTurnstile(token,request,env){
 const allowedHosts=new Set(['the-website-dev.plat1num.dpdns.org','localhost','127.0.0.1']);
 const hostname=new URL(request.url).hostname.toLowerCase();
 if(!token||!env.TURNSTILE_SECRET||!allowedHosts.has(hostname))return false;
 const form=new FormData();form.set('secret',env.TURNSTILE_SECRET);form.set('response',token);
 const ip=request.headers.get('CF-Connecting-IP');if(ip)form.set('remoteip',ip);
 try{
  const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:form});
  if(!response.ok)return false;
  const result=await response.json();
  return result.success===true&&result.hostname===hostname&&result.action==='login';
 }catch{return false}
}
function githubHeaders(env,extra={}){
 if(!env.GITHUB_REPO_TOKEN)throw new Error('GITHUB_REPO_TOKEN is not configured.');
 return {Authorization:'Bearer '+env.GITHUB_REPO_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'the-website-dev',...extra};
}
async function github(requestPath,env,options={}){
 const response=await fetch('https://api.github.com/repos/'+REPO+requestPath,{...options,headers:githubHeaders(env,options.headers||{})});
 const raw=await response.text();
 let data=null;try{data=raw?JSON.parse(raw):null}catch{}
 if(!response.ok){
  const message=data&&data.message?data.message:'GitHub API request failed (HTTP '+response.status+').';
  return {ok:false,status:response.status,data:{error:message,details:data&&data.errors||undefined}};
 }
 return {ok:true,status:response.status,data,raw};
}
async function cfRequest(path,env,method='GET',body){
 if(!env.CLOUDFLARE_API_TOKEN||!env.CLOUDFLARE_ACCOUNT_ID)throw new Error('Cloudflare deployment access is not configured. Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID as Worker secrets.');
 const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+path,{
  method,headers:{Authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN,'Content-Type':'application/json'},
  body:body?JSON.stringify(body):undefined
 });
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.success===false)throw new Error((data.errors||[]).map(x=>x.message).join('; ')||('Cloudflare API failed (HTTP '+response.status+').'));
 return data.result;
}
async function githubStart(request,env){
 const u=new URL(request.url);
 if(!sameOrigin(request))return json({error:'Cross-origin request rejected.'},403);
 if(!env.GITHUB_CLIENT_ID||!env.GITHUB_CLIENT_SECRET||!env.AUTH_SECRET||!env.AUTH_KV)return json({error:'Authentication is not configured.'},503);
 let body;try{body=await request.json()}catch{return json({error:'Invalid request body.'},400)}
 if(typeof body.turnstile!=='string'||!await verifyTurnstile(body.turnstile,request,env))return json({error:'Turnstile verification failed. Please complete the security check again.'},403);
 const state=b64url(crypto.getRandomValues(new Uint8Array(32)));
 await env.AUTH_KV.put('oauth:'+state,'1',{expirationTtl:600});
 const callback=env.GITHUB_CALLBACK_URL||new URL('/auth/github/callback',u.origin).toString();
 const redirect=new URL('https://github.com/login/oauth/authorize');
 redirect.searchParams.set('client_id',env.GITHUB_CLIENT_ID);redirect.searchParams.set('redirect_uri',callback);
 redirect.searchParams.set('scope','read:user user:email');redirect.searchParams.set('state',state);
 return json({redirect:redirect.toString()});
}
async function githubCallback(request,env){
 const u=new URL(request.url),code=u.searchParams.get('code'),state=u.searchParams.get('state');
 if(!code||!state||!await env.AUTH_KV.get('oauth:'+state))return new Response('Invalid or expired OAuth state.',{status:400});
 await env.AUTH_KV.delete('oauth:'+state);
 const callback=env.GITHUB_CALLBACK_URL||new URL('/auth/github/callback',u.origin).toString();
 const tokenRes=await fetch('https://github.com/login/oauth/access_token',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,code,redirect_uri:callback})});
 const tokenData=await tokenRes.json();
 if(!tokenRes.ok||!tokenData.access_token)return new Response('GitHub sign-in failed.',{status:401});
 const emailRes=await fetch('https://api.github.com/user/emails',{headers:{Authorization:'Bearer '+tokenData.access_token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'the-website-dev'}});
 if(!emailRes.ok)return new Response('Could not retrieve GitHub verified emails.',{status:502});
 const emails=await emailRes.json(),allowlist=allowedEmails(env);
 const matched=Array.isArray(emails)&&emails.find(x=>x.verified===true&&allowlist.includes(String(x.email).toLowerCase()));
 if(!matched)return new Response('Access denied: no verified GitHub email matches the developer allowlist.',{status:403});
 const now=Date.now(),session=await sign({email:String(matched.email).toLowerCase(),role:'developer',iat:now,exp:now+SESSION_TTL*1000},env.AUTH_SECRET);
 return new Response(null,{status:302,headers:{Location:new URL('/',u.origin).toString(),'Set-Cookie':'twd_session='+encodeURIComponent(session)+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age='+SESSION_TTL,'Cache-Control':'no-store'}});
}
async function apiSession(request,env){
 if(!await auth(request,env))return json({error:'Unauthorized or expired session'},401);
 const payload=JSON.parse(decode64(cookieValue(request,'twd_session').split('.')[0]));
 return json({authenticated:true,email:payload.email,githubConfigured:Boolean(env.GITHUB_REPO_TOKEN),cloudflareConfigured:Boolean(env.CLOUDFLARE_API_TOKEN&&env.CLOUDFLARE_ACCOUNT_ID)});
}
async function protectedApi(request,env){
 if(!await auth(request,env))return json({error:'Unauthorized or expired session'},401);
 const url=new URL(request.url),path=url.pathname,method=request.method;
 if(method!=='GET'&&!sameOrigin(request))return json({error:'Cross-origin request rejected'},403);
 const proxy=async(githubPath,opts={})=>{
  try{const result=await github(githubPath,env,opts);return json(result.data||{},result.status===204?200:result.status)}
  catch(error){return json({error:error.message},503)}
 };
 if(path==='/api/workflows'&&method==='GET')return proxy('/actions/workflows?per_page=100');
 if(path==='/api/runs'&&method==='GET')return proxy('/actions/runs?per_page=30');
 if(path==='/api/branches'&&method==='GET')return proxy('/branches?per_page=100');
 if(path==='/api/commits'&&method==='GET')return proxy('/commits?per_page=25');
 if(path==='/api/issues'&&method==='GET')return proxy('/issues?state=all&per_page=50');
 if(path==='/api/pulls'&&method==='GET')return proxy('/pulls?state=all&per_page=50');
 if(path==='/api/repository'&&method==='GET')return proxy('');
 if(path==='/api/deployments'&&method==='GET'){
  try{const result=await cfRequest('/workers/scripts/'+CF_SCRIPT+'/deployments?per_page=20',env);return json({configured:true,deployments:result.deployments||[]})}
  catch(error){return json({configured:false,error:error.message,deployments:[]},503)}
 }
 if(path==='/api/deployments/reapply'&&method==='POST'){
  let body={};try{body=await request.json()}catch{}
  if(body.confirm!=='REAPPLY ACTIVE VERSION')return json({error:'Type REAPPLY ACTIVE VERSION to confirm.'},400);
  try{
   const result=await cfRequest('/workers/scripts/'+CF_SCRIPT+'/deployments?per_page=10',env);
   const latest=(result.deployments||[])[0];
   if(!latest||!Array.isArray(latest.versions)||!latest.versions.length)return json({error:'No active Worker deployment version was found.'},404);
   const deployment=await cfRequest('/workers/scripts/'+CF_SCRIPT+'/deployments',env,'POST',{
    strategy:'percentage',versions:latest.versions,
    annotations:{'workers/message':'Reapply active version from the-website-dev console'}
   });
   return json({ok:true,deployment});
  }catch(error){return json({error:error.message},503)}
 }
 if(path==='/api/system'&&method==='GET'){
  const [repo,wfs,branches]=await Promise.all([
   github('',env),github('/actions/workflows?per_page=100',env),github('/branches?per_page=100',env)
  ]);
  let cf={configured:Boolean(env.CLOUDFLARE_API_TOKEN&&env.CLOUDFLARE_ACCOUNT_ID)};
  if(cf.configured){try{const d=await cfRequest('/workers/scripts/'+CF_SCRIPT+'/deployments?per_page=1',env);cf.latestDeployment=(d.deployments||[])[0]||null;cf.ok=true}catch(e){cf.ok=false;cf.error=e.message}}
  return json({github:{ok:repo.ok,repository:repo.ok?repo.data.full_name:REPO,error:repo.ok?null:repo.data.error,workflowCount:wfs.ok?(wfs.data.total_count||0):null,branchCount:branches.ok?branches.data.length:null,actionsAccess:wfs.ok,branchesAccess:branches.ok},cloudflare:cf,contentEditor:false});
 }
 let m;
 if((m=path.match(/^\/api\/workflows\/(\d+)\/(dispatch|enable|disable)$/))&&method==='POST'){
  const id=m[1],action=m[2];let body={};try{body=await request.json()}catch{}
  if(action==='dispatch'){
   const ref=String(body.ref||'main');
   if(!/^[A-Za-z0-9._/-]{1,100}$/.test(ref)||ref.includes('..'))return json({error:'Invalid branch or tag ref.'},400);
   const result=await github('/actions/workflows/'+id+'/dispatches',env,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ref,inputs:body.inputs||{}})});
   return json(result.data||{ok:result.ok},result.status===204?200:result.status);
  }
  const result=await github('/actions/workflows/'+id+'/'+(action==='enable'?'enable':'disable'),env,{method:'PUT'});
  return json(result.data||{ok:result.ok},result.status===204?200:result.status);
 }
 if((m=path.match(/^\/api\/runs\/(\d+)\/(cancel|rerun|rerun-failed)$/))&&method==='POST'){
  const id=m[1],action=m[2],suffix=action==='cancel'?'cancel':action==='rerun'?'rerun':'rerun-failed-jobs';
  const result=await github('/actions/runs/'+id+'/'+suffix,env,{method:'POST'});
  return json(result.data||{ok:result.ok},result.status===204?200:result.status);
 }
 if((m=path.match(/^\/api\/runs\/(\d+)\/jobs$/))&&method==='GET')return proxy('/actions/runs/'+m[1]+'/jobs?per_page=100');
 if((m=path.match(/^\/api\/jobs\/(\d+)\/logs$/))&&method==='GET'){
  const response=await fetch('https://api.github.com/repos/'+REPO+'/actions/jobs/'+m[1]+'/logs',{headers:githubHeaders(env)});
  const logs=await response.text();return new Response(logs,{status:response.ok?200:response.status,headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'}});
 }
 if(path==='/api/issues'&&method==='POST'){
  let body;try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  if(typeof body.title!=='string'||!body.title.trim()||typeof body.body!=='string'||!body.body.trim())return json({error:'Issue title and description are required.'},400);
  return proxy('/issues',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:body.title.trim().slice(0,250),body:body.body.slice(0,60000),labels:Array.isArray(body.labels)?body.labels.slice(0,10):[]})});
 }
 if((m=path.match(/^\/api\/issues\/(\d+)$/))&&method==='PATCH'){
  let body;try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  const payload={};if(['open','closed'].includes(body.state))payload.state=body.state;if(typeof body.title==='string')payload.title=body.title.slice(0,250);if(typeof body.body==='string')payload.body=body.body.slice(0,60000);
  return proxy('/issues/'+m[1],{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 }
 if(path==='/api/pulls'&&method==='POST'){
  let body;try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  if(!body.title||!body.head||!body.base)return json({error:'PR title, head and base are required.'},400);
  return proxy('/pulls',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:String(body.title).slice(0,250),body:String(body.body||'').slice(0,60000),head:String(body.head).slice(0,120),base:String(body.base).slice(0,120),draft:Boolean(body.draft)})});
 }
 if((m=path.match(/^\/api\/pulls\/(\d+)$/))&&method==='PATCH'){
  let body;try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  const payload={};if(['open','closed'].includes(body.state))payload.state=body.state;if(typeof body.title==='string')payload.title=body.title.slice(0,250);if(typeof body.body==='string')payload.body=body.body.slice(0,60000);
  return proxy('/pulls/'+m[1],{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 }
 if((m=path.match(/^\/api\/pulls\/(\d+)\/merge$/))&&method==='POST'){
  let body;try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  if(body.confirm!=='MERGE #'+m[1])return json({error:'Type MERGE #'+m[1]+' to confirm this merge.'},400);
  const mergeMethod=['merge','squash','rebase'].includes(body.merge_method)?body.merge_method:'squash';
  return proxy('/pulls/'+m[1]+'/merge',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({merge_method:mergeMethod})});
 }
 return json({error:'Not found'},404);
}
export default {async fetch(request,env){
 const u=new URL(request.url);
 if(u.pathname==='/api/config'&&request.method==='GET')return json({turnstileSiteKey:env.TURNSTILE_SITE_KEY||''});
 if(u.pathname==='/auth/logout'&&request.method==='POST'){
  if(!sameOrigin(request))return json({error:'Cross-origin request rejected'},403);
  return new Response(null,{status:204,headers:{'Set-Cookie':'twd_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0','Cache-Control':'no-store'}});
 }
 if(u.pathname==='/auth/github'&&request.method==='POST')return githubStart(request,env);
 if(u.pathname==='/auth/github/callback'&&request.method==='GET')return githubCallback(request,env);
 if(u.pathname==='/api/session'&&request.method==='GET'){
  if(!await auth(request,env))return json({error:'Unauthorized or expired session'},401);
  const token=cookieValue(request,'twd_session').split('.')[0];let payload={};try{payload=JSON.parse(decode64(token))}catch{}
  return json({authenticated:true,email:payload.email,githubConfigured:Boolean(env.GITHUB_REPO_TOKEN),cloudflareConfigured:Boolean(env.CLOUDFLARE_API_TOKEN&&env.CLOUDFLARE_ACCOUNT_ID)});
 }
 if(u.pathname.startsWith('/api/'))return protectedApi(request,env);
 if(u.pathname==='/health')return json({ok:true});
 return env.ASSETS.fetch(request);
}};