/* No Supabase client, storage, auth, or write paths. The two real public blocks
   are extracted from the same-origin static template and rendered by shared code. */
(async()=>{
  "use strict";
  const root=document.getElementById("home-preview-root");
  if(window.parent===window){root.textContent="Откройте предпросмотр из редактора главной.";return;}
  let ready=false,pending=null,fallbackCaption="",fallbackSource="";
  const announce=()=>window.parent.postMessage({type:"ffto-home-preview-ready",fallbackCaption,fallbackSource},location.origin);
  const report=()=>window.parent.postMessage({type:"ffto-home-preview-height",height:Math.ceil(root.getBoundingClientRect().height),overflow:[...root.querySelectorAll(".hero-text,h1,#about-text,#hero-subtitle,#hero-photo-caption")].some(el=>el.scrollWidth>el.clientWidth+1)},location.origin);
  const safe=value=>{try{const u=new URL(value,location.origin);return ["http:","https:","blob:"].includes(u.protocol)&&(!u.username&&!u.password)?u.href:"";}catch{return "";}};
  function draw(data){if(!ready){pending=data;return;}window.FFTOHomeContent.render(root,data,safe);report();requestAnimationFrame(report);}
  window.addEventListener("message",event=>{if(event.source!==window.parent||event.origin!==location.origin)return;if(event.data?.type==="ffto-home-preview-init"&&ready)announce();else if(event.data?.type==="ffto-home-preview"&&event.data.content&&typeof event.data.content==="object")draw(event.data.content);});
  // Block navigation (including Markdown links) in this visual comparison.
  document.addEventListener("click",event=>{if(event.target.closest("a"))event.preventDefault();});
  try{
    const response=await fetch("/index.html",{cache:"no-store",credentials:"same-origin"});if(!response.ok)throw Error("template unavailable");
    const doc=new DOMParser().parseFromString(await response.text(),"text/html");
    for(const selector of [".home-hero",".about-split"]){const node=doc.querySelector(selector);if(!node)throw Error("missing template");root.append(document.importNode(node,true));}
    fallbackCaption=root.querySelector("#hero-photo-caption")?.textContent||"";fallbackSource=root.querySelector("#hero-image")?.getAttribute("src")||"";ready=true;new ResizeObserver(report).observe(root);if(pending)draw(pending);announce();report();
  }catch{root.textContent="Предпросмотр временно недоступен. Сохранение без проверки заблокировано.";window.parent.postMessage({type:"ffto-home-preview-error"},location.origin);}
})();
