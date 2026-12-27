/* Copy only a generated, crawler-ready canonical news URL. The query fallback
   remains readable by people; it cannot provide per-news HTTP metadata on Pages. */
(function (root) {
  "use strict";
  const origin = "https://fencing-tomsk.ru";
  function canonical(id,kind="news") {
    const value = String(id);
    return /^[1-9]\d*$/.test(value) ? `${origin}/${kind === "album" ? "gallery" : "news"}/${value}/` : null;
  }
  function description(value) {
    const chars = [...String(value ?? "").replace(/\s+/g, " ").trim()];
    return chars.length <= 170 ? chars.join("") : chars.slice(0,169).join("").replace(/\s+\S*$/, "") + "…";
  }
  function imageType(url) {
    try { return ({jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",avif:"image/avif"})[new URL(url,origin).pathname.split('.').at(-1).toLowerCase()] || ""; } catch { return ""; }
  }
  function normalizeImage(value) {
    try { const url=new URL(value,origin); return value && url.protocol==="https:"&&!url.username&&!url.password&&!url.search&&!url.hash?url.href:""; } catch {return "";}
  }
  function isReady(id,meta,expected={},kind="news") {
    const url=canonical(id,kind), image=normalizeImage(meta.image);
    return Boolean(url&&meta.canonical===url&&meta.url===url&&meta.type===(kind==="album"?"website":"article")&&meta.title?.trim()&&meta.description?.trim()&&image
      && (!expected.title||meta.title===expected.title)
      && (!expected.description||meta.description===expected.description)
      && (!expected.image||image===normalizeImage(expected.image)));
  }
  function expected(item) {
    const text=root.FFTOMarkdown?.plainText(item.summary||item.content||"");
    return {title:item.title,description:text!==undefined?description(text||item.title):undefined,image:item.image_url};
  }
  async function verifiedUrl(id, want={},kind="news") {
    const url=canonical(id,kind);
    if(!url) return null;
    try {
      const path=new URL(url).pathname;
      const response=await root.fetch(path,{cache:"no-store",credentials:"omit"});
      const resolved = new URL(response.url,root.location.origin);
      if(!response.ok||resolved.origin!==root.location.origin||resolved.pathname!==path||resolved.search) return null;
      const document=new root.DOMParser().parseFromString(await response.text(),"text/html");
      const og=key=>document.querySelector(`meta[property="og:${key}"]`)?.content||"";
      const meta={canonical:document.querySelector('link[rel="canonical"]')?.getAttribute('href'),url:og('url'),type:og('type'),title:og('title'),description:og('description'),image:og('image')};
      return isReady(id,meta,want,kind)?url:null;
    } catch {return null;}
  }
  function button(id,want={},notify=message=>root.alert(message),kind="news") {
    const el=root.document.createElement('button'); el.type='button'; el.className='button button-secondary button-small news-share-button';el.textContent='Ссылка для MAX';
    el.addEventListener('click',async()=>{el.disabled=true;el.textContent='Проверяем ссылку…';try{
      const fresh=typeof want==="function"?await want():want;
      const url=fresh?await verifiedUrl(id,fresh,kind):null;
      if(!url){notify('Постоянная страница с фотографией ещё не готова. Дождитесь очередной публикации сайта и повторите. Временную ссылку не отправляйте.');return;}
      try{await root.navigator.clipboard.writeText(url);notify('Постоянная ссылка скопирована. Можно отправить в MAX.');}catch{root.prompt('Скопируйте постоянную ссылку для MAX:',url);}
    }catch{notify('Не удалось проверить постоянную страницу. Повторите позже.');}finally{el.disabled=false;el.textContent='Ссылка для MAX';}});
    return el;
  }
  function albumExpected(item,cover,plain) {
    const text=plain ?? root.FFTOMarkdown?.plainText(item.description||"") ?? "";
    return {title:item.title,description:description(text||item.title+" — фотоальбом Федерации фехтования Томской области."),image:cover};
  }
  const album={canonical:id=>canonical(id,"album"),expected:albumExpected,
    isReady:(id,meta,want)=>isReady(id,meta,want,"album"),
    verifiedUrl:(id,want)=>verifiedUrl(id,want,"album"),
    button:(id,want,notify)=>button(id,want,notify,"album")};
  const api={canonical,description,imageType,isReady,expected,verifiedUrl,button,album};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else { root.FFTONewsShare=api; root.FFTOAlbumShare=album; }
})(typeof window!=="undefined"?window:globalThis);
