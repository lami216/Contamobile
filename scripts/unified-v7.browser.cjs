const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict'),p=require('node:path');
const {chromium}=require('playwright');
const server=http.createServer((req,res)=>{
 const name=req.url.slice(1)||'index.html';
 if(!/^[\w./-]+$/.test(name)||name.includes('..')){res.writeHead(400);return res.end()}
 const file='approved-runtime/'+name, asset='approved-android/app/src/main/assets/approved/'+name;
 const filename=fs.existsSync(file)?file:asset;
 if(!fs.existsSync(filename)){res.writeHead(404);return res.end()}
 const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.ttf':'font/ttf','.webmanifest':'application/manifest+json'};
 res.writeHead(200,{'Content-Type':mime[p.extname(file)]||'application/octet-stream'});
 let bytes=fs.readFileSync(filename);
 if(name==='index.html')bytes=bytes.toString().replace('<script src="engine.js">','<script src="native-adapter.js"></script><script src="engine.js">');
 if(name==='app.js')bytes=bytes.toString().replace("if('serviceWorker' in navigator)",'if(false)');
 res.end(bytes);
});
(async()=>{
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_EXE||undefined});
 const errors=[],events=[],page=await browser.newPage({viewport:{width:375,height:812}});
 page.setDefaultTimeout(5000);
 page.on('pageerror',error=>{errors.push(error.message);console.log('pageerror',error.message)});
 page.on('dialog',async d=>d.accept());
 await page.exposeFunction('saveEvents',data=>events.push(...data));
 await page.addInitScript(()=>{
  const result=(id,data)=>setTimeout(()=>window.__nativeResult(id,data),5);
  const valid={valid:true,deviceId:'phone-123',license:{customerName:'Owner',storeName:'Shop',type:'permanent'}};
  window.NativeHost={activationStatus:id=>result(id,{valid:false,deviceId:'phone-123',code:'LICENSE_REQUIRED'}),
   activationContinue(){location.href='/index.html'},v7Entry(offline){location.href='/activation.html'+(offline?'#offline':'')},v7Trial:()=>false,installActivation(id,content){result(id,content==='signed-test'?valid:{error:'Invalid'})},
   v7Configured:()=>true,licenseAllowed:()=>true,language(){},theme(){},accountingReset:id=>result(id,{}),ownerRecovery:id=>result(id,{}),cloudBackup:id=>result(id,{}),deviceLifecycle:id=>result(id,{}),
   unified(id,action,body){
    window.commands??=[];window.commands.push(action);
    if(action==='confirm-local')return result(id,JSON.parse(body).accept?{needsOwner:true,name:'Shop'}:{declined:true});
    const data=JSON.parse(body);
    if(action==='login'){
      if(data.username==='waiting'){
        window.attempts=(window.attempts||0)+1;
        return result(id,window.attempts>1?{opened:true}:{pending:true,deviceId:'phone-123'});
      }
      return result(id,data.username==='pending'?{pending:true,deviceId:'phone-123'}:data.username==='cloud'?{opened:true}:{confirmLocal:'test-request',name:'Shop'});
    }
    if(action==='inspect')return result(id,{proposal:{shopId:'shop-1',name:'Shop'}});
    if(action==='accept')return result(id,data);
    if(action==='sync'){saveEvents(data.events);return result(id,{accepted:data.events.map(e=>e.id)})}
    result(id,{});
   }
  };
  if(location.pathname==='/index.html')NativeHost.activationStatus=id=>result(id,valid);
 });
 const fill=(name,value)=>page.locator(name).first().fill(value);
 const click=sel=>page.locator(sel).first().click();
 const login=async(username,password='')=>{await fill('#site-auth-form [name=username]',username);await fill('#site-auth-form [name=password]',password);await click('#v7-submit')};
 const photo=async name=>process.env.V7_PHOTOS&&page.screenshot({path:name+'.png'});
 try{
 await page.setViewportSize({width:320,height:568});
 await page.goto(base+'/activation.html');await page.waitForSelector('#site-auth-form');await photo('first');
 await login('0000');await page.waitForSelector('#manual-activation');
 assert(!await page.evaluate(()=>window.commands));
 await page.locator('#remote-consent').check();
 await page.locator('#manual-activation details summary').click();await fill('textarea','bad');await click('#install-text');
 await page.waitForFunction(()=>document.getElementById('status').textContent==='Invalid');
 assert(await page.locator('#continue').isHidden());await fill('textarea','signed-test');await click('#install-text');await page.waitForSelector('#continue');await photo('offline');
 await click('#v7-back');await login('pending','password');await page.waitForFunction(()=>document.getElementById('v7-status').textContent.includes('phone-123'));
 await login('cloud','password');await page.waitForFunction(()=>document.getElementById('v7-status').textContent.includes('السحابية'));
 assert(await page.locator('#v7-receive').isVisible());
 assert(!(await page.locator('#v7-hint').innerText()).includes('تجريبية'));
 await login('waiting','s3cret-synthetic');
 await page.waitForFunction(()=>document.getElementById('v7-status').textContent.includes('phone-123'));
 assert.equal(await page.locator('#site-auth-form [name=password]').inputValue(),'');
 assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('s3cret-synthetic')),false);
 await page.waitForFunction(()=>document.getElementById('v7-status').textContent.includes('السحابية'),null,{timeout:18000});
 assert.equal(await page.evaluate(()=>window.attempts),2);
 await page.reload();await page.waitForSelector('#site-auth-form');
 assert.equal(await page.locator('#site-auth-form [name=username]').inputValue(),'waiting');
 assert.equal(await page.locator('#site-auth-form [name=password]').inputValue(),'');
 await login('pending','password');
 await click('#v7-cancel');
 assert.equal(await page.locator('#v7-status').innerText(),'');
 await click('#v7-auth [data-language=fr]');
 await page.waitForSelector('html[lang=fr] #site-auth-form');
 assert.equal(await page.locator('html').getAttribute('dir'),'ltr');
 assert(await page.locator('#v7-receive').isVisible());
 await login('pending','password');
 await page.waitForFunction(()=>document.getElementById('v7-status').textContent.includes('phone-123'));
 assert.equal(await page.locator('#site-auth-form [name=password]').inputValue(),'');
 await login('cloud','password');
 await page.waitForFunction(()=>document.getElementById('v7-status').textContent.includes('caisse en ligne'));
 await click('#v7-auth [data-language=ar]');
 await page.waitForSelector('html[lang=ar] #site-auth-form');
 console.log('local gate, Arabic and French pending and cloud routing OK (mocked NativeHost)');
 await page.setViewportSize({width:375,height:812});
 await login('mirror','password');await page.waitForURL(base+'/index.html');await page.waitForSelector('#site-auth-form');
 await fill('[name=username]','seller');await fill('[name=password]','test-password');await click('[data-action="site:setup"]');await page.waitForSelector('.app-head');
 await page.waitForFunction(()=>window.ContaMirror?.shopId==='shop-1');
 const act=async action=>{await page.evaluate(action=>globalThis.act(action),action);await page.waitForTimeout(120)};
 const state=()=>page.evaluate(()=>({records:S.records,accounts:S.accounts,parties:S.parties,products:S.products,cart,view,modal}));
 const field=async(n,v)=>fill('#sheet-form [name="'+n+'"]',String(v));
 await page.evaluate(()=>Object.defineProperty(navigator,'onLine',{configurable:true,value:false}));
 await act('go:inventory');await act('open:product');await field('name','اختبار حليب');
 await field('packSize',20);await field('wholesale',9);await field('boxCost',160);await field('price',10);
 assert.equal(await page.locator('[name=cost]').first().inputValue(),'8');assert.equal(await page.locator('[name=boxPrice]').first().inputValue(),'200');
 await field('openBoxes',4);await field('qty',2);await photo('product');
 await act('save-product');
 let s=await state(),prod=s.products.at(-1);assert.equal(prod.qty,82);
 const id=prod.id;
 await act('new:sale');await act('pos:add:'+id);await click('[data-action="pos:mode:wholesale"]');await page.waitForTimeout(120);assert.equal((await state()).cart[0].price,9);await act('pos:mode:retail');await act('pos:line:'+id);
 for (const units of [19,20,21,24,84]){
  await field('v7boxes',0); await field('v7loose',units); await field('v7rate',200);
  assert.equal(await page.locator('[name=quantity]').first().inputValue(),String(units));
  assert.equal(await page.locator('#sheet-form [name=price]').first().inputValue(),'10');
 }
 console.log('price-basis boundary 19,20,21,24,84 OK');
 await field('v7boxes',1);await field('v7loose',2);await field('v7rate',200);await photo('line');
 assert.equal(await page.locator('[name=v7basis]').inputValue(),'carton');await act('pos:save-line');s=await state();assert.equal(s.cart[0].qty,22);assert.equal(s.cart[0].price,10);
 await act('pos:checkout');await click('[data-v7-add]');
 const second=page.locator('[data-v7-method="1"]');
 assert.equal(await second.inputValue(),'');
 const first=await page.locator('[data-v7-method="0"]').inputValue();assert(first);
 assert.equal(await second.locator('option[value="'+first+'"]').count(),0);
 await fill('[data-v7-amount="0"]','120');assert.equal(await page.locator('[data-v7-amount="1"]').inputValue(),'100');
 await second.selectOption('debt');await photo('payment');await act('post-sale');
 s=await state();assert.equal(s.records.filter(x=>x.kind==='sale').length,0);
 await act('pos:party');await act('pos:new-party');await field('name','عميل تجريبي');await act('pos:save-party');await act('post-sale');
 s=await state();const sale=s.records.find(x=>x.kind==='sale');
 console.log('sold',sale?.total,sale?.paid,sale?.due,sale?.profit,s.products.at(-1).qty);
 assert(sale);assert.equal(sale.total,220);assert.equal(sale.paid,120);assert.equal(sale.due,100);assert.equal(sale.profit,44);
 assert.equal(s.products.at(-1).qty,60);
 assert.equal(s.accounts.find(a=>String(a.id)===first).balance,120);assert.equal(s.parties.at(-1).balance,100);
 assert.equal(events.some(e=>e.kind==='sale'),false);
 await page.evaluate(()=>{delete navigator.onLine;window.dispatchEvent(new Event('online'))});await page.waitForTimeout(600);console.log('mirror',events.length);
 assert(events.some(e=>e.kind==='sale'&&e.total===220&&e.due===100));
 console.log('carton, split, balance, mirror OK');
 await act("source:"+sale.id);await act("pos:line:"+id);await field("v7loose",3);await act("pos:save-line");
 await act("pos:checkout");await act("post-sale");s=await state();
 const updated=s.records.find(r=>r.id===sale.id);
 assert.equal(updated.total,230);assert.equal(updated.due,110);assert.equal(s.products.at(-1).qty,59);
 await act("void:"+sale.id);await act("confirm-void");s=await state();
 assert.equal(s.records.find(r=>r.id===sale.id).voided,true);assert.equal(s.products.at(-1).qty,82);assert.equal(s.accounts.find(a=>String(a.id)===first).balance,0);assert.equal(s.parties.at(-1).balance,0);
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));await page.waitForTimeout(600);
 assert(events.some(e=>e.kind==='sale'&&e.action==='void'));assert(events.some(e=>e.kind==='sale'&&e.action==='update'&&e.total===230));
 console.log('wholesale, edit, cancellation, mirror delta OK');

 await act('go:reports'); await act('report:performance');
 const months=page.locator('.v7-months button');assert.equal(await months.count(),12);
 const year=Number((await page.locator('.v7-head b').first().innerText()).slice(-4));
 await click('[data-action="site:feature:report-v7-year:1"]');
 assert.equal(Number((await page.locator('.v7-head b').first().innerText()).slice(-4)),year+1);
 await months.nth(4).click();assert.equal(await months.nth(4).getAttribute('aria-pressed'),'true');
 await act('report:changes');const journal=await page.locator('.v7-panel').first().innerText();assert(journal.includes('تعديل'));assert(journal.includes('إلغاء'));assert(!journal.includes('تسجيل بتاريخ مختلف'));
 console.log('reports OK');
 await act('new:purchase');await act('pos:add:'+id);await act('pos:line:'+id);
 await field('v7boxes',2);await field('v7loose',4);await field('v7rate',160);await act('pos:save-line');s=await state();assert.equal(s.cart[0].qty,44);assert.equal(s.cart[0].price,8);
 await act('pos:checkout');await click('[data-v7-add]');await fill('[data-v7-amount="0"]','120');await second.selectOption('debt');
 await act('pos:party');await act('pos:new-party');await field('name','مورد تجريبي');await act('pos:save-party');await act('post-sale');
 s=await state(); const purchase=s.records.find(r=>r.kind==='purchase');
 assert.equal(purchase.total,352);assert.equal(purchase.paid,120);assert.equal(purchase.due,232);assert.equal(s.products.at(-1).qty,126);
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));await page.waitForTimeout(600);assert(events.some(e=>e.kind==='purchase'&&e.total===352));
 console.log('split purchase OK');
 assert.deepEqual(errors,[]);
 
 assert(events.some(evt=>evt.kind==='sale'&&evt.lines[0].boxes===1&&evt.lines[0].pieces===2&&evt.tenders[1].amount===100));
 
 }catch(e){console.log((await page.locator('body').innerText()).slice(0,600));await photo('failed');throw e}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
