import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);let chromium;
for(const name of [process.env.PLAYWRIGHT_MODULE,'playwright',fileURLToPath(new URL('../../Contatools-source/node_modules/playwright',import.meta.url))].filter(Boolean)){try{({chromium}=require(name));break}catch{}}
if(!chromium)throw Error('Playwright is required for disposable signed-account checks');
const root=fileURLToPath(new URL('../approved-runtime/',import.meta.url));
const server=createServer(async(req,res)=>{try{const name=new URL(req.url,'http://local.invalid').pathname,filename=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(!filename.startsWith(root))throw Error('Invalid path');const extension=path.extname(filename);res.setHeader('Content-Type',extension==='.js'?'text/javascript':extension==='.css'?'text/css':extension==='.html'?'text/html':'application/octet-stream');res.end(await readFile(filename))}catch{res.writeHead(404).end()}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;const results=[];
const check=async(name,fn)=>{try{await fn();results.push({name,passed:true});console.log('PASS '+name)}catch(error){results.push({name,passed:false,error:error.message});console.error('FAIL '+name+': '+error.stack)}};
try{
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:process.env.PLAYWRIGHT_USE_BUNDLED==='1'?{}:{channel:'chrome'})});
 const origin='http://127.0.0.1:'+server.address().port;
 for(const language of ['ar','fr']){
  const context=await browser.newContext({viewport:{width:393,height:851},serviceWorkers:'block'}),page=await context.newPage();
  try{
   await page.goto(origin+'/?lang='+language);await page.waitForFunction(()=>document.documentElement.dataset.runtimeState==='ready');
   for(const [key,value]of Object.entries({name:'مالك',shop:'متجر معزول',username:'signed-owner',password:'1234'}))await page.locator('#site-auth-form [name='+key+']').fill(value);
   await page.locator('[data-action="site:setup"]').click();await page.locator('.nav').waitFor();await page.waitForFunction(()=>!karnaPersistenceBusy());
   let account;
   await check(language+' account creation accepts signed numeric opening and persists it',async()=>{
    await page.evaluate(async()=>{await act('go:accounts');await act('open:account')});assert.equal(await page.locator('#sheet-form [name=balance]').getAttribute('min'),null);assert.equal(await page.locator('#sheet-form [name=balance]').getAttribute('type'),'number');
    await page.locator('#sheet-form [name=name]').fill('مصرف الحساب');await page.locator('#sheet-form [name=balance]').fill('-100');await page.evaluate(()=>act('save-account'));
    account=await page.evaluate(()=>S.accounts.at(-1).id);
    const saved=await page.evaluate(async id=>{
     const {accountOpeningType}=await import('/account-opening.js');
     const a=S.accounts.find(a=>a.id===id);
     const rows=S.records.filter(r=>r.account===id);
     return {balance:a.balance,baseline:S.opening.accounts[id],opening:a.openingBalance,types:rows.map(accountOpeningType)};
    },account);
    assert.deepEqual(saved,{balance:-100,baseline:0,opening:-100,types:['opening-balance']});
    await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.runtimeState==='ready');assert.equal(await page.evaluate(id=>S.accounts.find(a=>a.id===id).balance,account),-100);
   });
   await check(language+' opening correction accepts signed target and keeps reason and historical baseline',async()=>{
    await page.evaluate(id=>act('site:feature:account-opening:'+id),account);assert.equal(await page.locator('#sheet-form [name=opening]').getAttribute('min'),null);
    await page.locator('#sheet-form [name=opening]').fill('-250');await page.locator('#sheet-form [name=reason]').fill('تصحيح البداية');await page.evaluate(()=>act('site:feature:account-opening-save'));
    const saved=await page.evaluate(async id=>{const {accountOpeningType}=await import('/account-opening.js');const a=S.accounts.find(a=>a.id===id),r=S.records.find(r=>r.openingAccountCorrection&&r.account===id);return {balance:a.balance,opening:a.openingBalance,type:accountOpeningType(r),total:r.total,paid:r.paid,before:r.openingBalanceBefore,after:r.openingBalanceAfter,note:r.note}},account);
    assert.deepEqual(saved,{balance:-250,opening:-250,type:'opening-balance-correction',total:150,paid:150,before:-100,after:-250,note:'تصحيح البداية'});
    await page.reload();await page.waitForFunction(()=>document.documentElement.dataset.runtimeState==='ready');assert.equal(await page.evaluate(id=>S.accounts.find(a=>a.id===id).balance,account),-250);
   });
   await check(language+' current balance correction is signed and leaves opening metadata intact',async()=>{
    await page.evaluate(id=>act('site:account-adjust:'+id),account);assert.equal(await page.locator('#sheet-form [name=balance]').getAttribute('min'),null);
    await page.locator('#sheet-form [name=balance]').fill('-400');await page.locator('#sheet-form [name=note]').fill('تسوية الرصيد');await page.evaluate(()=>act('site:post-account-adjust'));
    assert.deepEqual(await page.evaluate(id=>{const a=S.accounts.find(a=>a.id===id);return {balance:a.balance,opening:a.openingBalance,corrections:S.records.filter(r=>r.account===id&&!r.openingAccountInitial).map(r=>r.total).sort((a,b)=>a-b)}},account),{balance:-400,opening:-250,corrections:[150,150]});
   });
   await check(language+' signed corrections still require a reason and show translated feedback',async()=>{
    const before=await page.evaluate(()=>JSON.stringify(S));await page.evaluate(id=>act('site:account-adjust:'+id),account);await page.locator('#sheet-form [name=balance]').fill('-500');await page.evaluate(()=>act('site:post-account-adjust'));
    assert.equal(await page.evaluate(()=>JSON.stringify(S)),before);const error=await page.locator('#form-error').textContent();assert.match(error,language==='fr'?/Saisissez un solde valide et le motif de (?:la )?correction/:/أدخل رصيدًا صحيحًا وسبب التصحيح/);await page.evaluate(()=>act('close'));
   });
   await check(language+' opening corrections use a distinct audit trail and zeroing is reversible',async()=>{
    await page.evaluate(id=>act('site:feature:account-opening:'+id),account);
    await page.locator('#sheet-form [name=opening]').fill('0');
    await page.locator('#sheet-form [name=reason]').fill('تصفير القيمة الافتتاحية');
    await page.evaluate(()=>act('site:feature:account-opening-save'));
    const zeroed=await page.evaluate(id=>{
     const a=S.accounts.find(a=>a.id===id);
     const r=S.records.find(r=>r.account===id&&r.openingAccountCorrection&&r.openingBalanceAfter===0);
     return {balance:a.balance,opening:a.openingBalance,id:r.id,before:r.openingBalanceBefore,total:r.total};
    },account);
    assert.deepEqual(zeroed,{id:zeroed.id,balance:-150,opening:0,before:-250,total:250});
    await page.evaluate(id=>act('site:feature:account-opening:'+id),account);
    await page.locator(`.sheet-body [data-action="invoice:${zeroed.id}"]`).waitFor({timeout:8000});
    await page.evaluate(async id=>{await act('close');await act('invoice:'+id);},zeroed.id);
    const invoice=await page.locator('#content').textContent();
    await page.evaluate(async id=>{await act('void:'+id);await act('confirm-void');},zeroed.id);
    const restored=await page.evaluate(({account,id})=>{
     const a=S.accounts.find(a=>a.id===account);
     return {balance:a.balance,opening:a.openingBalance,voided:S.records.find(r=>r.id===id).voided};
    },{account,id:zeroed.id});
    assert.deepEqual(restored,{balance:-400,opening:-250,voided:true});
    assert.match(invoice,language==='fr'?/Correction du solde initial/i:/تصحيح رصيد البداية/);
    assert.doesNotMatch(invoice,language==='fr'?/Bon de dépôt|Dépôt enregistré/i:/سند إيداع|إيداع مسجل/);
   });
   await check(language+' financial history separates openings from ordinary deposits, withdrawals and expenses',async()=>{
    async function cash(kind,amount,note,name){
     await page.evaluate(async kind=>{await act('go:accounts');await act('open:'+kind);},kind);
     await page.locator('#sheet-form [name=account]').selectOption(String(account));
     await page.locator('#sheet-form [name=amount]').fill(String(amount));
     await page.locator('#sheet-form [name=note]').fill(note);
     if(name)await page.locator('#sheet-form [name=name]').fill(name);
     await page.evaluate(()=>act('post-cash'));
     return page.evaluate(note=>S.records.find(r=>r.note===note)?.id,note);
    }
    const deposit=await cash('deposit',25,'تصحيح رصيد البداية · حركة فعلية');
    const withdrawal=await cash('withdraw',10,'سحب فعلي منفصل');
    const expense=await cash('expense',8,'مصروف فعلي منفصل','نقل البضاعة');
    assert([deposit,withdrawal,expense].every(Number.isInteger));
    const data=await page.evaluate(async ({account,deposit,withdrawal,expense})=>{
     const {reportDataset}=await import('/report-data.js');
     const {accountOpeningType}=await import('/account-opening.js');
     const before=JSON.stringify(S);
     const accountRows=S.records.filter(r=>r.account===account);
     const openingIds=accountRows.filter(r=>accountOpeningType(r)&&!r.voided).map(r=>r.id);
     const keys=['financial','expenses','overview'];
     const byType=Object.fromEntries(keys.map(type=>[type,reportDataset(S,{type,accountId:account,allTime:true})]));
     const openingReport=reportDataset(S,{type:'financial',accountId:account,allTime:true,movementType:'opening-balance-correction'});
     const ordinary={deposit,withdrawal,expense};
     const ordinaryTypes=Object.fromEntries(Object.entries(ordinary).map(([k,id])=>[k,accountOpeningType(S.records.find(r=>r.id===id))??null]));
     return {openingIds,byType,openingReport,ordinaryTypes,unchanged:JSON.stringify(S)===before,balance:S.accounts.find(a=>a.id===account).balance};
    },{account,deposit,withdrawal,expense});
    assert.equal(data.balance,-393);
    assert.equal(data.unchanged,true);
    assert.deepEqual(data.ordinaryTypes,{deposit:null,withdrawal:null,expense:null});
    assert.deepEqual(data.byType.financial.rows.filter(r=>data.openingIds.some(id=>r.action==='invoice:'+id)).map(r=>r.kind),['opening-balance','opening-balance-correction']);
    assert.equal(data.openingReport.rows.length,1);
    assert.equal(data.openingReport.rows[0].kind,'opening-balance-correction');
    assert.equal(data.byType.financial.rows.at(-1).balance,-393,'Opening deltas affect the running balance once');
    const metrics=Object.fromEntries(data.byType.financial.metrics.map(m=>[m.key,m.value]));
    assert.deepEqual([metrics.businessIncoming,metrics.businessOutgoing,metrics.businessNet],[0,8,-8]);
    assert.deepEqual(data.byType.expenses.rows.map(r=>r.id),[expense]);
    assert.equal(data.byType.overview.metrics.find(m=>m.key==='expenses').value,8);
    await page.evaluate(async()=>{await act('go:accounts');period='all';await act('accounts-tab:adjustments');});
    await page.locator(`#content tr[data-action="invoice:${deposit}"]`).waitFor({timeout:8000});
    await page.locator(`#content tr[data-action="invoice:${withdrawal}"]`).waitFor({timeout:8000});
    for(const id of data.openingIds)assert.equal(await page.locator(`#content [data-action="invoice:${id}"]`).count(),0);
   });
   await check(language+' current business exchange preserves typed opening balances and ordinary cash effects',async()=>{
    const data=await page.evaluate(async account=>{
     const {createDesktopBusinessBackup}=await import('/desktop-backup-export.js');
     const {desktopToMobileState}=await import('/desktop-state-862.js');
     const {reportDataset}=await import('/report-data.js');
     const wrapper=createDesktopBusinessBackup(S);
     const c=wrapper.backup.collections;
     const name=S.accounts.find(a=>a.id===account).name;
     const exported=c.paymentAccounts.find(a=>a.name===name);
     const movements=c.financialMovements.filter(r=>r.paymentMethod===exported.id&&r.status==='posted'&&!r.isReversal);
     const restored=desktopToMobileState(wrapper);
     const imported=restored.accounts.find(a=>a.name===name);
     const after=reportDataset(restored,{type:'financial',accountId:imported.id,allTime:true});
     return {opening:exported.openingBalance,balance:exported.balance,importedOpening:imported.openingBalance,importedBalance:imported.balance,closing:after.rows.at(-1).balance,types:movements.map(({type,direction,amount,openingBalanceBefore,openingBalanceAfter,note})=>({type,direction,amount,openingBalanceBefore,openingBalanceAfter,note}))};
    },account);
    assert.deepEqual({opening:data.opening,balance:data.balance,importedOpening:data.importedOpening,importedBalance:data.importedBalance,closing:data.closing},{opening:-250,balance:-393,importedOpening:-250,importedBalance:-393,closing:-393});
    assert(data.types.some(r=>r.type==='opening-balance'&&r.direction==='out'&&r.amount===100));
    assert(data.types.some(r=>r.type==='opening-balance-correction'&&r.direction==='out'&&r.amount===150&&r.openingBalanceBefore===-100&&r.openingBalanceAfter===-250));
    assert(data.types.some(r=>r.type==='manual-deposit'&&r.amount===25&&r.note==='تصحيح رصيد البداية · حركة فعلية'));
    assert(data.types.some(r=>r.type==='manual-withdrawal'&&r.amount===10));
    assert(data.types.some(r=>r.type==='expense'&&r.amount===8));
    assert(!data.types.some(r=>r.note==='تصفير القيمة الافتتاحية'));
   });
   await check(language+' old phone snapshots keep their stored baseline and reclassify only marked opening corrections',async()=>{
    const history=await page.evaluate(async id=>{
     const {reportDataset}=await import('/report-data.js');
     const {accountOpeningType}=await import('/account-opening.js');
     const legacy=structuredClone(S);
     legacy.records=legacy.records.filter(r=>!r.openingAccountInitial||r.account!==id);
     legacy.opening.accounts[id]=-100;
     for(const row of legacy.records.filter(r=>r.openingAccountCorrection&&r.account===id)){
      row.kind=row.openingBalanceAfter>row.openingBalanceBefore?'deposit':'withdraw';
     }
     legacy.records.find(r=>r.account===id&&r.kind==='deposit'&&!r.openingAccountCorrection).title='تصحيح رصيد البداية';
     const before=JSON.stringify(legacy);
     const options={type:'financial',accountId:id,allTime:true};
     const correction=legacy.records.find(r=>r.account===id&&r.openingAccountCorrection&&!r.voided);
     const all=reportDataset(legacy,options);
     const deposits=reportDataset(legacy,{...options,movementType:'deposit'});
     const booked=all.rows.find(r=>r.action==='invoice:'+correction.id);
     return {openingType:accountOpeningType(correction),bookedType:booked.kind,closing:all.rows.at(-1).balance,depositCount:deposits.rows.length,unchanged:before===JSON.stringify(legacy)};
    },account);
    assert.deepEqual(history,{openingType:'opening-balance-correction',bookedType:'opening-balance-correction',closing:-393,depositCount:1,unchanged:true});
   });
   await check(language+' a positive opening raises only the opening and current balances',async()=>{
    await page.evaluate(async()=>{await act('go:accounts');await act('open:account');});
    await page.locator('#sheet-form [name=name]').fill('صندوق ثان');
    await page.locator('#sheet-form [name=balance]').fill('230');
    await page.evaluate(()=>act('save-account'));
    const opening=await page.evaluate(async()=>{
     const {reportDataset}=await import('/report-data.js');
     const account=S.accounts.at(-1);
     const {rows,metrics}=reportDataset(S,{type:'financial',accountId:account.id,allTime:true});
     const summary=Object.fromEntries(metrics.map(m=>[m.key,m.value]));
     return {balance:account.balance,basis:account.openingBalance,types:rows.map(r=>r.movementType),operating:summary.businessIncoming,change:summary.balanceNet};
    });
    assert.deepEqual(opening,{balance:230,basis:230,types:['opening-balance'],operating:0,change:230});
   });
   await check(language+' restore preview and replacement preserve negative accounts and owner credentials',async()=>{
    const backup=await page.evaluate(async()=>{const {ShopDatabase}=await import('/database.js');globalThis.signedAuditDb=await new ShopDatabase().open();return JSON.stringify({format:'alkarna-web-backup',schemaVersion:1,createdAt:new Date().toISOString(),state:await signedAuditDb.load(),users:await signedAuditDb.all('users')})});const previous=JSON.parse(backup),owner=previous.users[0];
    await page.evaluate(()=>act('site:restore'));await page.locator('.paste-backup summary').click();await page.locator('#backup-json').fill(backup);await page.evaluate(()=>act('site:review-import'));
    assert.equal(await page.evaluate(()=>modal),'site-import-review');await page.evaluate(()=>act('site:confirm-import'));
    const restored=await page.evaluate(async id=>{const saved=await signedAuditDb.load(),users=await signedAuditDb.all('users'),safety=await signedAuditDb.get('meta','safety-backup');return {account:saved.accounts.find(a=>a.id===id),opening:saved.opening.accounts[id],records:saved.records,users,safety:safety?.backup?.state?.accounts.find(a=>a.id===id).balance}},account);
    assert.deepEqual(restored.account,previous.state.accounts.find(a=>a.id===account));assert.equal(restored.opening,0);assert.deepEqual(restored.records,previous.state.records);assert.deepEqual(restored.users[0].password,owner.password);assert.equal(restored.users[0].id,owner.id);assert.equal(restored.safety,previous.state.accounts.find(a=>a.id===account).balance);
   });
  }finally{await context.close()}
 }
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
await mkdir('candidate-proof',{recursive:true});await writeFile('candidate-proof/signed-accounts-ux-proof.json',JSON.stringify({checks:results.length,results},null,2));
console.log(JSON.stringify({tests:results.length,passed:results.filter(row=>row.passed).length,failed:results.filter(row=>!row.passed)}));assert(results.every(row=>row.passed),'Signed-account browser regressions failed');
