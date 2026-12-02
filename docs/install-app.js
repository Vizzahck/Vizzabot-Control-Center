// Native browser installation prompt; no access to credentials or dashboard data.
const button=document.getElementById('install-app');
let pendingInstall=null;
const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function sync(){button.hidden=standalone()||!pendingInstall;}
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();pendingInstall=event;sync();});
button.addEventListener('click',async()=>{
 const prompt=pendingInstall;if(!prompt)return;
 pendingInstall=null;sync();
 try{await prompt.prompt();await prompt.userChoice;}catch{}
});
window.addEventListener('appinstalled',()=>{pendingInstall=null;sync();});
matchMedia('(display-mode: standalone)').addEventListener('change',sync);
sync();
if('serviceWorker' in navigator&&window.isSecureContext){
 navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{});
}
