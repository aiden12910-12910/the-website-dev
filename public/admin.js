"use strict";
const $=id=>document.getElementById(id);
const REPO_URL='https://github.com/aiden12910-12910/the-website';
let turnstileToken=null,turnstileWidget=null,turnstileInitPromise=null,loginInProgress=false,activeView='actions',toastTimer=null;
const viewMeta={
 actions:['WORKSPACE / AUTOMATION','Actions','Discover workflows, trigger runs and inspect execution results.'],
 deployments:['WORKSPACE / DELIVERY','Deployments','Inspect Cloudflare Worker deployments and reapply the active version.'],
 repository:['REPOSITORY / SOURCE','Repository','Explore branches and recent commits.'],
 pulls:['REPOSITORY / REVIEW','Pull Requests','Create, review and manage pull requests.'],
 issues:['REPOSITORY / TRACKING','Issues','Track bugs, requests and repository tasks.'],
 system:['SYSTEM / DIAGNOSTICS','System Status','Check connected services, permissions and configuration.']
};
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined&&text!==null)node.textContent=String(text);return node}
function button(text,cls,handler){const b=el('button','button '+(cls||''),text);b.type='button';b.addEventListener('click',handler);return b}
function notify(message,error=false){
 const node=$('toast');node.textContent=message;node.className='toast visible'+(error?' toast-error':'');
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.className='toast',4200);
}
async function api(path,options={}){
 const headers=Object.assign({},options.headers||{});
 if(options.body&&!headers['Content-Type'])headers['Content-Type']='application/json';
 const response=await fetch(path,Object.assign({credentials:'same-origin',cache:'no-store'},options,{headers}));
 const contentType=response.headers.get('content-type')||'';
 let data=null;
 if(contentType.includes('application/json'))data=await response.json().catch(()=>({}));
 else data=await response.text().catch(()=> '');
 if(!response.ok)throw new Error(data&&data.error?data.error:(typeof data==='string'?data:'Request failed: '+response.status));
 return data;
}
const post=(path,body)=>api(path,{method:'POST',body:JSON.stringify(body||{})});
const patch=(path,body)=>api(path,{method:'PATCH',body:JSON.stringify(body||{})});
function date(value){if(!value)return '—';const d=new Date(value);return Number.isNaN(d.getTime())?'—':d.toLocaleString()}
function shortSha(value){return value?String(value).slice(0,7):'—'}
function statusClass(value){
 const s=String(value||'unknown').toLowerCase().replace(/[^a-z0-9_-]/g,'-');
 if(['success','completed','active','open'].includes(s))return 'good';
 if(['failure','failed','error','closed','cancelled','timed_out'].includes(s))return 'bad';
 if(['in_progress','queued','waiting','pending'].includes(s))return 'working';
 return 'neutral';
}
function pill(value){return el('span','status-pill '+statusClass(value),String(value||'unknown').replace(/_/g,' '))}
function setStatus(node,message,error=false){node.textContent=message;node.className='inline-status'+(error?' error':'')}
async function checkSession(){
 try{const s=await api('/api/session');if(s.authenticated){$('userEmail').textContent=s.email||'Developer';$('logout').hidden=false;$('login').hidden=true;$('app').hidden=false;await loadView('actions');return true}}
 catch{}
 $('login').hidden=false;$('app').hidden=true;initTurnstile();return false;
}
function waitForTurnstile(timeout=15000){
 return new Promise((resolve,reject)=>{
  const started=Date.now();
  const check=()=>{
   if(window.turnstile&&typeof window.turnstile.render==='function'){resolve(window.turnstile);return}
   if(Date.now()-started>=timeout){reject(new Error('Cloudflare Turnstile did not load. Check network or content blockers, then retry.'));return}
   setTimeout(check,100);
  };
  check();
 });
}
async function initTurnstile(){
 if(turnstileWidget!==null)return;
 if(turnstileInitPromise)return turnstileInitPromise;
 turnstileInitPromise=(async()=>{
  $('githubLogin').disabled=true;
  $('retryTurnstile').hidden=true;
  $('loginStatus').textContent='Loading security check…';
  const [config,turnstile]=await Promise.all([api('/api/config'),waitForTurnstile()]);
  if(!config.turnstileSiteKey)throw new Error('Turnstile Site Key is not configured on the Worker.');
  turnstileWidget=turnstile.render('#turnstile',{
   sitekey:config.turnstileSiteKey,
   action:'login',
   callback:token=>{
    turnstileToken=token;
    $('githubLogin').disabled=false;
    $('retryTurnstile').hidden=true;
    $('loginStatus').textContent='Security check completed.';
   },
   'expired-callback':()=>{
    turnstileToken=null;
    $('githubLogin').disabled=true;
    $('loginStatus').textContent='Security check expired. Please verify again.';
    if(turnstileWidget!==null)window.turnstile.reset(turnstileWidget);
   },
   'error-callback':()=>{
    turnstileToken=null;
    $('githubLogin').disabled=true;
    $('retryTurnstile').hidden=false;
    $('loginStatus').textContent='Security check failed. Select retry to try again.';
   }
  });
 })().catch(error=>{
  turnstileToken=null;
  $('githubLogin').disabled=true;
  $('retryTurnstile').hidden=false;
  $('loginStatus').textContent=error.message;
 }).finally(()=>{turnstileInitPromise=null});
 return turnstileInitPromise;
}
$('retryTurnstile').addEventListener('click',()=>{
 turnstileToken=null;
 $('githubLogin').disabled=true;
 $('retryTurnstile').hidden=true;
 if(turnstileWidget!==null&&window.turnstile){
  try{window.turnstile.reset(turnstileWidget);$('loginStatus').textContent='Retrying security check…'}
  catch{turnstileWidget=null;initTurnstile()}
 }else initTurnstile();
});
$('githubLogin').addEventListener('click',async()=>{
 if(!turnstileToken||loginInProgress)return;
 const token=turnstileToken;
 turnstileToken=null;
 loginInProgress=true;
 $('githubLogin').disabled=true;
 $('loginStatus').textContent='Verifying security check…';
 try{
  const response=await fetch('/auth/github',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({turnstile:token})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'GitHub sign-in could not be started.');
  if(typeof data.redirect!=='string'||!data.redirect.startsWith('https://github.com/login/oauth/authorize'))throw new Error('The sign-in redirect was invalid.');
  $('loginStatus').textContent='Redirecting to GitHub…';
  location.assign(data.redirect);
 }catch(error){
  $('loginStatus').textContent=error.message+' Complete the security check again.';
  if(turnstileWidget!==null&&window.turnstile){try{window.turnstile.reset(turnstileWidget)}catch{$('retryTurnstile').hidden=false}}
  else $('retryTurnstile').hidden=false;
 }finally{loginInProgress=false}
});
$('logout').addEventListener('click',async()=>{try{await api('/auth/logout',{method:'POST'})}catch{}location.href='/'});
$('closeModal').addEventListener('click',()=>{$('detailModal').hidden=true});
$('detailModal').addEventListener('click',e=>{if(e.target===$('detailModal'))$('detailModal').hidden=true});
function showModal(title,content){$('modalTitle').textContent=title;$('modalContent').textContent=content;$('detailModal').hidden=false}
function switchView(name){
 if(!viewMeta[name])return;activeView=name;
 document.querySelectorAll('.nav-item[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===name));
 document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+name));
 $('viewEyebrow').textContent=viewMeta[name][0];$('viewTitle').textContent=viewMeta[name][1];$('viewDescription').textContent=viewMeta[name][2];
 loadView(name);
}
document.querySelectorAll('.nav-item[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
$('refreshView').addEventListener('click',()=>loadView(activeView));
async function loadView(name){
 $('refreshView').disabled=true;
 try{
  if(name==='actions')await loadActions();
  if(name==='deployments')await loadDeployments();
  if(name==='repository')await loadRepository();
  if(name==='pulls')await loadPulls();
  if(name==='issues')await loadIssues();
  if(name==='system')await loadSystem();
 }catch(error){notify(error.message,true)}
 finally{$('refreshView').disabled=false}
}
async function loadActions(){
 const [wf,runs]=await Promise.all([api('/api/workflows'),api('/api/runs')]);
 const workflows=wf.workflows||[],items=runs.workflow_runs||[];
 $('statWorkflows').textContent=wf.total_count??workflows.length;$('statRuns').textContent=items.length;
 $('statRunning').textContent=items.filter(x=>['queued','in_progress','waiting','requested'].includes(x.status)).length;
 $('navRunCount').textContent=String(items.filter(x=>['queued','in_progress'].includes(x.status)).length);
 renderWorkflows(workflows);renderRuns(items);
}
function renderWorkflows(items){
 const root=$('workflowList');root.replaceChildren();
 if(!items.length){root.append(el('div','empty-card','No GitHub Actions workflows were found.'));return}
 items.forEach(w=>{
  const card=el('article','workflow-card'),top=el('div','workflow-card-top'),icon=el('div','workflow-icon','⌘');
  const info=el('div','workflow-info');info.append(el('h3','',w.name||w.path),el('p','',w.path||''));
  top.append(icon,info,pill(w.state));card.append(top);
  const foot=el('div','workflow-card-foot');foot.append(el('span','muted','Workflow ID '+w.id));
  const run=button('Run workflow','button-primary',async()=>{
   const ref=prompt('Branch or tag to run this workflow on:','main');if(ref===null)return;
   const rawInputs=prompt('Optional workflow inputs as a JSON object:','{}');if(rawInputs===null)return;
   let inputs={};try{inputs=JSON.parse(rawInputs);if(!inputs||Array.isArray(inputs)||typeof inputs!=='object')throw new Error('Inputs must be a JSON object.')}catch(e){notify('Invalid workflow inputs: '+e.message,true);return}
   try{await post('/api/workflows/'+w.id+'/dispatch',{ref,inputs});notify('Workflow dispatch request sent.');await loadActions()}catch(e){notify(e.message,true)}
  });foot.append(run);
  if(w.state==='active')foot.append(button('Disable','button-quiet',async()=>{if(!confirm('Disable '+w.name+'?'))return;try{await post('/api/workflows/'+w.id+'/disable');notify('Workflow disabled.');await loadActions()}catch(e){notify(e.message,true)}}));
  else foot.append(button('Enable','button-quiet',async()=>{try{await post('/api/workflows/'+w.id+'/enable');notify('Workflow enabled.');await loadActions()}catch(e){notify(e.message,true)}}));
  card.append(foot);root.append(card);
 });
}
function renderRuns(items){
 const body=$('runsBody');body.replaceChildren();
 if(!items.length){const tr=el('tr');const td=el('td','empty-cell','No workflow runs found.');td.colSpan=5;tr.append(td);body.append(tr);return}
 items.forEach(run=>{
  const tr=el('tr'),name=el('td'),status=el('td'),branch=el('td'),started=el('td'),actions=el('td');
  name.append(el('strong','table-title',run.name||run.display_title||'Workflow'),el('small','table-subtitle','#'+run.id+' · '+(run.event||'event')));
  status.append(pill(run.conclusion||run.status));branch.textContent=run.head_branch||'—';started.textContent=date(run.run_started_at||run.created_at);
  actions.className='table-actions';
  actions.append(button('Details','button-small',()=>showRunDetails(run)));
  if(['queued','in_progress'].includes(run.status))actions.append(button('Cancel','button-small button-danger',async()=>{if(!confirm('Cancel workflow run #'+run.id+'?'))return;try{await post('/api/runs/'+run.id+'/cancel');notify('Cancellation requested.');await loadActions()}catch(e){notify(e.message,true)}}));
  if(run.status==='completed'&&run.conclusion!=='success'){
   actions.append(button('Re-run all','button-small',async()=>{if(!confirm('Re-run workflow #'+run.id+'?'))return;try{await post('/api/runs/'+run.id+'/rerun');notify('Re-run requested.');await loadActions()}catch(e){notify(e.message,true)}}));
   actions.append(button('Retry failed jobs','button-small',async()=>{if(!confirm('Retry failed jobs for workflow #'+run.id+'?'))return;try{await post('/api/runs/'+run.id+'/rerun-failed');notify('Failed-job retry requested.');await loadActions()}catch(e){notify(e.message,true)}}));
  }
  tr.append(name,status,branch,started,actions);body.append(tr);
 });
}
async function showRunDetails(run){
 try{
  const result=await api('/api/runs/'+run.id+'/jobs'),jobs=result.jobs||[];
  const panel=el('div','job-list');
  jobs.forEach(job=>{
   const row=el('div','job-row'),left=el('div');left.append(el('strong','',job.name),pill(job.conclusion||job.status));
   const logs=button('View logs','button-small',async()=>{try{const response=await fetch('/api/jobs/'+job.id+'/logs',{credentials:'same-origin',cache:'no-store'});const text=await response.text();if(!response.ok)throw new Error(text||'Unable to load logs');showModal('Job logs · '+job.name,text.slice(-60000))}catch(e){notify(e.message,true)}});
   row.append(left,logs);panel.append(row);
  });
  showModal('Run #'+run.id+' · '+(run.name||'Workflow'),jobs.length?panel.textContent:'No job details returned.');
  if(jobs.length){$('modalContent').replaceWith(panel);panel.id='modalContent';panel.className='modal-job-content'}
 }catch(e){notify(e.message,true)}
}
async function loadDeployments(){
 const root=$('deploymentList');root.replaceChildren();$('deploymentSubtitle').textContent='Reading Cloudflare Worker deployment history…';
 try{
  const result=await api('/api/deployments'),items=result.deployments||[];
  $('deploymentSubtitle').textContent=items.length+' deployment records · Worker: the-website';
  if(!items.length){root.append(el('div','empty-card','No deployments were returned by Cloudflare.'));return}
  items.forEach((d,i)=>{
   const card=el('article','deployment-card'),top=el('div','deployment-top'),badge=pill(i===0?'active':'historical');
   top.append(el('div','deployment-symbol','⇧'),el('div','deployment-main',i===0?'Latest deployment':'Previous deployment'),badge);
   const meta=el('div','deployment-meta');meta.append(el('span','',date(d.created_on)),el('span','',String(d.source||'API').toUpperCase()),el('span','',String((d.versions||[]).length)+' version(s)'));
   const versions=el('div','version-list');(d.versions||[]).forEach(v=>versions.append(el('code','',String(v.version_id||v.id||'unknown')+' · '+(v.percentage??'?')+'%')));
   card.append(top,meta,versions);root.append(card);
  });
 }catch(error){
  $('deploymentSubtitle').textContent='Cloudflare connection unavailable.';
  root.append(el('div','empty-card error-card',error.message+' Configure the two Cloudflare secrets listed in the README.'));
 }
}
$('reapplyDeployment').addEventListener('click',async()=>{
 if(!confirm('Create a new Cloudflare deployment using the currently active Worker version? This does not rebuild source code.'))return;
 const phrase=prompt('Type REAPPLY ACTIVE VERSION to continue:');if(phrase!=='REAPPLY ACTIVE VERSION'){notify('Confirmation did not match.',true);return}
 const b=$('reapplyDeployment');b.disabled=true;
 try{await post('/api/deployments/reapply',{confirm:phrase});notify('Cloudflare accepted the new deployment.');await loadDeployments()}
 catch(e){notify(e.message,true)}finally{b.disabled=false}
});
async function loadRepository(){
 const [branches,commits]=await Promise.all([api('/api/branches'),api('/api/commits')]);
 const br=$('branchList');br.replaceChildren();
 (branches||[]).forEach(b=>{
  const item=el('article','branch-card'),head=el('div','branch-head');head.append(el('span','branch-icon','⑂'),el('strong','',b.name));
  item.append(head,el('code','',shortSha(b.commit&&b.commit.sha)),el('small','',b.protected?'Protected branch':'Branch'));br.append(item);
 });
 if(!branches.length)br.append(el('div','empty-card','No branches found.'));
 const list=$('commitList');list.replaceChildren();
 (commits||[]).forEach(c=>{
  const item=el('article','commit-row'),left=el('div');left.append(el('strong','',c.commit&&c.commit.message?c.commit.message.split('\n')[0]:'Commit'),el('small','',(c.commit&&c.commit.author&&c.commit.author.name||c.author&&c.author.login||'Unknown author')+' · '+date(c.commit&&c.commit.author&&c.commit.author.date)));
  item.append(left,el('code','',shortSha(c.sha)));list.append(item);
 });
 if(!commits.length)list.append(el('div','empty-card','No commits found.'));
}
async function loadPulls(){
 const data=await api('/api/pulls'),items=data||[],root=$('pullList');root.replaceChildren();
 items.forEach(pr=>{
  const card=el('article','record-card'),top=el('div','record-top'),title=el('a','record-title',pr.title);title.href=pr.html_url||REPO_URL+'/pull/'+pr.number;title.target='_blank';title.rel='noopener noreferrer';
  top.append(el('span','record-number','#'+pr.number),title,pill(pr.state));card.append(top);
  card.append(el('p','record-summary',(pr.user&&pr.user.login||'Unknown')+' · '+(pr.head&&pr.head.ref||'?')+' → '+(pr.base&&pr.base.ref||'?')+' · updated '+date(pr.updated_at)));
  const actions=el('div','record-actions');actions.append(button('Open on GitHub','button-quiet',()=>window.open(pr.html_url,'_blank','noopener')));
  if(pr.state==='open'){
   actions.append(button('Close','button-small',async()=>{if(!confirm('Close PR #'+pr.number+'?'))return;try{await patch('/api/pulls/'+pr.number,{state:'closed'});notify('Pull request closed.');await loadPulls()}catch(e){notify(e.message,true)}}));
   actions.append(button('Merge…','button-primary button-small',async()=>{const phrase=prompt('To merge this pull request, type exactly: MERGE #'+pr.number);if(phrase!=='MERGE #'+pr.number){notify('Merge confirmation did not match.',true);return}try{await post('/api/pulls/'+pr.number+'/merge',{confirm:phrase,merge_method:'squash'});notify('Merge request accepted by GitHub.');await loadPulls()}catch(e){notify(e.message,true)}}));
  }else actions.append(button('Reopen','button-small',async()=>{try{await patch('/api/pulls/'+pr.number,{state:'open'});notify('Pull request reopened.');await loadPulls()}catch(e){notify(e.message,true)}}));
  card.append(actions);root.append(card);
 });
 if(!items.length)root.append(el('div','empty-card','No pull requests found.'));
}
$('createPullForm').addEventListener('submit',async e=>{
 e.preventDefault();const f=new FormData(e.currentTarget),payload=Object.fromEntries(f.entries());
 const status=$('pullFormStatus');setStatus(status,'Creating pull request…');
 try{const result=await post('/api/pulls',payload);setStatus(status,'Created PR #'+result.number);e.currentTarget.reset();notify('Pull request created.');await loadPulls()}
 catch(error){setStatus(status,error.message,true)}
});
async function loadIssues(){
 const data=await api('/api/issues'),items=(data||[]).filter(x=>!x.pull_request),root=$('issueList');root.replaceChildren();
 items.forEach(issue=>{
  const card=el('article','record-card'),top=el('div','record-top'),title=el('a','record-title',issue.title);title.href=issue.html_url||REPO_URL+'/issues/'+issue.number;title.target='_blank';title.rel='noopener noreferrer';
  top.append(el('span','record-number','#'+issue.number),title,pill(issue.state));card.append(top);
  card.append(el('p','record-summary',(issue.user&&issue.user.login||'Unknown')+' · '+date(issue.updated_at)));
  if(issue.labels&&issue.labels.length){const labels=el('div','label-row');issue.labels.forEach(l=>labels.append(el('span','label-chip',l.name)));card.append(labels)}
  const actions=el('div','record-actions');actions.append(button('Open on GitHub','button-quiet',()=>window.open(issue.html_url,'_blank','noopener')));
  actions.append(button(issue.state==='open'?'Close':'Reopen','button-small',async()=>{try{await patch('/api/issues/'+issue.number,{state:issue.state==='open'?'closed':'open'});notify('Issue updated.');await loadIssues()}catch(e){notify(e.message,true)}}));
  card.append(actions);root.append(card);
 });
 if(!items.length)root.append(el('div','empty-card','No issues found.'));
}
$('createIssueForm').addEventListener('submit',async e=>{
 e.preventDefault();const payload=Object.fromEntries(new FormData(e.currentTarget).entries()),status=$('issueFormStatus');setStatus(status,'Creating issue…');
 try{const result=await post('/api/issues',payload);setStatus(status,'Created issue #'+result.number);e.currentTarget.reset();notify('Issue created.');await loadIssues()}
 catch(error){setStatus(status,error.message,true)}
});
async function loadSystem(){
 const result=await api('/api/system'),g=result.github||{},c=result.cloudflare||{},root=$('systemChecks');root.replaceChildren();
 const checks=[
  ['GitHub repository',g.ok?'Connected':'Unavailable',g.repository||'aiden12910-12910/the-website',g.ok],
  ['Actions API',g.actionsAccess?'Accessible':'Permission missing',g.workflowCount===null?'Could not list workflows':g.workflowCount+' workflow(s) detected',g.actionsAccess],
  ['Repository branches',g.branchesAccess?'Accessible':'Permission missing',g.branchCount===null?'Could not list branches':g.branchCount+' branch(es) found',g.branchesAccess],
  ['Cloudflare API',c.configured?(c.ok?'Connected':'Access denied'):'Not configured',c.configured?(c.error||'Worker deployment API reachable'):'Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID',c.ok===true]
 ];
 checks.forEach(([name,status,detail,ok])=>{
  const card=el('article','system-card'),head=el('div','system-card-head');head.append(el('strong','',name),pill(ok?'success':'failure'));
  card.append(head,el('div','system-status-text',status),el('p','',detail));root.append(card);
 });
 const note=el('div','notice-card system-note');note.append(el('div','notice-icon','!'),el('div','',c.configured?'Cloudflare deployment controls depend on the token having Workers Scripts Read and Workers Scripts Write permissions.':'The GitHub repository and Actions can be managed independently. Cloudflare deployment history and reapply controls remain unavailable until the two Cloudflare secrets are added.'));
 root.append(note);
}
(async()=>{await checkSession()})();
window.addEventListener('focus',()=>{if(!$('app').hidden)loadView(activeView)});
setInterval(()=>{if(!$('app').hidden&&activeView==='actions')loadActions().catch(()=>{})},20000);
