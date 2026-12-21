import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../approved-runtime/',import.meta.url)),desktop=process.env.DESKTOP_MAIN_SOURCE||fileURLToPath(new URL('../../Desktop/',import.meta.url)),output=new URL('../outputs/desktop0130-qa/',import.meta.url);
await mkdir(output,{recursive:true});
const source=(await readFile(path.join(desktop,'app/conta-app.tsx'),'utf8')).replaceAll('\r\n','\n'),sourceHash=createHash('sha256').update(source).digest('hex');assert.equal(sourceHash,'51df3c7d5f0e419d0249aa54093f61b2d1746468072f2457333e702f928b763f');
const source916Blob='c1cbbbd3e4bfa43e9debc5481d56459cbb9231d6';
let desktopDetail;
if(process.env.DESKTOP_916_ROOT){
 const raw=(await readFile(path.join(process.env.DESKTOP_916_ROOT,'app/conta-app.tsx'),'utf8')).replaceAll('\r\n','\n');
 const hash=createHash('sha1').update('blob '+Buffer.byteLength(raw)+'\0').update(raw).digest('hex');
 assert.equal(hash,source916Blob,'Desktop916 source changed');
 const start=raw.indexOf('    const expenses=reportNumber(result.summary.expenses),workerExpense='),end=raw.indexOf('\n  };',start);
 assert(start>0&&end>start);
 desktopDetail=new Function('result','tr','reportNumber','reportHasUnknownCost','committedPeriod','openOtherExpenseSummary','openWorkerProfitSummary','setSummaryDetail',raw.slice(start,end));
}
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const server=createServer(async(req,res)=>{try{const pathname=new URL(req.url,'http://local').pathname,file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(path.relative(root,file).startsWith('..'))throw Error();res.setHeader('content-type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404).end();}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;const cases=[];const check=async(name,work)=>{try{await work();cases.push({name,passed:true});console.log('PASS '+name);}catch(error){cases.push({name,passed:false,error:error.stack});console.error('FAIL '+name+' '+error.stack);}};
const action=async(page,value)=>{await page.evaluate(value=>act(value),value);await page.waitForFunction(()=>!karnaPersistenceBusy());};
const fields=(page,values,form='#sheet-form')=>page.evaluate(({values,form})=>{for(const[key,value]of Object.entries(values)){const el=document.querySelector(form+' [name='+key+']');if(!el)throw Error('Missing '+key);el.value=String(value);}}, {values,form});
async function stored(page){return page.evaluate(async()=>{const{ShopDatabase}=await import('./database.js'),db=await new ShopDatabase().open();try{return JSON.stringify({shop:await db.get('snapshots','shop'),users:await db.all('users')});}finally{db.db.close();}});}
async function metric(page,key){const index=await page.evaluate(async key=>{const{reportDataset}=await import('./report-data.js');return reportDataset(S,{type:'overview',allTime:period==='all',from:dateFrom,to:dateTo}).metrics.findIndex(m=>m.key===key);},key);assert(index>=0);await page.locator('[data-action="site:feature:report-metric:'+index+'"]').click();await page.waitForFunction(()=>modal==='feature-report-metric');}
const components=page=>page.locator('[data-report-component]').evaluateAll(rows=>rows.map(row=>({key:row.dataset.reportComponent,known:row.dataset.valueKnown==='true',value:row.dataset.valueKnown==='true'?Number(row.dataset.value):null,label:row.querySelector('span').textContent})));
async function geometry(page,width,language){assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert(await page.locator('.sheet').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1;}));assert.equal(await page.locator('#phone').getAttribute('dir'),language==='ar'?'rtl':'ltr');if(language==='fr')assert(!/[\u0600-\u06ff]/.test(await page.locator('.sheet').innerText()),'Arabic system labels remain in French breakdown');}
async function fixture(language,width){const context=await browser.newContext({viewport:{width,height:851},serviceWorkers:'block',timezoneId:'UTC'}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 // Create the November sale with a real, internally consistent invoice snapshot.
 // The accounting date and original posting instant must survive every reload.
 await page.clock.setFixedTime(new Date('2026-11-23T10:00:00.000Z'));
 await page.goto('http://127.0.0.1:'+server.address().port+'/?lang='+language);await page.waitForFunction(()=>document.documentElement.dataset.runtimeState==='ready');await fields(page,{name:'Owner',shop:'Isolated shop',username:'owner',password:'1234'},'#site-auth-form');await action(page,'site:setup');await page.locator('.nav').waitFor();await action(page,'go:inventory');await action(page,'open:product');await fields(page,{name:'Tea',price:100,cost:40,qty:10,openingWarehouse:await page.evaluate(()=>S.warehouse)});await action(page,'save-product');await action(page,'new:sale');await action(page,'pos:add:'+await page.evaluate(()=>S.products[0].id));await action(page,'pos:checkout');
 assert.equal(await page.locator('#sheet-form [name=invoiceDate]').inputValue(),'2026-11-23');
 await action(page,'post-sale');
 assert.equal(await page.evaluate(()=>view),'invoice');
 const sale=await page.evaluate(()=>S.records.find(r=>r.kind==='sale'));
 assert.equal(sale.invoiceDateVersion,1);
 assert.equal(sale.date,'2026-11-23');
 assert.equal(sale.businessDate,sale.date);
 assert.equal(sale.time,'10:00');
 assert.equal(sale.occurredAt,'2026-11-23T10:00:00.000Z');
 assert.equal(sale.recordedAt,sale.occurredAt);
 assert.equal(sale.createdAt,sale.recordedAt);
 await page.evaluate(()=>{reportType='overview';period='all';});await action(page,'go:reports');return{context,page,errors};}
async function enrich(page,unknown=false){await page.evaluate(async unknown=>{const{ShopDatabase,validateState}=await import('./database.js'),{upgradeState}=await import('./upgrade-state.js'),{applyRecordEffect}=await import('./business-accounting.js'),{commandPayroll,materializePayroll}=await import('./payroll-domain.js'),{reconcileImportOpening}=await import('./import-domain.js');let state=structuredClone(S),sale=state.records.find(r=>r.kind==='sale');
 if(unknown){state.records=[sale];delete sale.profit;sale.costKnown=false;sale.lines[0].costAtSale=null;delete sale.lines[0].grossProfit;state.products[0].cost=999;delete state.products[0].openingCost;state.stockEvents=[];reconcileImportOpening(state);}
 else{let next=Math.max(...state.records.map(r=>r.id))+1;const add=record=>{applyRecordEffect(state,record,1);state.records.push(record);return record;},record=(kind,total,price,date='2026-11-23')=>({id:next++,kind,status:'posted',revision:0,number:'TEST-'+next,date,time:'11:00',occurredAt:date+'T11:00:00Z',title:'Literal source',warehouse:state.warehouse,account:state.accounts[0].id,total,paid:total,due:0,lines:[{product:state.products[0].id,name:'Tea',qty:1,price,lineTotal:total,...(kind==='sale'?{costAtSale:10}:{})}]});
 add(record('sale',50,50,'2026-10-15'));const purchase=add(record('purchase',30,30)),returned=record('return',3,30);returned.lines[0].qty=.1;returned.parentDocumentId=String(purchase.id);returned.returnParentKind='purchase';add(returned);const customerReturn=record('return',10,100);customerReturn.lines[0].qty=.1;customerReturn.lines[0].costAtSale=40;customerReturn.parentDocumentId=String(sale.id);customerReturn.returnParentKind='sale';add(customerReturn);
 add({id:next++,kind:'expense',status:'posted',revision:0,number:'EXP',date:'2026-11-23',time:'12:00',title:'Delivery',account:state.accounts[0].id,total:5,paid:5,due:0,lines:[]});
 const options={actor:{id:'owner',name:'Owner',role:'owner'},now:'2026-11-23T13:00:00Z'};state=(await commandPayroll(state,'employee.create',{name:'Worker',phone:'22001122',startDate:'2026-11-01',amount:100,intervalMonths:1,entitlement:'beginning'},options)).state;state=(await materializePayroll(state,{asOf:'2026-11-23',now:options.now})).state;state=(await commandPayroll(state,'employee-payment.post',{employeeId:state.employees[0].id,amount:20,direction:'withdraw',occurredAt:'2026-11-23',paymentMethod:state.accounts[0].id,note:'Wage'},options)).state;}
 upgradeState(state);validateState(state);const db=await new ShopDatabase().open();await db.load();await db.replace(state,await db.all('users'));db.db.close();},unknown);await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.runtimeState==='ready');await page.locator('.nav').waitFor();await page.evaluate(()=>{reportType='overview';period='custom';dateFrom='2026-11-01';dateTo='2026-11-30';});await action(page,'go:reports');}
try{browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
 for(const[language,width]of [['ar',360],['ar',393],['fr',360],['fr',393]]){
  await check(language+' '+width+' actual net-profit cost source and exact Desktop four-component payroll/return/period breakdown are read-only',async()=>{const{context,page,errors}=await fixture(language,width);try{const before=await stored(page);await metric(page,'netProfit');let rows=await components(page);assert.deepEqual(rows.map(r=>[r.key,r.value]),[['sales',100],['cost',-40],['expenses',0]]);assert.equal(await page.locator('[data-report-component=expenses] .amount>span:not(.currency)').textContent(),'0');assert.equal(await page.locator('[data-report-component=expenses]').getAttribute('data-value'),'0');await geometry(page,width,language);await page.locator('[data-action="site:feature:report-component:cost"]').click();await page.locator('[data-component-source=cost]').waitFor();assert.equal(await page.locator('[data-component-source=cost]').getAttribute('data-value'),'40');assert.equal(await page.locator('.sheet [data-action^="site:feature:report-document:"]').count(),1);await page.locator('[data-action="site:feature:report-component-back"]').click();assert.equal((await components(page)).length,3);await action(page,'close');assert.equal(await stored(page),before);
   await enrich(page);const immutable=await stored(page);
   const data=await page.evaluate(async()=>{const{reportDataset}=await import('./report-data.js');return reportDataset(S,{type:'overview',allTime:false,from:dateFrom,to:dateTo});});
   await metric(page,'ownerAvailable');rows=await components(page);
   const ownerProfit=data.metrics.find(m=>m.key==='ownerAvailable').value;
   // Desktop916 uses wage accrual, not cash settlement or reserve release, in
   // the owner profit. The vector is independent of Mobile's reported inputs.
   assert.deepEqual(rows.map(r=>[r.key,r.value]),[['sales',90],['cost',-36],['otherExpenses',-5],['workersAccrued',-100]]);
   assert.equal(ownerProfit,-51);
   assert.equal(rows.reduce((n,r)=>n+r.value,0),ownerProfit);
   assert.equal(await page.locator('[data-report-component=workersReserve]').count(),0);
   if(desktopDetail){
    const expected=desktopDetail({summary:{sales:90,salesCost:36,ordinaryExpenses:5,workersProfitExpense:100,ownerAvailableProfit:-51}},
     value=>value,value=>Number(value??0),()=>false,{from:'2026-11-01',to:'2026-11-30'},()=>{},()=>{},value=>value);
    assert.deepEqual(rows.map(r=>r.value),expected.rows.map(r=>r.value));
   }
   await geometry(page,width,language);const periodCaption=await page.locator('.sheet .notice').innerText();
   for(const key of ['cost','otherExpenses','workersAccrued']){const value=-(rows.find(r=>r.key===key).value);await page.locator('[data-action="site:feature:report-component:'+key+'"]').click();assert.equal(Number(await page.locator('[data-component-source='+key+']').getAttribute('data-value')),value);assert.equal(await page.locator('.sheet .notice').innerText(),periodCaption);assert.deepEqual(await page.evaluate(()=>({period,dateFrom,dateTo})),{period:'custom',dateFrom:'2026-11-01',dateTo:'2026-11-30'});await page.locator('[data-action="site:feature:report-component-back"]').click();}await page.screenshot({path:fileURLToPath(new URL('profit-breakdown-'+language+'-'+width+'.png',output))});assert.equal(await stored(page),immutable);assert.deepEqual(errors,[]);
  }finally{await context.close();}});
  await check(language+' '+width+' unknown cost stays null in visible component and source without any write',async()=>{const{context,page,errors}=await fixture(language,width);try{await enrich(page,true);const before=await stored(page);await metric(page,'netProfit');const row=(await components(page)).find(r=>r.key==='cost');assert.equal(row.known,false);assert.equal(row.value,null);await page.locator('[data-action="site:feature:report-component:cost"]').click();assert.equal(await page.locator('[data-component-source=cost]').getAttribute('data-value'),'');assert.equal(await page.locator('[data-component-source=cost] .metric-count').count(),1);await geometry(page,width,language);assert.equal(await stored(page),before);assert.deepEqual(errors,[]);}finally{await context.close();}});
 }
 for(const language of ['ar','fr'])await check(language+' reports permission and current popup gate block a forged component request',async()=>{const{context,page}=await fixture(language,360);try{await action(page,'close');const before=await stored(page);await action(page,'site:feature:report-component:cost');assert.equal(await page.locator('[data-component-source=cost]').count(),0);assert.equal(await stored(page),before);await page.evaluate(async()=>{const{ShopDatabase}=await import('./database.js'),db=await new ShopDatabase().open(),state=await db.load(),owner=(await db.all('users'))[0];await db.save(state,null,[{user:{...owner,id:'no-reports',username:'limited',role:'custom',capabilities:['pos.view']},expectedUser:null}]);db.db.close();});await action(page,'site:logout');await fields(page,{username:'limited',password:'1234'},'#site-auth-form');await action(page,'site:login');const saved=await stored(page);await action(page,'site:feature:report-component:cost');assert.equal(await page.locator('[data-component-source=cost]').count(),0);assert.equal(await stored(page),saved);}finally{await context.close();}});
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await mkdir(output,{recursive:true});const proof={historicalSourceCommit:'2327ccc83b3f76f7a30d13c0ca8d356c4cd7483b',historicalSourceHash:sourceHash,profitSourceCommit:'57b63c26b0e22bb476fb873f79c2f8c24dbf26e0',profitSourceBlob:source916Blob,verifiedDesktopSnippet:Boolean(desktopDetail),tests:cases.length,passed:cases.filter(c=>c.passed).length,cases};await writeFile(new URL('profit-breakdown-0130-ux.json',output),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof,null,2));assert(cases.every(c=>c.passed),'Profit source breakdown regressions remain');}
