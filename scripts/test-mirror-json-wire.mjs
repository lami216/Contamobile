import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const runtime=resolve(process.env.APPROVED_RUNTIME_DIR||resolve(dirname(fileURLToPath(import.meta.url)),'runtime'));
const load=name=>import(pathToFileURL(resolve(runtime,name)).href);
const {createDesktopBusinessBackup}=await load('desktop-backup-export.js');
const {upgradeState}=await load('upgrade-state.js');
const {validateState}=await load('database.js');
const createdAt='2026-12-22T18:00:00.000Z';
const fixture=()=>{const state={products:[],parties:[],accounts:[{id:1,code:'cash',name:'Fixture Cash',active:true,balance:40,openingBalance:40}],records:[],warehouses:['Main'],warehouse:'Main',opening:{accounts:{1:40},parties:{},stocks:{}},users:[],branding:'Original ledger',originId:'origin-regression',dayCutoff:'04:00'};upgradeState(state);return state};
const audit=(id,more={})=>({id,at:createdAt,user:'owner-id',userName:'Owner',action:'site:setup',...more});
const exportBackup=s=>createDesktopBusinessBackup(s,{createdAt}).backup;
test('first owner setup audit without entityId is pure canonical JSON',()=>{
 const s=fixture();s.auditEvents=[audit('setup')];
 assert.equal(validateState(s),true);
 const backup=exportBackup(s),row=backup.collections.auditEvents[0];
 assert.ok(!Object.hasOwn(row,'entityId'));
 assert.deepEqual(backup,JSON.parse(JSON.stringify(backup)),'server result must equal actual JSON transport without any undefined');
 assert.deepEqual(exportBackup(JSON.parse(JSON.stringify(s))),backup);
 assert.equal(s.auditEvents[0].entityId,undefined);assert.equal(Object.hasOwn(s.auditEvents[0],'entityId'),false);
});
test('valid, explicit null, imported and payroll IDs and zero/false/empty values are preserved',()=>{
 const s=fixture();
 s.auditEvents=[audit('explicit-null',{entityId:null}),audit('defined',{entityId:'known-id'}),audit('legacy',{desktop:{entityId:'legacy-id',retainedEvidence:'legacy'}}),audit('payroll',{action:'payroll.test',entityId:'payroll-id'}),audit('optional',{entityId:undefined,before:{count:0,enabled:false,blank:'',none:null,optional:undefined},after:{nested:[0,false,'',null]}})];
 const b=exportBackup(s),rows=Object.fromEntries(b.collections.auditEvents.map(x=>[x.id,x]));
 assert.equal(rows['explicit-null'].entityId,null);assert.equal(rows.defined.entityId,'known-id');assert.equal(rows.legacy.entityId,'legacy-id');assert.equal(rows.legacy.retainedEvidence,'legacy');assert.equal(rows.payroll.entityId,'payroll-id');
 assert.equal(Object.hasOwn(rows.optional,'entityId'),false);
 assert.deepEqual(rows.optional.before,{count:0,enabled:false,blank:'',none:null});assert.deepEqual(rows.optional.after,{nested:[0,false,'',null]});
 assert.deepEqual(b,JSON.parse(JSON.stringify(b)));
 assert.deepEqual(exportBackup(JSON.parse(JSON.stringify(s))),b);
 assert.equal(Object.hasOwn(s.auditEvents[4].before,'optional'),true,'exporter must never mutate persisted source');
});
test('non-JSON or sparse array data fails closed, not silently normalised to null',()=>{
 for(const invalid of [[undefined],Array(1),[Number.NaN],[Number.POSITIVE_INFINITY]]){
  const s=fixture();s.auditEvents=[audit('bad',{after:{evidence:invalid}})];assert.throws(()=>exportBackup(s),/backup JSON|Backup JSON/);
 }
});
