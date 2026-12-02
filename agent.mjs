// Start only on a device you own and have explicitly enrolled. No shell or arbitrary commands.
import {readFile,open,unlink,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {homedir,totalmem,freemem} from 'node:os';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const configPath=join(homedir(),'.vizzabot-control.json');
const config=JSON.parse(await readFile(configPath,'utf8'));
if(process.platform!=='win32'&&((await stat(configPath)).mode&0o077))throw Error('Proteja a configuração: chmod 600 ~/.vizzabot-control.json');
const url=new URL(config.url);
if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||url.username||url.password||url.port||url.pathname!=='/')throw Error('URL Supabase inválida');
if(!/^[0-9a-f-]{36}$/i.test(config.id)||!/^[0-9a-f]{64}$/.test(config.token)||typeof config.key!=='string')throw Error('Configuração inválida');
const dir=resolve(config.botDir||join(homedir(),'Vizzabot.v5'));
const pkg=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
if(pkg.name!=='vizzabot-v5')throw Error('Diretório não pertence ao Vizzabot');
const lock=join(dir,'.control-agent.lock');
let lockFile;
try{lockFile=await open(lock,'wx',0o600);await lockFile.writeFile(String(process.pid));}catch{throw Error('Agente já ativo ou lock antigo. Verifique os processos antes de remover o arquivo .control-agent.lock');}
let child=null,started=0,closing=false,waState='unknown',waSuffix=null,commandsRun=0,version=String(pkg.version||''),legacy=false;
async function rpc(name,params){
 const res=await fetch(new URL('/rest/v1/rpc/'+name,url),{method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},body:JSON.stringify(params),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!res.ok){const e=Error('API HTTP '+res.status);e.denied=[401,403].includes(res.status);e.missing=res.status===404;throw e;}
 const text=await res.text();return text?JSON.parse(text):null;
}
function alive(){return !!child&&child.exitCode===null&&child.signalCode===null;}
async function start(){
 if(alive())return;
 version=String(JSON.parse(await readFile(join(dir,'package.json'),'utf8')).version||'');
 waState='unknown';waSuffix=null;commandsRun=0;
 const p=spawn(process.execPath,['src/index.js'],{cwd:dir,stdio:['inherit','inherit','inherit','ipc'],serialization:'advanced',detached:process.platform!=='win32',env:{...process.env,VIZZABOT_CONTROL_METRICS:'1',VIZZABOT_CONTROL_SHARE_SUFFIX:config.shareWhatsAppSuffix===true?'1':'0'}});
 p.on('message',m=>{if(child!==p||!m||typeof m!=='object')return;if(m.type==='vizzabot-control-state'&&['unknown','connecting','connected','disconnected'].includes(m.status)){waState=m.status;if(config.shareWhatsAppSuffix===true&&/^\d{4}$/.test(m.suffix||''))waSuffix=m.suffix;}else if(m.type==='vizzabot-control-command')commandsRun=Math.min(1000000000,commandsRun+1);});
 child=p;started=Date.now();
 p.on('exit',()=>{if(child===p)child=null;});
 p.on('error',()=>{if(child===p)child=null;});
 await delay(1200);
 if(!alive())throw Error('Bot não iniciou');
}
async function stop(){
 const p=child;if(!alive())return;
 const kill=s=>{try{if(process.platform!=='win32')process.kill(-p.pid,s);else p.kill(s);}catch{}};
 kill('SIGTERM');
 for(let i=0;i<40&&alive();i++)await delay(250);
 if(alive())kill('SIGKILL');
 for(let i=0;i<12&&alive();i++)await delay(250);
 if(alive())throw Error('Bot não encerrou');
}

async function git(args,timeout=30000){
 return new Promise((resolve,reject)=>{
  const p=spawn('git',args,{cwd:dir,stdio:['ignore','pipe','ignore'],env:{...process.env,GIT_TERMINAL_PROMPT:'0'},detached:process.platform!=='win32'});
  let out='';const kill=()=>{try{if(process.platform!=='win32')process.kill(-p.pid,'SIGKILL');else p.kill('SIGKILL');}catch{}};
  const timer=setTimeout(kill,timeout);
  p.stdout.on('data',b=>{out+=b;if(out.length>65536)kill();});
  p.once('error',e=>{clearTimeout(timer);reject(e);});
  p.once('close',code=>{clearTimeout(timer);code===0?resolve(out.trim()):reject(Error('Git falhou'));});
 });
}
async function updateBot(){
 const branch='migration/v4-full';
 if(await git(['branch','--show-current'])!==branch)throw Error('Branch incorreta');
 if(await git(['status','--porcelain','--untracked-files=no']))throw Error('Alterações locais: atualização recusada');
 const old=await git(['rev-parse','HEAD']);
 await git(['fetch','--no-tags','https://github.com/Vizzahck/Vizzabot.v5.git',branch],60000);
 const next=await git(['rev-parse','FETCH_HEAD']);
 if(old===next)return;
 await git(['merge-base','--is-ancestor',old,next]);
 const changed=await git(['diff','--name-only',old,next]);
 if(changed.split('\n').some(p=>['package.json','package-lock.json','npm-shrinkwrap.json'].includes(p)))throw Error('Dependências alteradas: instalação local necessária');
 const wasRunning=alive();
 await stop();
 try{await git(['merge','--ff-only',next]);if(wasRunning&&!closing)await start();}
 catch(e){console.warn('Atualização falhou. Confira a instalação local antes de iniciar.');throw e;}
}

async function shutdown(){
 if(closing)return;closing=true;
 try{await stop();}finally{await lockFile.close();await unlink(lock).catch(()=>{});}
}
process.once('SIGINT',()=>{void shutdown();});
process.once('SIGTERM',()=>{void shutdown();});
const identity={p_id:config.id,p_token:config.token};
console.log('Agente autorizado iniciado. Aguarda comandos do painel; não inicia o bot automaticamente.');
let failures=0;
try{
 while(!closing){
  try{
   const heartbeat={...identity,p_running:alive(),p_uptime:alive()?Math.floor((Date.now()-started)/1000):0,p_ram_total:Math.round(totalmem()/1048576),p_ram_used:Math.round((totalmem()-freemem())/1048576)};
   let job;
   if(!legacy){
    try{job=await rpc('cc_poll_v2',{...heartbeat,p_whatsapp_state:alive()?waState:'disconnected',p_whatsapp_suffix:config.shareWhatsAppSuffix===true?waSuffix:null,p_version:version,p_commands:commandsRun});}
    catch(e){if(!e.missing)throw e;legacy=true;console.warn('Banco ainda na versão anterior. Métricas novas indisponíveis.');}
   }
   if(legacy)job=await rpc('cc_poll',heartbeat);
   failures=0;
   if(job&&!closing){
    let success=false;
    try{
     if(job.action==='start')await start();
     else if(job.action==='stop')await stop();
     else if(job.action==='restart'){await stop();if(closing)throw Error('Encerrando');await start();}
     else if(job.action==='update')await updateBot();
     else throw Error('Ação não permitida');
     success=true;
    }catch{console.warn('Ação não concluída. Verifique localmente.');}
    await rpc('cc_ack',{...identity,p_job:job.id,p_success:success});
   }
  }catch(e){if(e.denied){console.warn('Credencial revogada ou inválida. Agente encerrado.');break;}failures++;console.warn('Painel indisponível. Tentando reconectar.');}
  if(!closing)await delay(Math.min(60000,15000*Math.max(1,failures)));
 }
}finally{if(!closing)await shutdown();}
