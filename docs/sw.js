// Network-only service worker. Never cache credentials, Supabase data or OAuth callbacks.
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 const root=new URL(self.registration.scope);
 if(req.method!=='GET'||req.mode!=='navigate'||url.origin!==root.origin||url.search||url.hash||![root.pathname,root.pathname+'index.html'].includes(url.pathname))return;
 event.respondWith(fetch(req).catch(()=>new Response('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vizzabot offline</title><body style="background:#111914;color:#edf5ef;font:16px system-ui;padding:32px"><h1>Vizzabot</h1><p>Sem conexão. Conecte-se à internet e reabra o aplicativo.</p><a href="./" style="color:#5cdda0">Tentar novamente</a></body></html>',{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});
