import test from 'node:test';
import assert from 'node:assert/strict';
import {selectProofs,checkInputs,validatePackageFiles} from './verify-release43-proof.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
const identity={head:'a'.repeat(40),runId:'12345',runAttempt:2};
const common={applicationId:'mr.alkarna.mobile.approved',versionCode:43,versionName:'1.0.42',signingCertificateSha256:'a696960cb0e62dc311287331500a2a0b459bff8a0188c8d9ab55edbdaddd1fd2'};
function fixture(){
 const files=Object.fromEntries(['alkarna-1.0.42-v43.apk','app-release-androidTest.apk','baseline-v27.apk','baseline-v39.apk','baseline-v40.apk','baseline-v41.apk','baseline-v42.apk','jvm-summary.json'].map((name,i)=>[name,String(i+1).repeat(64)]));
 files['baseline-v41.apk']='0d49b0e16ccfe5e19bc72ea15c533556e845a340fbbc13c348ba8e8079b2991a';
 files['baseline-v42.apk']='4924212e1482a2235b441e4a57ca3c632b7f7eced20e999033e6111e00d8aa00';
 const inputs={schema:'alkarna-release43-signed-inputs-v1',...common,sourceHead:identity.head,runId:identity.runId,buildAttempt:1,files};
 const receipt={schema:'alkarna-release43-android-result-v1',...common,sourceHead:identity.head,runId:identity.runId,buildAttempt:1,runAttempt:1,passed:true,candidateSha256:files['alkarna-1.0.42-v43.apk'],testApkSha256:files['app-release-androidTest.apk']};
 const artifacts=[{name:'release43-v43-native-proof-attempt-1',result:{...receipt,mode:'native',baseline:null,nativeTestCount:75}},...[27,39,40,41,42].map(baseline=>({name:`release43-v43-upgrade-v${baseline}-proof-attempt-1`,result:{...receipt,mode:'upgrade',baseline:String(baseline),checks:['temporary','perpetual'].flatMap(activation=>['before','after','cold-restart','repeat-after'].map(phase=>({activation,phase,baseline,passed:true})))}}))];
 return {inputs,artifacts};
}
test('six exact first-attempt receipts succeed',()=>{const {inputs,artifacts}=fixture();assert.equal(selectProofs(inputs,identity,artifacts).results.length,6)});
test('retried v42 selects exact new proof and retains missing failed receipt',()=>{const {inputs,artifacts}=fixture();const old=artifacts.at(-1),next={name:old.name.replace('attempt-1','attempt-2'),result:{...old.result,runAttempt:2}};old.result=null;artifacts.push(next);const proof=selectProofs(inputs,identity,artifacts);assert.equal(proof.results.at(-1).runAttempt,2);assert.equal(proof.proofAttempts.length,7);assert(proof.proofAttempts.some(x=>x.key==='upgrade-v42'&&!x.resultPresent&&!x.selected))});
test('no substitution of stale success when newer attempt lacks receipt',()=>{const {inputs,artifacts}=fixture();artifacts.push({name:'release43-v43-upgrade-v42-proof-attempt-2',result:null});assert.throws(()=>selectProofs(inputs,identity,artifacts),/Latest proof/)});
test('missing, duplicate or unknown proof artifacts fail closed',()=>{for(const alter of [a=>a.pop(),a=>a.push(a[0]),a=>a[0].name='other']){const {inputs,artifacts}=fixture();alter(artifacts);assert.throws(()=>selectProofs(inputs,identity,artifacts))}});
test('every identity field and both package hashes must match',()=>{for(const [key,value]of Object.entries({runId:'wrong',sourceHead:'b'.repeat(40),runAttempt:2,buildAttempt:2,applicationId:'wrong',versionCode:42,versionName:'wrong',signingCertificateSha256:'b'.repeat(64),candidateSha256:'b'.repeat(64),testApkSha256:'b'.repeat(64),passed:false})){const {inputs,artifacts}=fixture();artifacts[1].result[key]=value;assert.throws(()=>selectProofs(inputs,identity,artifacts),key)}});
test('upgrade baseline and all eight distinct checks required; native75 mandatory',()=>{for(const alter of [a=>a[0].result.nativeTestCount=74,a=>a[1].result.baseline='39',a=>a[1].result.checks.pop(),a=>a[1].result.checks[0]=a[1].result.checks[1],a=>a[1].result.checks[0].passed=false]){const {inputs,artifacts}=fixture();alter(artifacts);assert.throws(()=>selectProofs(inputs,identity,artifacts))}});
test('signed inputs must bind originals v41 and v42 and app/version/signer/identity',()=>{for(const alter of [i=>i.files['baseline-v41.apk']='f'.repeat(64),i=>i.files['baseline-v42.apk']='f'.repeat(64),i=>i.versionName='wrong',i=>i.buildAttempt=3,i=>i.runId='wrong',i=>i.applicationId='wrong',i=>delete i.files['jvm-summary.json']]){const {inputs}=fixture();alter(inputs);assert.throws(()=>checkInputs(inputs,identity))}});
test('every actual input byte hash validated, tamper fails',()=>{const {inputs}=fixture();const root=mkdtempSync(path.join(tmpdir(),'android-proof-fixture-'));try{for(const name of Object.keys(inputs.files)){const bytes=Buffer.from(name);writeFileSync(path.join(root,name),bytes);inputs.files[name]=createHash('sha256').update(bytes).digest('hex')}validatePackageFiles(inputs,root);writeFileSync(path.join(root,'app-release-androidTest.apk'),'tampered');assert.throws(()=>validatePackageFiles(inputs,root),/bytes differ/)}finally{const intended=path.resolve(tmpdir()),resolved=path.resolve(root);assert.equal(path.dirname(resolved),intended);assert(path.basename(resolved).startsWith('android-proof-fixture-'));rmSync(resolved,{recursive:true,force:true})}});
