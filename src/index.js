const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const enc=new TextEncoder();
const SESSION_TTL=86400;
const ALLOWED_HOST='the-website-dev.plat1num.dpdns.org';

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
async function auth(request,env){
  return validSession(cookieValue(request,'twd_session'),env.AUTH_SECRET);
}
function allowedEmails(env){
  return (env.DEVELOPER_EMAILS||'').split(/[\r\n,;]+/).map(x=>x.trim().toLowerCase()).filter(Boolean);
}
async function verifyTurnstile(token,request,env){
  if(!token||!env.TURNSTILE_SECRET)return false;
  const form=new FormData();
  form.set('secret',env.TURNSTILE_SECRET);
  form.set('response',token);
  const ip=request.headers.get('CF-Connecting-IP');
  if(ip)form.set('remoteip',ip);
  try{
    const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:form});
    if(!response.ok)return false;
    const result=await response.json();
    const hostname=new URL(request.url).hostname;
    return result.success===true &&
      (!result.hostname || result.hostname===hostname) &&
      (!result.action || result.action==='login');
  }catch{return false}
}
function sameOrigin(request){
  const origin=request.headers.get('Origin');
  return !origin || origin===new URL(request.url).origin;
}
async function githubStart(request,env){
  const u=new URL(request.url);
  if(!env.GITHUB_CLIENT_ID||!env.GITHUB_CLIENT_SECRET||!env.AUTH_SECRET)return new Response('Authentication is not configured.',{status:503});
  if(!await verifyTurnstile(u.searchParams.get('turnstile'),request,env))return new Response('Turnstile verification failed. Go back and try again.',{status:403});
  const state=b64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.AUTH_KV.put('oauth:'+state,'1',{expirationTtl:600});
  const callback=env.GITHUB_CALLBACK_URL||new URL('/auth/github/callback',u.origin).toString();
  const redirect=new URL('https://github.com/login/oauth/authorize');
  redirect.searchParams.set('client_id',env.GITHUB_CLIENT_ID);
  redirect.searchParams.set('redirect_uri',callback);
  redirect.searchParams.set('scope','read:user user:email');
  redirect.searchParams.set('state',state);
  return Response.redirect(redirect.toString(),302);
}
async function githubCallback(request,env){
  const u=new URL(request.url),code=u.searchParams.get('code'),state=u.searchParams.get('state');
  if(!code||!state||!await env.AUTH_KV.get('oauth:'+state))return new Response('Invalid or expired OAuth state.',{status:400});
  await env.AUTH_KV.delete('oauth:'+state);
  const callback=env.GITHUB_CALLBACK_URL||new URL('/auth/github/callback',u.origin).toString();
  const tokenRes=await fetch('https://github.com/login/oauth/access_token',{
    method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},
    body:JSON.stringify({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,code,redirect_uri:callback})
  });
  const tokenData=await tokenRes.json();
  if(!tokenRes.ok||!tokenData.access_token)return new Response('GitHub sign-in failed.',{status:401});
  const emailRes=await fetch('https://api.github.com/user/emails',{
    headers:{Authorization:'Bearer '+tokenData.access_token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'the-website-dev'}
  });
  if(!emailRes.ok)return new Response('Could not retrieve GitHub verified emails.',{status:502});
  const emails=await emailRes.json();
  const allowlist=allowedEmails(env);
  const matched=Array.isArray(emails)&&emails.find(x=>x.verified===true&&allowlist.includes(String(x.email).toLowerCase()));
  if(!matched)return new Response('Access denied: no verified GitHub email matches the developer allowlist.',{status:403});
  const now=Date.now();
  const session=await sign({email:String(matched.email).toLowerCase(),role:'developer',iat:now,exp:now+SESSION_TTL*1000},env.AUTH_SECRET);
  return new Response(null,{status:302,headers:{
    Location:new URL('/',u.origin).toString(),
    'Set-Cookie':'twd_session='+encodeURIComponent(session)+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age='+SESSION_TTL,
    'Cache-Control':'no-store'
  }});
}

const GITHUB_REPOSITORY='aiden12910-12910/the-website';
const CONTENT_PATH='public/content.json';
function githubHeaders(env,extra={}){
 if(!env.GITHUB_REPO_TOKEN)throw new Error('GITHUB_REPO_TOKEN is not configured on the Dev Worker.');
 return {Authorization:'Bearer '+env.GITHUB_REPO_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'the-website-dev',...extra};
}
function decodeGitHubBase64(value){
 const binary=atob(String(value||'').replace(/\s/g,''));
 return new TextDecoder().decode(Uint8Array.from(binary,c=>c.charCodeAt(0)));
}
function encodeGitHubBase64(value){
 const bytes=enc.encode(value);let binary='';
 for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
 return btoa(binary);
}
async function githubContentFile(env){
 const url='https://api.github.com/repos/'+GITHUB_REPOSITORY+'/contents/'+CONTENT_PATH+'?ref=main';
 const response=await fetch(url,{headers:githubHeaders(env)});
 if(response.status===404)throw new Error('content.json was not found on the main branch. Merge the main-site content PR first.');
 if(!response.ok)throw new Error('GitHub could not read content.json (HTTP '+response.status+').');
 const file=await response.json(),content=JSON.parse(decodeGitHubBase64(file.content));
 if(!content||!Array.isArray(content.items))throw new Error('The main-site content.json has an invalid format.');
 return {file,content};
}
async function apiSession(request,env){
 if(!await auth(request,env))return json({error:'Unauthorized or expired session'},401);
 return json({authenticated:true,githubConfigured:Boolean(env.GITHUB_REPO_TOKEN)});
}
async function apiContent(request,env){
 if(!await auth(request,env))return json({error:'Unauthorized or expired session'},401);
 if(!env.GITHUB_REPO_TOKEN)return json({error:'GITHUB_REPO_TOKEN is not configured on the Dev Worker.'},503);
 if(request.method==='GET'){
  try{const {content}=await githubContentFile(env);return json(content)}
  catch(error){return json({error:error.message},502)}
 }
 if(request.method==='PUT'){
  if(!sameOrigin(request))return json({error:'Cross-origin request rejected'},403);
  let body;try{body=await request.json()}catch{return json({error:'Invalid JSON'},400)}
  if(!body||!Array.isArray(body.items))return json({error:'Expected an items array'},400);
  if(body.items.length>300)return json({error:'Too many content items'},400);
  if(body.items.filter(x=>x&&x.lockedLast).length>1)return json({error:'Only one lockedLast item is allowed'},400);
  const allowedTypes=new Set(['box','link','promo','announcement','nav']);
  if(body.items.some(item=>!item||!allowedTypes.has(item.type)))return json({error:'An item has an unsupported content type'},400);
  try{
   const {file}=await githubContentFile(env),text=JSON.stringify(body,null,2)+'\n';
   const url='https://api.github.com/repos/'+GITHUB_REPOSITORY+'/contents/'+CONTENT_PATH;
   const response=await fetch(url,{method:'PUT',headers:githubHeaders(env,{'Content-Type':'application/json'}),body:JSON.stringify({message:'Update website content from the-website-dev',content:encodeGitHubBase64(text),sha:file.sha,branch:'main'})});
   const result=await response.json().catch(()=>({}));
   if(!response.ok){
    const conflict=response.status===409||response.status===422;
    return json({error:conflict?'content.json changed on GitHub. Reload before saving again.':'GitHub could not save content.json (HTTP '+response.status+').' },conflict?409:502);
   }
   return json({ok:true,commit:result.commit&&result.commit.sha||null,html_url:result.content&&result.content.html_url||null});
  }catch(error){return json({error:error.message},502)}
 }
 return json({error:'Method not allowed'},405);
}
export default {async fetch(request,env){
  const u=new URL(request.url);
  if(u.pathname==='/api/config'&&request.method==='GET'){
    return json({turnstileSiteKey:env.TURNSTILE_SITE_KEY||''});
  }
  if(u.pathname==='/auth/logout'&&request.method==='POST'){
    if(!sameOrigin(request))return json({error:'Cross-origin request rejected'},403);
    return new Response(null,{status:204,headers:{'Set-Cookie':'twd_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0','Cache-Control':'no-store'}});
  }
  if(u.pathname==='/auth/github'&&request.method==='GET')return githubStart(request,env);
  if(u.pathname==='/auth/github/callback'&&request.method==='GET')return githubCallback(request,env);
  if(u.pathname==='/api/session'&&request.method==='GET')return apiSession(request,env);
  if(u.pathname==='/api/content')return apiContent(request,env);
  if(u.pathname==='/health')return json({ok:true});
  return env.ASSETS.fetch(request);
}};
