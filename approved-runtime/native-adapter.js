(()=>{
 const waiting=new Map(),transfers=new Set();let pageActive=true;
 const uncertainExport='لم يتأكد حفظ الملف. تحقّق من المكان الذي اخترته قبل إعادة المحاولة.';
 const bridgeFailure=(code,exporting=false)=>Object.assign(new Error(exporting?uncertainExport:'لم يصل تأكيد من التطبيق. تحقّق من النتيجة ثم أعد المحاولة.'),{code,permanent:false,status:0});
 function settle(id,error,result){const request=waiting.get(id);if(!request)return;waiting.delete(id);window.clearTimeout(request.timer);error?request.reject(error):request.resolve(result)}
 window.__nativeResult=(id,result)=>{if(!waiting.has(id))return;result?.error?settle(id,Object.assign(new Error(result.error),{code:result.code||'',retryAt:result.retryAt||0,permanent:result.permanent===true,status:result.status||0,requestId:result.requestId||'',phase:result.phase||''})):settle(id,null,result)};
 function request(id,timeout,start,exporting=false){return new Promise((resolve,reject)=>{
  if(!pageActive){reject(bridgeFailure('NATIVE_PAGE_HIDDEN',exporting));return;}
  if(waiting.has(id)){reject(bridgeFailure('NATIVE_REQUEST_PENDING',exporting));return;}
  const timer=window.setTimeout(()=>settle(id,bridgeFailure('NATIVE_TIMEOUT',exporting)),timeout);waiting.set(id,{resolve,reject,timer});
  try{start()}catch(error){settle(id,error)}
 })}
 function call(method,...args){const id=crypto.randomUUID();return request(id,60000,()=>NativeHost[method](id,...args))}
 window.addEventListener('pagehide',()=>{pageActive=false;for(const [id]of waiting)settle(id,bridgeFailure('NATIVE_PAGE_HIDDEN'));for(const job of [...transfers])job.cancel()});
 window.addEventListener('pageshow',()=>{pageActive=true});
 window.NativeFiles={
  async saveBlob(name,blob){
   if(blob.size>64*1024*1024)throw new Error('حجم الملف أكبر من الحد المتاح');
   return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID(),job={cancelled:false,cancel(){this.cancelled=true;transfers.delete(this);reject(bridgeFailure('NATIVE_PAGE_HIDDEN',true))}};transfers.add(job);
    const check=()=>{if(job.cancelled||!pageActive)throw bridgeFailure('NATIVE_PAGE_HIDDEN',true)};
    (async()=>{
     check();await request(id,30000,()=>NativeHost.beginExport(id,name,blob.type||'application/octet-stream'),true);
     for(let offset=0;offset<blob.size;offset+=49152){check();const bytes=new Uint8Array(await blob.slice(offset,offset+49152).arrayBuffer());check();let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);NativeHost.appendExport(id,btoa(binary))}
     check();return request(id,600000,()=>NativeHost.finishExport(id),true);
    })().then(resolve,reject).finally(()=>transfers.delete(job));
   });
  },
  scan:()=>call('scanBarcode'),
  unified:(action,data={})=>call("unified",action,JSON.stringify(data)),
  licenseStatus:()=>call('activationStatus'),
  activation:()=>NativeHost.openActivation()
 };
   let mirrorQueue=Promise.resolve();
  const mirrorTransfer=async data=>{
    const id=crypto.randomUUID(),scope={shopId:data.shopId,local:data.local,transferId:id};
    // Use the same callback id at both ends. Large data stays chunked.
    const callPart=(action,payload={},timeout=60000)=>{const callback=crypto.randomUUID();return request(callback,timeout,()=>NativeHost.unified(callback,action,JSON.stringify({...scope,...payload})))};
    const bytes=new TextEncoder().encode(JSON.stringify(data)),chunk=48*1024;
    if(!bytes.length||bytes.length>64*1024*1024+8192)throw Error('Mirror backup exceeds size limit');
    try{
     await callPart('mirror-begin',{size:bytes.length});
     for(let offset=0;offset<bytes.length;offset+=chunk){
      const part=bytes.subarray(offset,offset+chunk);let raw='';for(const value of part)raw+=String.fromCharCode(value);
      const answer=await callPart('mirror-part',{offset,data:btoa(raw)});
      if(answer.offset!==offset+part.length)throw Error('Mirror chunk not accepted');
     }
     const response=await callPart('mirror-finish',{},180000);
     if(!Number.isSafeInteger(response.size)||response.size<1||response.size>64*1024*1024+8192)throw Error('Invalid mirror response size');
     const result=new Uint8Array(response.size);
     for(let offset=0;offset<result.length;offset+=chunk){
      const size=Math.min(chunk,result.length-offset),answer=await callPart('mirror-read',{offset,size}),raw=atob(answer.data);
      if(raw.length!==size)throw Error('Incomplete mirror reply');
      for(let i=0;i<size;i++)result[offset+i]=raw.charCodeAt(i);
     }
     return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(result));
    }finally{await callPart('mirror-cancel').catch(()=>{})}
  };
  window.NativeFiles.mirrorBackups=data=>{
    const job=mirrorQueue.then(()=>mirrorTransfer(data));
    mirrorQueue=job.catch(()=>{});return job;
  };

window.NativeFiles.ownerRecovery=(command,value='')=>call('ownerRecovery',command,value);
 window.NativeFiles.deviceLifecycle=(command,payload={})=>{const id=crypto.randomUUID();return request(id,command==='bootstrap-preview'?600000:60000,()=>NativeHost.deviceLifecycle(id,command,JSON.stringify(payload)))};
 window.NativeFiles.accountingReset=(command,payload={})=>call('accountingReset',command,JSON.stringify(payload));
 window.NativeFiles.closeAfterAccountingReset=receipt=>call('accountingReset','exit-after-reset',JSON.stringify({...receipt,purpose:'accounting-reset-exit'}));
 window.NativeFiles.cloudBackup=(command,payload={})=>{const id=crypto.randomUUID();return request(id,command==='download'?600000:60000,()=>NativeHost.cloudBackup(id,command,JSON.stringify(payload)))};
 window.NativeFiles.stageCloudBackup=(context,blob,revision)=>{
  if(!(blob instanceof Blob)||blob.size<2||blob.size>8*1024*1024)return Promise.reject(Object.assign(new Error('SNAPSHOT_TOO_LARGE'),{code:'SNAPSHOT_TOO_LARGE'}));
  return new Promise((resolve,reject)=>{
   const id=crypto.randomUUID(),cancelNative=()=>{try{NativeHost.cloudBackupCancel(id)}catch{}},job={cancelled:false,cancel(){this.cancelled=true;cancelNative();transfers.delete(this);reject(bridgeFailure('NATIVE_PAGE_HIDDEN'))}};transfers.add(job);
   const check=()=>{if(job.cancelled||!pageActive)throw bridgeFailure('NATIVE_PAGE_HIDDEN')};
   (async()=>{
    check();await request(id,30000,()=>NativeHost.cloudBackupBegin(id,JSON.stringify({...context,sizeBytes:blob.size,localRevision:String(revision),snapshotAt:Date.now()})));
    for(let offset=0;offset<blob.size;offset+=49152){check();const bytes=new Uint8Array(await blob.slice(offset,offset+49152).arrayBuffer());check();let binary='';for(const b of bytes)binary+=String.fromCharCode(b);const chunkId=crypto.randomUUID();await request(chunkId,30000,()=>NativeHost.cloudBackupAppend(chunkId,id,btoa(binary)))}
    check();return request(id,60000,()=>NativeHost.cloudBackupFinish(id));
   })().then(resolve,error=>{cancelNative();reject(error)}).finally(()=>transfers.delete(job));
  });
 };
 window.print=()=>NativeHost.printDocument();
 let lastTheme='',lastLanguage='';new MutationObserver(()=>{const language=document.documentElement.lang==='fr'?'fr':'ar';if(language!==lastLanguage){lastLanguage=language;NativeHost.language(language)}const theme=document.querySelector('#phone')?.dataset.appearance||'dark';if(theme!==lastTheme){lastTheme=theme;NativeHost.theme(theme)}}).observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['data-appearance','lang']});
})();
