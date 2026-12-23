import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,existsSync,mkdirSync,copyFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const app='mr.alkarna.mobile.approved',versionCode=43,versionName='1.0.42';
const signer='a696960cb0e62dc311287331500a2a0b459bff8a0188c8d9ab55edbdaddd1fd2';
const apk='alkarna-1.0.42-v43.apk',testApk='app-release-androidTest.apk';
const expectedKeys=['native','upgrade-v27','upgrade-v39','upgrade-v40','upgrade-v41','upgrade-v42'];
const expectedFiles=[apk,testApk,'baseline-v27.apk','baseline-v39.apk','baseline-v40.apk','baseline-v41.apk','baseline-v42.apk','jvm-summary.json'];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const readJson=file=>JSON.parse(readFileSync(file,'utf8'));
const positiveInt=value=>Number.isSafeInteger(value)&&value>=1;
const signerAndApp=value=>value.applicationId===app&&value.versionCode===versionCode&&value.versionName===versionName&&value.signingCertificateSha256===signer;

export function checkInputs(inputs,{head,runId,runAttempt}){
 assert(/^[a-f0-9]{40}$/.test(head)&&typeof runId==='string'&&/^\d+$/.test(runId)&&positiveInt(runAttempt),'Expected actual GitHub run identity');
 assert(inputs.schema==='alkarna-release43-signed-inputs-v1'&&signerAndApp(inputs),'Signed input identity differs');
 assert(inputs.sourceHead===head&&inputs.runId===runId&&positiveInt(inputs.buildAttempt)&&inputs.buildAttempt<=runAttempt,'Signed build run identity differs');
 assert.deepEqual(Object.keys(inputs.files).sort(),[...expectedFiles].sort(),'Signed input file set differs');
 for(const value of Object.values(inputs.files))assert(/^[a-f0-9]{64}$/.test(value),'Malformed signed input digest');
 assert.equal(inputs.files['baseline-v41.apk'],'0d49b0e16ccfe5e19bc72ea15c533556e845a340fbbc13c348ba8e8079b2991a','Original released v41 differs');
 assert.equal(inputs.files['baseline-v42.apk'],'4924212e1482a2235b441e4a57ca3c632b7f7eced20e999033e6111e00d8aa00','Original released v42 differs');
}
export function validatePackageFiles(inputs,root){
 for(const name of expectedFiles)assert.equal(digest(readFileSync(path.join(root,name))),inputs.files[name],`Signed input bytes differ: ${name}`);
}
export function selectProofs(inputs,identity,artifacts){
 checkInputs(inputs,identity);
 const buckets=new Map(expectedKeys.map(key=>[key,new Map()]));
 for(const item of artifacts){
  const match=/^release43-v43-(native|upgrade-v(?:27|39|40|41|42))-proof-attempt-([1-9]\d*)$/.exec(item.name);
  assert(match,`Unexpected proof artifact: ${item.name}`);
  const attempt=Number(match[2]),key=match[1],history=buckets.get(key);
  assert(positiveInt(attempt)&&attempt<=identity.runAttempt&&!history.has(attempt),`Duplicate/out-of-run proof: ${item.name}`);
  history.set(attempt,item);
 }
 const results=[],proofAttempts=[];
 for(const key of expectedKeys){
  const history=buckets.get(key);assert(history.size,`No proof artifact for ${key}`);
  const latest=Math.max(...history.keys()),item=history.get(latest),r=item.result;
  // Older attempts are retained, but never substituted for a missing or failed latest proof.
  for(const [attempt,entry] of history)proofAttempts.push({key,attempt,artifact:entry.name,resultPresent:entry.result!==null,selected:attempt===latest});
  assert(r&&r.passed===true,`Latest proof has no successful receipt for ${key}`);
  assert(r.schema==='alkarna-release43-android-result-v1'&&signerAndApp(r),`Receipt app identity differs for ${key}`);
  assert(r.sourceHead===identity.head&&r.runId===identity.runId&&r.runAttempt===latest&&r.buildAttempt===inputs.buildAttempt&&latest>=inputs.buildAttempt,`Receipt run identity differs for ${key}`);
  assert(r.candidateSha256===inputs.files[apk]&&r.testApkSha256===inputs.files[testApk],`Receipt SDK/package bytes differ for ${key}`);
  if(key==='native'){
   assert(r.mode==='native'&&(r.baseline===null||r.baseline===undefined)&&r.nativeTestCount===75,'All 75 native tests required');
  }else{
   const baseline=Number(key.slice('upgrade-v'.length));
   assert(r.mode==='upgrade'&&Number(r.baseline)===baseline,'Upgrade must match actual baseline');
   assert(Array.isArray(r.checks)&&r.checks.length===8,'Exactly eight upgrade checks required');
   const actual=r.checks.map(c=>{assert(c.passed===true&&Number(c.baseline)===baseline,'Upgrade check not successful');return `${c.activation}:${c.phase}`}).sort();
   const required=['temporary','perpetual'].flatMap(a=>['before','after','cold-restart','repeat-after'].map(p=>`${a}:${p}`)).sort();
   assert.deepEqual(actual,required,'All distinct activation/update/restart phases required');
  }
  results.push(r);
 }
 assert.equal(results.length,6);
 return {results,proofAttempts};
}
function main(){
 const root='build-release43',input=readJson(path.join(root,'inputs.json'));
 const identity={head:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,runAttempt:Number(process.env.GITHUB_RUN_ATTEMPT)};
 checkInputs(input,identity);validatePackageFiles(input,root);
 const proofRoot='verified-proof';
 const artifacts=readdirSync(proofRoot,{withFileTypes:true}).map(entry=>{
  assert(entry.isDirectory(),'Unexpected non-directory proof artifact');
  const file=path.join(proofRoot,entry.name,'result.json');
  return {name:entry.name,result:existsSync(file)?readJson(file):null};
 });
 const {results,proofAttempts}=selectProofs(input,identity,artifacts);
 const out='verified-candidate';mkdirSync(out);
 copyFileSync(path.join(root,apk),path.join(out,apk));
 assert.equal(digest(readFileSync(path.join(out,apk))),input.files[apk]);
 writeFileSync(path.join(out,'verification.json'),JSON.stringify({inputs:input,results,proofAttempts},null,2)+'\n');
 console.log(JSON.stringify({apkSha256:input.files[apk],testApkSha256:input.files[testApk],signingCertificateSha256:signer,sourceHead:identity.head,runId:identity.runId,runAttempt:identity.runAttempt,proofAttempts}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main();
