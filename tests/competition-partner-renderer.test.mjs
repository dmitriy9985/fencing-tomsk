import assert from 'node:assert/strict';import {test} from 'node:test';import {createRequire} from 'node:module';const req=createRequire(import.meta.url),renderer=req('../js/competition-partners.js');const origin='https://fixture.invalid';const item=(name,logo_path,website_url)=>({partner:{id:1,name,logo_path,website_url,sort_order:0}});
test('official HIS STORY wordmark has one visible name, accessible whole-card link and image fallback',()=>{const html=renderer.render([item('HIS STORY','admin/logos/his-story.png','https://hisstorytomsk.ru/')],origin);assert.match(html,/<a href="https:\/\/hisstorytomsk\.ru\/" aria-label="HIS STORY"><img[^>]+alt="HIS STORY"/);assert.doesNotMatch(html,/<span>HIS STORY<\/span>/);assert.match(html,/partner-logos\/admin\/logos\/his-story\.png/);});
test('other partners and absent/invalid logo or unsafe URL retain visible fallback names',()=>{const other=renderer.render([item('Другой партнёр','admin/logos/other.png','https://example.org/')],origin);assert.match(other,/<img[^>]+alt=""[^>]*><span>Другой партнёр<\/span>/);assert.doesNotMatch(other,/aria-label=/);for(const [logo,url] of [['','https://hisstorytomsk.ru/'],['bad','https://hisstorytomsk.ru/'],['admin/logos/his-story.png','javascript:alert(1)'],['admin/logos/his-story.png','https://hisstorytomsk.ru/?token=secret']]){const html=renderer.render([item('HIS STORY',logo,url)],origin);assert.match(html,/<span>HIS STORY<\/span>/);assert.doesNotMatch(html,/aria-label=|href="javascript:|href="[^\"]*token=/);}});

test('explicit related event links merge once by partner ID, preserve order and hide empty or absent relations',()=>{
 const first=item('HIS STORY','admin/logos/his-story.png','https://hisstorytomsk.ru/');
 const second={partner:{id:2,name:'Другой партнёр',logo_path:'admin/logos/other.png',website_url:'https://example.org/',sort_order:2}};
 const markup=renderer.render(renderer.linksForEvents([{id:1,partners:[first]},null,{id:2,partners:[first,second]},{}]),origin);
 assert.equal((markup.match(/<li>/g)||[]).length,2);
 assert.equal((markup.match(/href="https:\/\/hisstorytomsk\.ru\/"/g)||[]).length,1);
 assert.ok(markup.indexOf('HIS STORY')<markup.indexOf('Другой партнёр'));
 assert.equal(renderer.render(renderer.linksForEvents([null,{}, {partners:[]}]),origin),'');
});
test('public queries retry once only for a missing partner relation; other errors are preserved',async()=>{
 const fields='event:competition_events(id'+renderer.relation+')',calls=[];
 const response={data:[{id:1}],error:null};
 assert.equal(await renderer.read(async q=>{calls.push(q);return calls.length===1?{error:{code:'PGRST200',message:'No relationship competition_event_partners'}}:response;},fields),response);
 assert.deepEqual(calls,[fields,'event:competition_events(id)']);
 const unauthorized={error:{code:'42501',message:'permission denied'}};
 let n=0;assert.equal(await renderer.read(async()=>{n++;return unauthorized},fields),unauthorized);
 assert.equal(n,1);
});
