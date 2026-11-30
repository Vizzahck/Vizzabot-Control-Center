import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import {SUPABASE_URL,SUPABASE_PUBLIC_KEY} from './config.js';
const $=id=>document.getElementById(id);
const notice=t=>$('notice').textContent=t;
const errorMessage=e=>e?.message||'Operação indisponível.';
let client,refreshTimer,refreshing=false,authorized=false,epoch=0;
const text=(tag,value,cls)=>{const e=document.createElement(tag);e.textContent=String(value??'—');if(cls)e.className=cls;return e;};
const btn=(label,fn,disabled=false)=>{const b=text('button',label);b.type='button';b.disabled=disabled;b.addEventListener('click',async()=>{b.disabled=true;try{await fn();}catch(e){notice(errorMessage(e));}finally{b.disabled=disabled;}});return b;};
async function rpc(name,params={}){
 const {data,error}=await client.rpc(name,params);
 if(error)throw error;return data;
}
function reset(){
 authorized=false;epoch++;clearInterval(refreshTimer);$('dashboard').hidden=true;$('login').hidden=false;$('logout').hidden=true;
 $('devices').replaceChildren();$('jobs').replaceChildren();$('rentals').replaceChildren();$('rental-device').replaceChildren(new Option('Sem aparelho',''));
 $('enroll-config').value='';if($('enroll').open)$('enroll').close();
}
const online=d=>d.enabled&&d.last_seen&&Date.now()-new Date(d.last_seen).getTime()<45000;
const date=v=>v?new Date(v).toLocaleString('pt-BR'):'—';
const status={queued:'Na fila',running:'Em execução',done:'Concluída',failed:'Falhou',expired:'Expirada'};
const actionLabels={start:'Ligar',stop:'Desligar',restart:'Reiniciar'};
function render(data){
 const devices=data.devices||[],jobs=data.jobs||[],rentals=data.rentals||[];
 const names=new Map(devices.map(d=>[d.id,d.label]));
 $('online').textContent=devices.filter(online).length;
 $('running').textContent=devices.filter(d=>online(d)&&d.running).length;
 $('rentals-count').textContent=rentals.filter(r=>new Date(r.expires_at)>new Date()).length;
 $('pending').textContent=jobs.filter(j=>['queued','running'].includes(j.state)).length;
 const out=$('devices');out.replaceChildren();
 const selected=$('rental-device').value;$('rental-device').replaceChildren(new Option('Sem aparelho',''));
 for(const d of devices){
  if(d.enabled)$('rental-device').append(new Option(d.label,d.id));
  const box=text('div','','device');box.append(text('h3',d.label));
  box.append(text('p',!d.enabled?'Revogado':online(d)?'● Agente online · '+(d.running?'Bot ativo':'Bot parado'):'● Offline',online(d)?'online':'offline'));
  box.append(text('p','Último contato: '+date(d.last_seen)+' · RAM do aparelho: '+d.ram_used_mb+' / '+d.ram_total_mb+' MB · Tempo do processo: '+Math.floor(d.uptime_seconds/60)+' min','muted'));
  const actions=text('div','','actions');
  const pending=jobs.some(j=>j.device_id===d.id&&['queued','running'].includes(j.state));
  for(const [a,label] of Object.entries(actionLabels))actions.append(btn(label,async()=>{if(!confirm(label+' '+d.label+'?'))return;await rpc('cc_enqueue',{p_id:d.id,p_action:a});notice('Ação registrada.');await refresh();},!online(d)||pending));
  if(d.enabled)actions.append(btn('Revogar acesso',async()=>{if(!confirm('Revogar este agente?'))return;await rpc('cc_revoke_device',{p_id:d.id});await refresh();}));
  box.append(actions);out.append(box);
 }
 if(!devices.length)out.append(text('p','Nenhum aparelho cadastrado.','muted'));
 $('rental-device').value=selected;
 $('rentals').replaceChildren();
 for(const r of rentals){
  const tr=document.createElement('tr');for(const v of [r.label,names.get(r.device_id)||'—',date(r.expires_at),new Date(r.expires_at)>new Date()?'Vigente':'Vencido'])tr.append(text('td',v));
  const td=document.createElement('td');td.append(btn('Excluir',async()=>{if(!confirm('Excluir este registro de aluguel?'))return;await rpc('cc_remove_rental',{p_id:r.id});await refresh();}));tr.append(td);$('rentals').append(tr);
 }
 $('jobs').replaceChildren();
 for(const j of jobs){const tr=document.createElement('tr');for(const v of [names.get(j.device_id)||'—',actionLabels[j.action]||j.action,status[j.state]||j.state,date(j.created_at)])tr.append(text('td',v));$('jobs').append(tr);}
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
  authorized=true;$('login').hidden=true;$('logout').hidden=false;$('dashboard').hidden=false;notice('');render(data);
  refreshTimer=setInterval(refresh,15000);
 }catch{notice('Conta não autorizada ou banco ainda não configurado.');$('logout').hidden=false;}
}
try{
 const url=new URL(SUPABASE_URL);
 if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||!SUPABASE_PUBLIC_KEY)throw Error();
 client=createClient(SUPABASE_URL,SUPABASE_PUBLIC_KEY,{auth:{flowType:'pkce',storage:sessionStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 $('signin').onclick=async()=>{const {error}=await client.auth.signInWithOAuth({provider:'github',options:{redirectTo:location.origin+location.pathname,scopes:'read:user'}});if(error)notice(errorMessage(error));};
 $('logout').onclick=async()=>{reset();await client.auth.signOut();notice('Sessão encerrada.');};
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
