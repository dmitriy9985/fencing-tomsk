/* Fixture only: no credentials, no outbound calls, no production endpoints. */
(()=>{
 const admin="00000000-0000-4000-8000-000000000001";
 window.SUPABASE_CONFIG={url:location.origin,anonKey:"synthetic-local-fixture-only"};
 const response=async(url,options)=>{const r=await fetch(url,options);return r.json();};
 function from(table){
  const filters=[],orders=[];let start=0,end=Infinity,single=false;
  const q={select(){return q;},or(){return q;},order(k,opts){orders.push([k,opts||{}]);return q;},eq(k,v){filters.push(x=>String(x[k])===String(v));return q;},in(k,vs){filters.push(x=>vs.map(String).includes(String(x[k])));return q;},range(a,b){start=a;end=b+1;return q;},limit(n){end=n;return q;},single(){single=true;return q;},maybeSingle(){single=true;return q;},
   then(resolve,reject){return response("/api/fixture?table="+encodeURIComponent(table)).then(r=>{
    if(r.error)return r;const a=r.data.filter(x=>filters.every(f=>f(x))).sort((x,y)=>{
     for(const [k,o] of orders){const l=x[k],r=y[k];if(l==null&&r!=null)return o.nullsFirst===false?1:-1;if(r==null&&l!=null)return o.nullsFirst===false?-1:1;if(l!==r)return (l<r?-1:1)*(o.ascending===false?-1:1);}return 0;
    }).slice(start,end);return{data:single?a[0]||null:a,error:null};
   }).then(resolve,reject);},
   update(){throw Error("Только защищённый RPC стенда");},insert(){throw Error("Только защищённый RPC стенда");},delete(){throw Error("Только защищённый RPC стенда");}
  };return q;
 }
 window.supabase={createClient:()=>({
  auth:{getSession:async()=>({data:{session:{user:{id:admin,email:"локальный-стенд"}}}}),signInWithPassword:async()=>({error:{message:"Вход отключён"}}),signOut:async()=>({})},
  from,rpc:(name,args)=>response("/api/rpc",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,args})}),
  storage:{from(bucket){
   const endpoint=(path,search)=>"/api/storage?"+new URLSearchParams({bucket,path,...(search==null?{}:{search})});
   return {upload:(path,data,opts)=>response(endpoint(path),{method:"POST",headers:{"Content-Type":opts.contentType},body:data}),
    list:(dir,{search}={})=>response(endpoint(dir,search)),
    getPublicUrl:path=>({data:{publicUrl:bucket==="news-images"?"https://fixture-project.supabase.co/storage/v1/object/public/news-images/"+path:location.origin+"/fixture-media?"+new URLSearchParams({bucket,path})}}),
    remove:async()=>({error:{message:"Удаление физических файлов в стенде отключено"}})};
  }}
 })};
})();
