/* Lukychill · cosas compartidas por todas las páginas:
   1) Botón flotante "¿Tenés dudas?" con mini formulario de contacto (llega al Google Form "Consultas - Lukychill").
   2) Medición de visitas (Google Analytics y píxel de Meta): solo se activan si la persona acepta las cookies. */
(function(){
  'use strict';
  var GA_ID = 'G-0G12FMTX84';
  var META_PIXEL = '1249866514223902';

  var FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSdwqnwxtazSo2gX3Osrmec153HugQfeaCkZHfUoXNYrTL3XHQ/formResponse';
  var E = {motivo:1648442326, nombre:1215366356, mail:1371425894, mensaje:38499804};
  var MOTIVOS = ['Consulta','Soporte de mi sistema','Arrepentimiento de compra','Mis datos personales'];

  /* ---------- Medición ---------- */
  /* Eventos estándar de Meta. Los pasos de la compra también se mandan desde el servidor (API de Conversiones)
     con el mismo event_id, así Meta los cuenta una sola vez aunque el navegador bloquee el píxel.
     La compra (Purchase) la manda el servidor del cobro con el id de la venta: acá se pasa ese mismo id. */
  var META_EV={compra:'Purchase',inicio_pago:'InitiateCheckout',metodo_pago:'AddPaymentInfo',ver_producto:'ViewContent',diagnostico:'Lead',contacto:'Contact'};
  var META_SERVIDOR={ViewContent:1,InitiateCheckout:1,AddPaymentInfo:1};
  function cookie(n){var m=document.cookie.match(new RegExp('(?:^|; )'+n+'=([^;]*)'));return m?decodeURIComponent(m[1]):''}
  /* Clic en un anuncio (?fbclid=): si el píxel todavía no guardó _fbc, se guarda igual que lo hace él (90 días). */
  function fbc(){var c=cookie('_fbc');if(c)return c;try{var id=new URLSearchParams(location.search).get('fbclid');if(id&&/^[\w-]{1,400}$/.test(id)){c='fb.1.'+Date.now()+'.'+id;document.cookie='_fbc='+c+';path=/;max-age=7776000;SameSite=Lax;Secure';return c}}catch(e){}return ''}
  function track(ev, params, eventId){
    params=params||{};
    try{ if(window.gtag) window.gtag('event', ev, params); }catch(e){}
    if(!window.fbq) return; /* sin cookies aceptadas no hay píxel ni aviso al servidor */
    try{
      var nombre=META_EV[ev];
      if(!nombre){ window.fbq('trackCustom', ev, params); return; }
      var id=eventId||(ev+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10));
      window.fbq('track', nombre, params, {eventID:id});
      if(META_SERVIDOR[nombre]) fetch('/api/meta-evento',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},
        body:JSON.stringify({evento:nombre,id:id,url:location.href.split('#')[0].slice(0,500),valor:params.value,moneda:params.currency,contenido:params.content_ids,fbp:cookie('_fbp'),fbc:fbc()})}).catch(function(){});
    }catch(e){}
  }
  window.lkTrack = track;
  /* Para el cobro: si aceptó las cookies, el servidor guarda estos datos con el pedido y avisa la compra a Meta. */
  window.lkMedicion = function(){ return medicionCargada ? {medir:true,fbp:cookie('_fbp'),fbc:fbc()} : null; };
  /* Analytics y el píxel solo cargan si la persona acepta las cookies (se guarda la elección). */
  var CK='lk-cookies';
  function leerCk(){try{return localStorage.getItem(CK)}catch(e){return null}}
  function guardarCk(v){try{localStorage.setItem(CK,v)}catch(e){}}
  var medicionCargada=false;
  function cargarMedicion(){
    if(medicionCargada) return; medicionCargada=true;
    if(GA_ID){
      var s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(GA_ID);document.head.appendChild(s);
      window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments)};window.gtag('js',new Date());window.gtag('config',GA_ID,{anonymize_ip:true});
    }
    if(META_PIXEL){
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
      window.fbq('init',META_PIXEL);window.fbq('track','PageView');
    }
  }
  if(leerCk()==='si') cargarMedicion();

  var cssCk=''+
  '.lk-ck{position:fixed;left:16px;right:16px;bottom:16px;z-index:65;max-width:520px;margin:0 auto;background:var(--surface,#1a1a20);color:var(--ink,#f4f2ec);border:1px solid var(--line,#2c2c35);border-radius:18px;padding:16px 18px;font:400 .92rem/1.5 Inter,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.35)}'+
  '.lk-ck p{margin:0 0 12px}.lk-ck a{color:var(--accent,#ff6a2b)}'+
  '.lk-ck .b{display:flex;gap:8px;flex-wrap:wrap}'+
  '.lk-ck button{flex:1;min-width:120px;padding:11px 14px;border-radius:999px;font:700 .92rem Inter,sans-serif;cursor:pointer;border:1.5px solid var(--line,#2c2c35);background:transparent;color:var(--ink,#f4f2ec)}'+
  '.lk-ck button.si{background:var(--accent,#ff6a2b);border-color:var(--accent,#ff6a2b);color:var(--accent-ink,#14100c)}'+
  '@media (max-width:600px){.lk-ck{left:10px;right:10px;bottom:10px;padding:12px 14px;font-size:.8rem;line-height:1.4;border-radius:14px}.lk-ck p{margin:0 0 9px}.lk-ck button{min-width:0;padding:9px 10px;font-size:.84rem}}';
  function cartelCookies(){
    if(document.querySelector('.lk-ck')) return;
    var st=document.createElement('style');st.textContent=cssCk;document.head.appendChild(st);
    var d=document.createElement('div');d.className='lk-ck';d.setAttribute('role','dialog');d.setAttribute('aria-label','Cookies');
    d.innerHTML='<p>Uso cookies de Google Analytics y del píxel de Meta para saber cómo se usa la página y medir mis anuncios. Solo se activan si aceptás. <a href="privacidad.html#cookies">Más info</a></p>'+
      '<div class="b"><button type="button" class="no">Solo necesarias</button><button type="button" class="si">Aceptar</button></div>';
    document.body.appendChild(d);
    d.addEventListener('click',function(e){
      var b=e.target.closest('button');if(!b)return;
      var si=b.classList.contains('si');guardarCk(si?'si':'no');d.remove();try{window.dispatchEvent(new Event('scroll'))}catch(_){}
      if(si) cargarMedicion(); else if(medicionCargada) location.reload();
    });
  }
  window.lkCookies = cartelCookies;
  function initCk(){
    if(!leerCk()) cartelCookies();
    document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('[data-cookies]');if(a){e.preventDefault();cartelCookies()}});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initCk);else initCk();

  /* ---------- Contacto ---------- */
  var css = ''+
  '.lk-fab{position:fixed;right:16px;bottom:16px;z-index:60;display:inline-flex;align-items:center;gap:8px;padding:12px 18px;border-radius:999px;border:1px solid var(--line,#2c2c35);background:var(--surface,#1a1a20);color:var(--ink,#f4f2ec);font:600 .95rem Inter,system-ui,sans-serif;cursor:pointer;box-shadow:0 12px 32px rgba(0,0,0,.28);transition:transform .15s}'+
  '.lk-fab:hover{transform:translateY(-2px)}'+
  '.lk-fab svg{width:18px;height:18px;fill:none;stroke:var(--accent,#ff6a2b);stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}'+
  '@media (max-width:760px){.lk-fab{bottom:84px;padding:12px}.lk-fab span{display:none}}'+
  '.lk-ov{position:fixed;inset:0;z-index:70;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center;padding:16px}'+
  '@media (min-width:600px){.lk-ov{align-items:center}}'+
  '.lk-ov[hidden]{display:none}'+
  '.lk-box{position:relative;width:100%;max-width:440px;max-height:calc(100vh - 32px);overflow:auto;background:var(--surface,#1a1a20);color:var(--ink,#f4f2ec);border:1px solid var(--line,#2c2c35);border-radius:22px;padding:24px;font-family:Inter,system-ui,sans-serif;box-shadow:0 30px 80px rgba(0,0,0,.4)}'+
  '.lk-box h3{font:800 1.45rem/1.15 "Bricolage Grotesque",Inter,sans-serif;letter-spacing:-.02em;margin:0 0 6px}'+
  '.lk-box p{margin:0 0 16px;color:var(--muted,#a2a1ab);font-size:.95rem}'+
  '.lk-box label{display:block;font-weight:600;font-size:.88rem;margin:0 0 6px}'+
  '.lk-in{width:100%;padding:13px 14px;margin:0 0 12px;border:1.5px solid var(--line,#2c2c35);border-radius:12px;background:var(--bg2,#141418);color:var(--ink,#f4f2ec);font:inherit;font-size:1rem}'+
  '.lk-in:focus{outline:none;border-color:var(--accent,#ff6a2b)}'+
  'textarea.lk-in{min-height:110px;resize:vertical}'+
  '.lk-x{position:absolute;top:12px;right:12px;width:36px;height:36px;border-radius:50%;border:0;background:transparent;color:var(--muted,#a2a1ab);font-size:1.5rem;cursor:pointer}'+
  '.lk-send{width:100%;padding:14px;border:0;border-radius:999px;background:var(--accent,#ff6a2b);color:var(--accent-ink,#14100c);font:700 1rem Inter,sans-serif;cursor:pointer}'+
  '.lk-send:disabled{opacity:.5;cursor:wait}'+
  '.lk-err{color:var(--bad,#ff5d5d);font-size:.88rem;min-height:1.1em;margin:-4px 0 10px}'+
  '.lk-ok{text-align:center;padding:10px 0}'+
  '.lk-ok .ic{width:56px;height:56px;border-radius:50%;margin:0 auto 14px;display:grid;place-items:center;background:color-mix(in srgb,var(--good,#35d07f) 16%,transparent)}'+
  '.lk-ok svg{width:26px;height:26px;fill:none;stroke:var(--good,#35d07f);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}'+
  '.lk-code{display:inline-block;font:700 1.05rem ui-monospace,monospace;letter-spacing:.04em;background:var(--bg2,#141418);border:1px dashed var(--line,#2c2c35);border-radius:10px;padding:8px 14px;margin:0 0 14px}';

  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  function code(pre){var d=new Date(),p=function(n){return(n<10?'0':'')+n};return (typeof pre==='string'?pre:'ARR')+'-'+d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+'-'+Math.random().toString(36).slice(2,6).toUpperCase()}

  function send(motivo,nombre,mail,mensaje){
    var b=new URLSearchParams();
    b.append('entry.'+E.motivo,motivo);b.append('entry.'+E.nombre,nombre);b.append('entry.'+E.mail,mail);b.append('entry.'+E.mensaje,mensaje);
    return fetch(FORM,{method:'POST',mode:'no-cors',body:b});
  }
  window.lkEnviarContacto = send;

  function init(){
    if(document.body.hasAttribute('data-sin-contacto')) return;
    var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
    var fab=document.createElement('button');fab.type='button';fab.className='lk-fab';fab.setAttribute('aria-label','¿Tenés dudas? Escribime');
    fab.innerHTML='<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg><span>¿Tenés dudas?</span>';
    var ov=document.createElement('div');ov.className='lk-ov';ov.hidden=true;ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-labelledby','lk-t');
    document.body.appendChild(fab);document.body.appendChild(ov);

    function form(motivo){
      ov.innerHTML='<div class="lk-box"><button type="button" class="lk-x" aria-label="Cerrar">×</button>'+
        '<h3 id="lk-t">¿Tenés dudas?</h3><p>Escribime y te respondo por mail, normalmente en el día.</p>'+
        '<form novalidate><label for="lk-m">Motivo</label><select class="lk-in" id="lk-m">'+MOTIVOS.map(function(m){return '<option'+(m===motivo?' selected':'')+'>'+esc(m)+'</option>'}).join('')+'</select>'+
        '<label for="lk-n">Tu nombre</label><input class="lk-in" id="lk-n" autocomplete="name" maxlength="80">'+
        '<label for="lk-e">Tu mail</label><input class="lk-in" id="lk-e" type="email" autocomplete="email" maxlength="120">'+
        '<label for="lk-q">Tu consulta</label><textarea class="lk-in" id="lk-q" maxlength="2000" placeholder="Contame en qué te puedo ayudar"></textarea>'+
        '<input type="text" name="sitio_web" id="lk-hp" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">'+
'<div class="lk-err" role="alert"></div><button class="lk-send" type="submit">Enviar</button></form></div>';
      var f=ov.querySelector('form');
      f.addEventListener('submit',function(e){
        e.preventDefault();
        var m=ov.querySelector('#lk-m').value,n=ov.querySelector('#lk-n').value.trim(),em=ov.querySelector('#lk-e').value.trim(),q=ov.querySelector('#lk-q').value.trim(),er=ov.querySelector('.lk-err');
        if(!n){er.textContent='Decime tu nombre.';return}
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)){er.textContent='Revisá tu mail, así te puedo responder.';return}
        if(q.length<3){er.textContent='Escribí tu consulta.';return}
var hp=ov.querySelector('#lk-hp');if(hp&&hp.value){ov.querySelector('.lk-box').innerHTML='<div class="lk-ok"><h3 id="lk-t">¡Recibido!</h3></div>';return}
try{var last=+localStorage.getItem('lk-contacto-t')||0;if(Date.now()-last<60000){er.textContent='Ya recibí tu mensaje. Esperá un minuto para mandar otro.';return}localStorage.setItem('lk-contacto-t',Date.now())}catch(_){}
        var bt=ov.querySelector('.lk-send');bt.disabled=true;bt.textContent='Enviando…';
        send(m,n,em,q).then(function(){
          track('contacto',{motivo:m});
          ov.querySelector('.lk-box').innerHTML='<button type="button" class="lk-x" aria-label="Cerrar">×</button><div class="lk-ok"><div class="ic"><svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg></div><h3 id="lk-t">¡Recibido!</h3><p>Te respondo a '+esc(em)+' lo antes posible.</p></div>';
        }).catch(function(){bt.disabled=false;bt.textContent='Enviar';er.textContent='No se pudo enviar. Revisá tu conexión y probá de nuevo.'});
      });
    }
    function open(motivo){form(motivo||'Consulta');ov.hidden=false;document.documentElement.style.overflow='hidden';setTimeout(function(){var i=ov.querySelector('#lk-n');i&&i.focus()},50)}
    function close(){ov.hidden=true;document.documentElement.style.overflow=''}
    window.lkContacto = open;
    fab.addEventListener('click',function(){open()});
    ov.addEventListener('click',function(e){if(e.target===ov||e.target.closest('.lk-x'))close()});
    document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!ov.hidden)close()});
    document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('[data-contacto]');if(a){e.preventDefault();open(a.getAttribute('data-contacto'))}});
    if(location.hash==='#contacto')open();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();

  /* Planes: iguala el alto de la descripción de cada tarjeta para que los precios (Mercado Pago y PayPal)
     queden a la misma altura en todas las tarjetas de una misma fila. En celular (una columna) no hace nada. */
  function alinearPlanes(){
    document.querySelectorAll('.plans').forEach(function(g){
      var ds=[].slice.call(g.querySelectorAll('.plan > h3 + .for'));
      ds.forEach(function(d){d.style.minHeight=''});
      var filas={};
      ds.forEach(function(d){var c=d.closest('.plan');if(!c||!c.offsetParent)return;var t=Math.round(c.getBoundingClientRect().top);(filas[t]=filas[t]||[]).push(d)});
      Object.keys(filas).forEach(function(t){var f=filas[t];if(f.length<2)return;var m=0;f.forEach(function(d){m=Math.max(m,d.getBoundingClientRect().height)});f.forEach(function(d){d.style.minHeight=m+'px'})});
    });
  }
  var tAl;function alinearLuego(){clearTimeout(tAl);tAl=setTimeout(alinearPlanes,60)}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',alinearPlanes);else alinearPlanes();
  window.addEventListener('resize',alinearLuego);
  window.addEventListener('load',alinearPlanes);
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(alinearPlanes);

  /* Código de trámite para los botones de arrepentimiento y de baja (arrepentimiento.html y baja.html). */
  window.lkCodigoArrepentimiento = function(){return code('ARR')};
  window.lkCodigoTramite = code;
})();
