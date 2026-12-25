/* One renderer for the public home hero/about and its isolated admin preview. */
(function(){
  "use strict";
  function setText(root,selector,value){const el=root.querySelector(selector);if(el)el.textContent=value||"";}
  function title(root,value){const text=String(value||"").trim(), match=text.match(/^(.*?)\s+(в\s+Томске)$/i);setText(root,"#hero-title-primary",match?match[1]:text);setText(root,"#hero-title-secondary",match?match[2]:"");}
  function render(root,content,resolveUrl){
    setText(root,"#hero-kicker",content.hero_kicker);title(root,content.hero_title);
    root.querySelector("#hero-subtitle").innerHTML=window.FFTOMarkdown.inline(content.hero_subtitle);
    setText(root,"#about-title",content.about_title);root.querySelector("#about-text").innerHTML=window.FFTOMarkdown.render(content.about_text,{firstHeading:3});
    const image=root.querySelector("#hero-image"),caption=root.querySelector("#hero-photo-caption");if(!image)return;
    // Repeated render calls always use the original static fallback, never an earlier draft.
    const fallback=image.__fftoHomeFallback ||= {src:image.getAttribute("src"),srcset:image.getAttribute("srcset"),alt:image.alt,caption:caption?.textContent};
    const reset=()=>{image.onerror=null;if(fallback.src)image.setAttribute("src",fallback.src);else image.removeAttribute("src");if(fallback.srcset)image.setAttribute("srcset",fallback.srcset);else image.removeAttribute("srcset");image.alt=fallback.alt;if(caption)caption.textContent=fallback.caption||"";};
    const description=String(content.hero_image_alt||"").trim();
    const source=content.hero_image_url?.trim()?resolveUrl(content.hero_image_url):"";
    if(source){image.onerror=reset;image.removeAttribute("srcset");image.src=source;image.alt=description||"Главное изображение Федерации фехтования Томской области";if(caption)caption.textContent=description||"Фото федерации";}
    else{reset();if(!content.hero_image_url?.trim()&&description){image.alt=description;if(caption)caption.textContent=description;}}
  }
  window.FFTOHomeContent={render,title};
})();
