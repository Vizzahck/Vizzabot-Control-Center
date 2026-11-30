import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import {SUPABASE_URL,SUPABASE_PUBLIC_KEY} from './config.js';
const $=id=>document.getElementById(id);
const notice=t=>$('notice').textContent=t;
const errorMessage=e=>e?.message||'Operação indisponível.';
let client,refreshTimer,refreshing=false,authorized=false,epoch=0,lastData=null,selectedDevice=null;
const text=(tag,value,cls)=>{const e=document.createElement(tag);e.textContent=String(value??'—');if(cls)e.className=cls;return e;};
const btn=(label,fn,disabled=false)=>{const b=text('button',label);b.type='button';b.disabled=disabled;b.addEventListener('click',async()=>{b.disabled=true;try{await fn();}catch(e){notice(errorMessage(e));}finally{b.disabled=disabled;}});return b;};
async function rpc(name,params={}){
 const {data,error}=await client.rpc(name,params);
 if(error)throw error;return data;
}

function view(name){
 if(!authorized||!['overview','devices','device-detail','rentals','jobs'].includes(name))return;
 document.querySelectorAll('[data-panel]').forEach(panel=>{panel.hidden=panel.dataset.panel!==name;});
 document.querySelectorAll('#rail [data-view]').forEach(button=>{if(button.dataset.view===(name==='device-detail'?'devices':name))button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');});
 window.scrollTo(0,0);
}
function phoneIcon(){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
 const rect=document.createElementNS(ns,'rect');for(const [k,v] of Object.entries({x:6,y:2,width:12,height:20,rx:2}))rect.setAttribute(k,v);
 const path=document.createElementNS(ns,'path');path.setAttribute('d','M11 18h2');svg.append(rect,path);return svg;
}
function ramMeter(device){
 const total=Number(device.ram_total_mb),used=Number(device.ram_used_mb);
 const bar=text('div','','meter');bar.setAttribute('role','meter');bar.setAttribute('aria-label','Uso de RAM');
 const pct=total>0&&Number.isFinite(used)?Math.max(0,Math.min(100,Math.round(used/total*100))):0;
 bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.setAttribute('aria-valuenow',String(pct));
 const fill=text('span','');fill.style.width=pct+'%';bar.append(fill);return bar;
}
function renderTopology(devices){
 const nodes=$('topology-nodes');nodes.replaceChildren();
 $('network-empty').hidden=devices.length>0;nodes.hidden=!devices.length;
 for(const d of devices){
  const node=text('button','','node'+(online(d)?' is-online':''));
  node.type='button';node.title='Gerenciar '+d.label;
  node.append(phoneIcon(),text('div',d.label,'node-name'));
  const state=text('div','','node-state');state.append(text('span','',online(d)?'dot green':'dot'),text('span',!d.enabled?'Revogado':online(d)?d.running?'Bot ativo':'Bot parado':'Offline'));
  node.append(state);
  if(online(d)&&Number(d.ram_total_mb)>0){node.append(ramMeter(d),text('small','RAM '+d.ram_used_mb+' / '+d.ram_total_mb+' MB'));}
  node.addEventListener('click',()=>{openDevice(d.id);});
  nodes.append(node);
 }
 $('sync-label').textContent='Dados atualizados às '+new Date().toLocaleTimeString('pt-BR');
}

function reset(){
 authorized=false;lastData=null;selectedDevice=null;$('device-detail-content')?.replaceChildren();epoch++;clearInterval(refreshTimer);$('health-summary').replaceChildren();$('health-alerts').replaceChildren();$('device-search').value='';$('device-filter').value='all';$('job-filter').value='all';document.body.classList.remove('signed-in');$('refresh').hidden=true;$('avatar').hidden=true;$('topology-nodes').replaceChildren();$('network-empty').hidden=false;$('sync-label').textContent='Aguardando atualização';for(const id of ['online','running','rentals-count','pending'])$(id).textContent='—';$('dashboard').hidden=true;$('login').hidden=false;$('logout').hidden=true;
 $('devices').replaceChildren();$('jobs').replaceChildren();$('rentals').replaceChildren();$('rental-device').replaceChildren(new Option('Sem aparelho',''));
 $('enroll-config').value='';if($('enroll').open)$('enroll').close();
}
const online=d=>d.enabled&&d.last_seen&&Date.now()-new Date(d.last_seen).getTime()<45000;
const date=v=>v?new Date(v).toLocaleString('pt-BR'):'—';
const status={queued:'Na fila',running:'Em execução',done:'Concluída',failed:'Falhou',expired:'Expirada'};
const actionLabels={start:'Ligar',stop:'Desligar',restart:'Reiniciar',update:'Atualizar bot'};

function renderHealth(devices,rentals,jobs,v2){
 const summary=$('health-summary');summary.replaceChildren();
 const wa=devices.filter(d=>online(d)&&d.running&&d.whatsapp_state==='connected').length;
 const known=devices.filter(d=>online(d)&&d.running&&['connected','connecting','disconnected'].includes(d.whatsapp_state)).length;
 const usage=devices.filter(d=>online(d)&&d.running&&d.whatsapp_state&&d.whatsapp_state!=='unknown').reduce((n,d)=>n+Number(d.commands_run||0),0);
 const expiring=rentals.filter(r=>{const t=new Date(r.expires_at).getTime()-Date.now();return t>0&&t<=7*86400000;});
 const expired=rentals.filter(r=>new Date(r.expires_at)<=new Date());
 for(const [label,value] of [['WhatsApp conectado',known?wa:'—'],['Comandos nesta execução',known?usage:'—'],['Vencem em 7 dias',expiring.length],['Aluguéis vencidos',expired.length]]){
  const cell=text('div','','metric'),info=text('div','');info.append(text('small',label),text('strong',value));cell.append(info);summary.append(cell);
 }
 const alerts=$('health-alerts');alerts.replaceChildren();
 const entries=[];
 for(const d of devices.filter(x=>x.enabled)){
  if(!online(d)&&d.last_seen)entries.push(['Aparelho offline',d.label]);
  if(online(d)&&d.running&&d.whatsapp_state==='disconnected')entries.push(['WhatsApp desconectado',d.label]);
  if(online(d)&&Number(d.ram_total_mb)>0&&d.ram_used_mb/d.ram_total_mb>=.9)entries.push(['RAM acima de 90%',d.label]);
 }
 for(const r of expired)entries.push(['Aluguel vencido',r.label]);
 for(const r of expiring)entries.push(['Vencimento próximo',r.label+' · '+date(r.expires_at)]);
 if(!entries.length)alerts.append(text('p','Nenhum alerta nos dados disponíveis.','muted'));
 for(const [label,detail] of entries.slice(0,40)){const item=text('div','','health-alert');item.append(text('strong',label),text('span',detail,'muted'));alerts.append(item);}
 $('schema-warning').hidden=v2;
}
function deviceMatches(d){
 const q=$('device-search').value.trim().toLowerCase(),f=$('device-filter').value;
 if(q&&!String(d.label+' '+(d.whatsapp_suffix||'')).toLowerCase().includes(q))return false;
 return f==='all'||f==='online'&&online(d)||f==='offline'&&d.enabled&&!online(d)||f==='running'&&online(d)&&d.running||f==='revoked'&&!d.enabled;
}
const validDate=s=>{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return null;
 const d=new Date(s+'T23:59:59');
 return Number.isFinite(d.getTime())&&d>new Date()?d.toISOString():null;
};


function openDevice(id){
 selectedDevice=id;
 if(lastData){renderDeviceDetail(lastData);view('device-detail');}
}
function liveUptime(d){
 if(!online(d))return '—';
 if(!d.running)return duration(0);
 if(d.uptime_seconds==null||!Number.isFinite(Number(d.uptime_seconds)))return '—';
 return duration(Number(d.uptime_seconds)+Math.max(0,Math.floor((Date.now()-new Date(d.last_seen).getTime())/1000)));
}
function tickUptime(){
 if(!authorized||!lastData)return;
 for(const el of document.querySelectorAll('[data-live-uptime]')){
  const d=(lastData.devices||[]).find(x=>x.id===el.dataset.liveUptime);
  if(d)el.textContent=liveUptime(d);
 }
}
setInterval(tickUptime,1000);
function duration(seconds){
 if(seconds==null||!Number.isFinite(Number(seconds)))return '—';
 const s=Math.max(0,Math.floor(Number(seconds)));
 return [Math.floor(s/86400)?Math.floor(s/86400)+'d':'',Math.floor(s%86400/3600)+'h',Math.floor(s%3600/60)+'min',s%60+'s'].filter(Boolean).join(' ');
}

function restartPanel(d){
 const panel=text('section','','panel');panel.append(text('h2','Reinicialização programada'));
 if(!Object.hasOwn(d,'restart_mode')){panel.append(text('p','Execute a migração 003-restart-schedule.sql no Supabase para liberar esta função.','muted'));return panel;}
 panel.append(text('p','Próxima reinicialização: '+date(d.restart_next),'muted'));
 const mode=document.createElement('select');mode.setAttribute('aria-label','Modo de reinicialização');
 for(const [v,l] of [['off','Desativada'],['interval','Por intervalo'],['daily','Horário diário']])mode.append(new Option(l,v));
 mode.value=d.restart_mode;
 const minutes=document.createElement('input');minutes.type='number';minutes.min='30';minutes.max='10080';minutes.step='1';minutes.value=d.restart_minutes??360;minutes.setAttribute('aria-label','Intervalo em minutos');
 const time=document.createElement('input');time.type='time';time.value=(d.restart_time||'04:00').slice(0,5);time.setAttribute('aria-label','Horário de Brasília');
 const intervalLabel=text('label','Intervalo em minutos (60 = 1 hora)');intervalLabel.append(minutes);
 const timeLabel=text('label','Horário de Brasília (UTC−3)');timeLabel.append(time);
 const sync=()=>{intervalLabel.hidden=mode.value!=='interval';timeLabel.hidden=mode.value!=='daily';};mode.onchange=sync;sync();
 const save=btn('Salvar agendamento',async()=>{
  const n=Number(minutes.value);
  if(mode.value==='interval'&&(!Number.isInteger(n)||n<30||n>10080))throw Error('Intervalo entre 30 e 10080 minutos.');
  if(mode.value==='daily'&&!time.value)throw Error('Escolha um horário.');
  await rpc('cc_set_restart',{p_id:d.id,p_mode:mode.value,p_minutes:mode.value==='interval'?n:null,p_time:mode.value==='daily'?time.value:null});
  notice('Agendamento salvo.');await refresh();
 },!d.enabled);save.className='primary';
 const form=text('div','','toolbar');form.append(mode,intervalLabel,timeLabel,save);panel.append(form,text('p','O agente deve estar online. Só reinicia bots ativos; horários perdidos não são recuperados.','muted'));
 // Preserve unsaved input during automatic refresh.
 form.addEventListener('input',()=>{panel.dataset.dirty='true';});save.addEventListener('click',()=>{delete panel.dataset.dirty;});
 panel.dataset.scheduleDevice=d.id;return panel;
}

function renderDeviceDetail(data){
 const root=$('device-detail-content');const draft=root.querySelector('[data-schedule-device][data-dirty]');root.replaceChildren();
 const d=(data.devices||[]).find(x=>x.id===selectedDevice);
 if(!d){root.append(text('p','Aparelho não encontrado.','muted'));return;}
 const live=online(d),v2=Number(data.schema_version)>=2;
 const jobs=(data.jobs||[]).filter(j=>j.device_id===d.id);
 const rentals=(data.rentals||[]).filter(r=>r.device_id===d.id);
 const head=text('div','','page-head');head.append(text('h1',d.label),text('span',!d.enabled?'Revogado':live?'● Agente online':'● Offline',live?'online':'offline'));root.append(head);
 const panel=text('section','','panel'),grid=text('div','','metrics');
 const wa=!live?'Não verificado':!d.running?'Bot parado':({connected:'Conectado',connecting:'Conectando',disconnected:'Desconectado'}[d.whatsapp_state]||'Não informado');
 const known=v2&&live&&d.running&&['connected','connecting','disconnected'].includes(d.whatsapp_state);
 const ram=d.ram_total_mb>0&&d.ram_used_mb!=null?d.ram_used_mb+' / '+d.ram_total_mb+' MB':'—';
 for(const [label,value] of [['Comandos nesta execução',known&&d.commands_run!=null?Number(d.commands_run).toLocaleString('pt-BR'):'—'],['Tempo do processo',liveUptime(d)],['RAM do aparelho',ram],['WhatsApp',wa],['Versão do bot',d.bot_version||'—'],['Último contato',date(d.last_seen)],['Processo',live?(d.running?'Ativo':'Parado'):'Não verificado'],['Final do número',d.whatsapp_suffix||'Não compartilhado']]){
  const cell=text('div','','metric'),info=text('div','');const val=text('strong',value);if(label==='Tempo do processo')val.dataset.liveUptime=d.id;info.append(text('small',label),val);cell.append(info);grid.append(cell);
 }
 panel.append(grid);
 if(d.ram_total_mb>0)panel.append(ramMeter(d));
 panel.append(text('p','RAM corresponde ao aparelho inteiro. Comandos e tempo ativo são da execução atual, não do histórico acumulado. Dados offline podem estar desatualizados.','muted'));
 if(!v2)panel.append(text('p','Execute a migração 002-management.sql no Supabase para habilitar métricas adicionais.','muted'));
 const actions=text('div','','actions'),pending=jobs.some(j=>['queued','running'].includes(j.state));
 for(const [a,label] of Object.entries(actionLabels))actions.append(btn(label,async()=>{if(!confirm(a==='update'?'Atualizar '+d.label+' pelo GitHub? O bot poderá ficar temporariamente indisponível.':label+' '+d.label+'?'))return;await rpc('cc_enqueue',{p_id:d.id,p_action:a});notice('Ação registrada.');await refresh();},!live||pending));
 panel.append(actions);root.append(panel);
 root.append(draft?.dataset.scheduleDevice===d.id?draft:restartPanel(d));
 const history=text('section','','panel');history.append(text('h2','Histórico recente de ações'));
 if(!jobs.length)history.append(text('p','Nenhuma ação no histórico disponível.','muted'));
 for(const j of jobs){const row=text('div','','health-alert');row.append(text('strong',actionLabels[j.action]||j.action),text('span',(status[j.state]||j.state)+' · '+date(j.created_at),'muted'));history.append(row);}
 history.append(text('p','Filtrado a partir do histórico global disponível.','muted'));root.append(history);
 const rental=text('section','','panel');rental.append(text('h2','Aluguéis vinculados'));
 if(!rentals.length)rental.append(text('p','Nenhum aluguel vinculado.','muted'));
 for(const r of rentals)rental.append(text('p',r.label+' · '+date(r.expires_at)+' · '+(new Date(r.expires_at)>new Date()?'Vigente':'Vencido')));
 root.append(rental);
}

function render(data){
 lastData=data;
 const v2=Number(data.schema_version)>=2;
 const devices=data.devices||[],jobs=data.jobs||[],rentals=data.rentals||[];
 const names=new Map(devices.map(d=>[d.id,d.label]));
 renderTopology(devices);renderHealth(devices,rentals,jobs,v2);
 $('online').textContent=devices.filter(online).length;
 $('running').textContent=devices.filter(d=>online(d)&&d.running).length;
 $('rentals-count').textContent=rentals.filter(r=>new Date(r.expires_at)>new Date()).length;
 $('pending').textContent=jobs.filter(j=>['queued','running'].includes(j.state)).length;
 const out=$('devices');out.replaceChildren();
 const selected=$('rental-device').value;$('rental-device').replaceChildren(new Option('Sem aparelho',''));
 for(const d of devices){
  if(d.enabled)$('rental-device').append(new Option(d.label,d.id));
  if(!deviceMatches(d))continue;
  const box=text('div','','device');box.id='device-'+d.id;
  const top=text('div','','device-top'),identity=text('div','','device-identity'),icon=text('div','','device-icon');icon.append(phoneIcon());identity.append(icon,text('h3',d.label));top.append(identity,text('span',!d.enabled?'Revogado':online(d)?'● Agente online · '+(d.running?'Bot ativo':'Bot parado'):'● Offline',online(d)?'online':'offline'));box.append(top);
  const summary=text('p','Último contato: '+date(d.last_seen)+' · RAM do aparelho: '+d.ram_used_mb+' / '+d.ram_total_mb+' MB · Tempo do processo: ','muted');const clock=text('span',liveUptime(d));clock.dataset.liveUptime=d.id;summary.append(clock);box.append(summary);
  if(online(d)&&Number(d.ram_total_mb)>0)box.append(ramMeter(d));
  const waLabel=!online(d)?'Última sessão não verificada':!d.running?'Bot parado':({connected:'Conectado',connecting:'Conectando',disconnected:'Desconectado',unknown:'Não informado'}[d.whatsapp_state]||'Não informado');
  box.append(text('p','WhatsApp: '+waLabel+(d.whatsapp_suffix?' · final '+d.whatsapp_suffix:'')+(d.bot_version?' · Vizzabot '+d.bot_version:'')+(online(d)&&d.running&&d.whatsapp_state&&d.whatsapp_state!=='unknown'?' · '+Number(d.commands_run||0)+' comandos nesta execução':''),'muted'));
  const actions=text('div','','actions');
  const pending=jobs.some(j=>j.device_id===d.id&&['queued','running'].includes(j.state));
  for(const [a,label] of Object.entries(actionLabels))actions.append(btn(label,async()=>{if(!confirm(a==='update'?'Atualizar '+d.label+' pelo GitHub? O bot poderá ficar temporariamente indisponível.':label+' '+d.label+'?'))return;await rpc('cc_enqueue',{p_id:d.id,p_action:a});notice('Ação registrada.');await refresh();},!online(d)||pending));
  if(v2)actions.append(btn('Renomear',async()=>{const label=prompt('Novo nome do aparelho',d.label)?.trim();if(!label||label.length>60)return;await rpc('cc_rename_device',{p_id:d.id,p_label:label});await refresh();}));
  if(d.enabled)actions.append(btn('Revogar acesso',async()=>{if(!confirm('Revogar este agente?'))return;await rpc('cc_revoke_device',{p_id:d.id});await refresh();}));
  const details=btn('Ver detalhes →',()=>openDevice(d.id));details.className='primary';actions.prepend(details);
  identity.style.cursor='pointer';identity.addEventListener('click',()=>openDevice(d.id));
  box.append(actions);out.append(box);
 }
 if(!out.children.length)out.append(text('p',devices.length?'Nenhum aparelho corresponde ao filtro.':'Nenhum aparelho cadastrado.','muted'));
 if(selectedDevice)renderDeviceDetail(data);
 $('rental-device').value=selected;
 $('rentals').replaceChildren();
 for(const r of rentals){
  const tr=document.createElement('tr');for(const v of [r.label,names.get(r.device_id)||'—',date(r.expires_at),new Date(r.expires_at)>new Date()?'Vigente':'Vencido'])tr.append(text('td',v));
  const td=document.createElement('td');td.className='actions';if(v2)td.append(btn('Renovar',async()=>{const value=prompt('Novo vencimento (AAAA-MM-DD)');if(value===null)return;const expiry=validDate(value);if(!expiry)throw Error('Informe uma data futura válida.');await rpc('cc_renew_rental',{p_id:r.id,p_expires:expiry});await refresh();}));td.append(btn('Excluir',async()=>{if(!confirm('Excluir este registro de aluguel?'))return;await rpc('cc_remove_rental',{p_id:r.id});await refresh();}));tr.append(td);$('rentals').append(tr);
 }
 $('jobs').replaceChildren();
 for(const j of jobs){if($('job-filter').value!=='all'&&$('job-filter').value!==j.state)continue;const tr=document.createElement('tr');for(const v of [names.get(j.device_id)||'—',actionLabels[j.action]||j.action,status[j.state]||j.state,date(j.created_at)])tr.append(text('td',v));const td=document.createElement('td');if(v2&&j.state==='queued')td.append(btn('Cancelar',async()=>{if(!confirm('Cancelar ação ainda na fila?'))return;const ok=await rpc('cc_cancel_job',{p_id:j.id});notice(ok?'Ação cancelada.':'A ação já saiu da fila.');await refresh();}));tr.append(td);$('jobs').append(tr);}
}
async function refresh(){
 if(refreshing||!authorized)return;refreshing=true;const current=epoch;
 try{const data=await rpc('cc_overview');if(authorized&&current===epoch)render(data);}
 catch(e){if(current===epoch){notice(errorMessage(e));if(e.code==='42501')reset();}}
 finally{refreshing=false;}
}
async function check(){
 reset();const current=epoch;
 const {data,error}=await client.auth.getSession();
 if(error){notice(errorMessage(error));return;}if(!data.session)return;
 try{
  const data=await rpc('cc_overview');
  if(current!==epoch)return;
  authorized=true;document.body.classList.add('signed-in');$('login').hidden=true;$('logout').hidden=false;$('refresh').hidden=false;$('avatar').hidden=false;$('dashboard').hidden=false;notice('');view('overview');render(data);
  refreshTimer=setInterval(refresh,15000);
 }catch{notice('Conta não autorizada ou banco ainda não configurado.');$('logout').hidden=false;}
}
try{
 const url=new URL(SUPABASE_URL);
 if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||!SUPABASE_PUBLIC_KEY)throw Error();
 client=createClient(SUPABASE_URL,SUPABASE_PUBLIC_KEY,{auth:{flowType:'pkce',storage:sessionStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 $('signin').onclick=async()=>{const {error}=await client.auth.signInWithOAuth({provider:'github',options:{redirectTo:location.origin+location.pathname,scopes:'read:user'}});if(error)notice(errorMessage(error));};
 $('logout').onclick=async()=>{reset();await client.auth.signOut();notice('Sessão encerrada.');};
 $('rail-logout').onclick=()=>$('logout').click();
 $('refresh').onclick=()=>refresh();
 for(const id of ['device-search','device-filter','job-filter'])$(id).addEventListener(id==='device-search'?'input':'change',()=>{if(authorized&&lastData)render(lastData);});
 document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>view(b.dataset.view)));
 $('device-form').onsubmit=async e=>{e.preventDefault();if(!authorized)return;try{
  const d=await rpc('cc_register_device',{p_label:$('device-label').value.trim()});$('device-label').value='';
  $('enroll-config').value=JSON.stringify({url:SUPABASE_URL,key:SUPABASE_PUBLIC_KEY,id:d.id,token:d.token},null,2);$('enroll').showModal();await refresh();
 }catch(e){notice(errorMessage(e));}};
 $('rental-form').onsubmit=async e=>{e.preventDefault();if(!authorized)return;try{
  const expiry=new Date($('rental-date').value+'T23:59:59');
  await rpc('cc_save_rental',{p_label:$('rental-label').value.trim(),p_device:$('rental-device').value||null,p_expires:expiry.toISOString()});$('rental-label').value='';await refresh();
 }catch(e){notice(errorMessage(e));}};
 $('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('enroll-config').value);notice('Configuração copiada. Guarde somente no aparelho.');}catch{notice('Selecione e copie manualmente.');}};
 $('close-enroll').onclick=()=>{$('enroll').close();};
 $('enroll').addEventListener('close',()=>{$('enroll-config').value='';});
 client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')reset();else if(event==='SIGNED_IN'&&!authorized)setTimeout(check,0);});
 await check();
}catch{notice('Painel aguardando configuração do Supabase. Consulte o README.');$('signin').disabled=true;}
