package mr.alkarna.mobile.approved;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.net.SocketTimeoutException;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;

/** The local WebView never sees the installation credential or chooses its destination. */
final class UnifiedClient {
    private static final String ALIAS="alkarna.unified.v7";
    private static final String SITE=BuildConfig.ALKARNA_V7_ORIGIN;
    // A socket read timeout alone cannot bound a stalled write or trickling response.
    private static final ScheduledThreadPoolExecutor deadlines = new ScheduledThreadPoolExecutor(1,r->{
        Thread t=new Thread(r,"ContaV7Deadline");t.setDaemon(true);return t;
    });
    static { deadlines.setRemoveOnCancelPolicy(true); }
    private final SharedPreferences prefs;
    private final DeviceLicense license;
    private JSONObject proposal,offer;
    private long offerUntil;
    synchronized JSONObject confirmLocal(JSONObject decision,DeviceLifecycleClient lifecycle) throws Exception {
        JSONObject pending=offer;
        offer=null;
        if(pending==null||!pending.getString("id").equals(decision.optString("id"))
                ||android.os.SystemClock.elapsedRealtime()>=offerUntil)return error("أعد الدخول للتحقق من التفعيل");
        if(!decision.optBoolean("accept"))return new JSONObject().put("declined",true);
        // Local-only credentials never install a mirror proposal. Recheck the very
        // same device-bound signed file immediately before the existing admission path.
        if(pending.optBoolean("localOnly")){
            if(!canInstallFreshLocalOnly()||binding().has("shopId"))return localOnlyError();
            String hash=localOnlyDocumentHash(pending.getString("document"),pending.getString("name"));
            if(!hash.equals(pending.getString("documentHash"))||!localOnlyMatches(pending.getString("shopId"),hash))return localOnlyError();
            lifecycle.importManual(pending.getString("document"));
            if(!license.status().optBoolean("valid")||!hash.equals(license.documentHash()))return localOnlyError();
            return openLocalOnly(pending.getString("shopId"),pending.getString("name"),hash);
        }
        if(license.status().optBoolean("valid"))return error("تغيّر التفعيل. أعد تسجيل الدخول");
        lifecycle.importManual(pending.getString("document"));
        if(!license.status().optBoolean("valid"))return error("تحقّق من الترخيص المحلي");
        proposal=new JSONObject().put("shopId",pending.getString("shopId")).put("name",pending.getString("name"));
        return new JSONObject().put("needsOwner",true).put("name",pending.getString("name"));
    }
    // A display preference only. A new cloud session always requires server authentication.
    static boolean preferCloud(Context context) {
        return !SITE.isEmpty() && context.getSharedPreferences("unified-v7",Context.MODE_PRIVATE).getBoolean("cloud:"+SITE,false);
    }
    static void preferCloud(Context context,boolean enabled) {
        context.getSharedPreferences("unified-v7",Context.MODE_PRIVATE).edit().putBoolean("cloud:"+SITE,enabled).apply();
    }
    UnifiedClient(Context context,DeviceLicense license){
        prefs=context.getSharedPreferences("unified-v7",Context.MODE_PRIVATE);this.license=license;
        mirrorInput=new File(context.getCacheDir(),"v7-mirror-request.json");mirrorOutput=new File(context.getCacheDir(),"v7-mirror-reply.json");clearMirror();
    }
    // Large mirror archives cross the WebView bridge in bounded chunks, never
    // in one Binder/evaluateJavascript transaction. The files are private
    // app-cache scratch space, not a new database or a queued accounting write.
    private static final int MIRROR_MAX=64*1024*1024+8192, MIRROR_CHUNK=48*1024;
    private final File mirrorInput,mirrorOutput;
    private String mirrorTransfer,mirrorShop,mirrorLocal;
    private int mirrorExpected,mirrorWritten;
    private void clearMirror(){
        mirrorTransfer=null;mirrorShop=null;mirrorLocal=null;mirrorExpected=mirrorWritten=0;
        mirrorInput.delete();mirrorOutput.delete();
    }
    private boolean mirrorScope(JSONObject link,JSONObject input) throws Exception {
        return !isLocalOnlyPinned()&&link.has("shopId")&&link.getString("shopId").equals(input.optString("shopId"))&&
            !link.optString("local").isEmpty()&&link.getString("local").equals(input.optString("local"));
    }
    private JSONObject mirrorTransport(String action,JSONObject input,JSONObject link) throws Exception {
        if(!mirrorScope(link,input))return error("تحقّق من ربط المحل");
        if("mirror-begin".equals(action)){
            clearMirror();
            final String id=input.getString("transferId");final int size=input.getInt("size");
            if(!id.matches("[a-fA-F0-9-]{36}")||size<=0||size>MIRROR_MAX)throw new IOException("Invalid mirror transfer");
            mirrorTransfer=id;mirrorShop=link.getString("shopId");mirrorLocal=link.getString("local");mirrorExpected=size;
            try(FileOutputStream out=new FileOutputStream(mirrorInput,false)){}
            return new JSONObject().put("accepted",true);
        }
        if(mirrorTransfer==null||!mirrorTransfer.equals(input.optString("transferId"))||!mirrorShop.equals(link.optString("shopId"))||!mirrorLocal.equals(link.optString("local")))throw new IOException("Mirror transfer scope");
        if("mirror-cancel".equals(action)){clearMirror();return new JSONObject().put("accepted",true);}
        if("mirror-part".equals(action)){
            if(input.getInt("offset")!=mirrorWritten||mirrorOutput.exists())throw new IOException("Mirror chunk order");
            byte[] bytes=Base64.decode(input.getString("data"),Base64.NO_WRAP);
            if(bytes.length<=0||bytes.length>MIRROR_CHUNK||bytes.length>mirrorExpected-mirrorWritten)throw new IOException("Mirror chunk size");
            try(FileOutputStream out=new FileOutputStream(mirrorInput,true)){out.write(bytes);}
            mirrorWritten+=bytes.length;
            return new JSONObject().put("offset",mirrorWritten);
        }
        if("mirror-finish".equals(action)){
            if(mirrorExpected!=mirrorWritten||mirrorInput.length()!=mirrorExpected)throw new IOException("Incomplete mirror archive");
            try{
                byte[] bytes;
                try(InputStream in=new FileInputStream(mirrorInput)){bytes=new byte[mirrorExpected];new DataInputStream(in).readFully(bytes);}
                JSONObject body=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
                if(!mirrorScope(link,body)||body.optInt("mirrorBackupVersion")!=1||
                  !java.util.Arrays.asList("status","capture","list","prepare","confirm","cancel","apply","ack","restore-status").contains(body.optString("action")))throw new IOException("Invalid mirror operation");
                body.remove("local");
                JSONObject response=post("device/mirror-backups",body);
                bytes=response.toString().getBytes(StandardCharsets.UTF_8);
                if(bytes.length>MIRROR_MAX)throw new IOException("Mirror reply too large");
                try(FileOutputStream out=new FileOutputStream(mirrorOutput,false)){out.write(bytes);}
                mirrorInput.delete();
                return new JSONObject().put("size",bytes.length);
            }catch(Exception failure){clearMirror();throw failure;}
        }
        if("mirror-read".equals(action)){
            int offset=input.getInt("offset"),size=input.getInt("size");
            if(!mirrorOutput.isFile()||offset<0||size<1||size>MIRROR_CHUNK||offset+(long)size>mirrorOutput.length())throw new IOException("Mirror reply range");
            byte[] bytes=new byte[size];
            try(RandomAccessFile file=new RandomAccessFile(mirrorOutput,"r")){file.seek(offset);file.readFully(bytes);}
            return new JSONObject().put("data",Base64.encodeToString(bytes,Base64.NO_WRAP));
        }
        throw new IOException("Unknown mirror command");
    }


    private String credential() throws Exception {
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        String sealed=prefs.getString("key:"+SITE,null);
        if(!ks.containsAlias(ALIAS)){
            if(sealed!=null)throw new IOException("Installation storage unavailable");
            KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            gen.generateKey();
        }
        SecretKey k=(SecretKey)ks.getKey(ALIAS,null);
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        byte[] bytes;
        if(sealed==null){
            bytes=new byte[32];new SecureRandom().nextBytes(bytes);
            c.init(Cipher.ENCRYPT_MODE,k);c.updateAAD(SITE.getBytes(StandardCharsets.UTF_8));
            String envelope=Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+"."+Base64.encodeToString(c.doFinal(bytes),Base64.NO_WRAP);
            if(!prefs.edit().putString("key:"+SITE,envelope).commit())throw new IOException("Installation storage unavailable");
        }else{
            int pos=sealed.indexOf('.');
            c.init(Cipher.DECRYPT_MODE,k,new GCMParameterSpec(128,Base64.decode(sealed.substring(0,pos),Base64.NO_WRAP)));
            c.updateAAD(SITE.getBytes(StandardCharsets.UTF_8));
            bytes=c.doFinal(Base64.decode(sealed.substring(pos+1),Base64.NO_WRAP));
        }
        StringBuilder hex=new StringBuilder();
        for(byte b:bytes)hex.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        return hex.toString();
    }
    private JSONObject post(String route,JSONObject body) throws Exception {
        if(SITE.isEmpty())return error("لم يحدّد عنوان الخادم لهذه النسخة");
        body.put("deviceId",license.deviceCode()).put("deviceKey",credential()).put("platform","android");
        byte[] data=body.toString().getBytes(StandardCharsets.UTF_8);
        final boolean mirror="device/mirror-backups".equals(route);
        if(data.length>(mirror?MIRROR_MAX:2097152))throw new IOException("Too large");
        HttpsURLConnection c=(HttpsURLConnection)new URL(SITE+"/v7/"+route).openConnection();
        boolean login="device/login".equals(route);
        c.setInstanceFollowRedirects(false);c.setUseCaches(false);
        c.setConnectTimeout(login?8000:12000);c.setReadTimeout(mirror?120000:login?12000:20000);
        c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");
        c.setFixedLengthStreamingMode(data.length);
        long limit=mirror?150000L:login?15000L:30000L;
        long expires=android.os.SystemClock.elapsedRealtime()+limit;
        ScheduledFuture<?> deadline=deadlines.schedule(c::disconnect,limit,TimeUnit.MILLISECONDS);
        try{
            try(OutputStream stream=c.getOutputStream()){stream.write(data);}
            int code=c.getResponseCode();
            if(code==401||code==403)return error("تحقّق من الحساب واعتماد الجهاز");
            if(code==426)return error("هذا المتجر مخصص لويندوز. اختر حسابًا سحابيًا مشتركًا للهاتف.").put("code","DESKTOP_ONLY");
            if(code==429)return error("انتظر دقيقة قبل المحاولة مجددًا").put("code","RATE_LIMIT");
            if(code!=200&&code!=202)throw new IOException("Request rejected");
            ByteArrayOutputStream buffer=new ByteArrayOutputStream();
            try(InputStream in=c.getInputStream()){
                byte[] chunk=new byte[8192];
                for(int read;(read=in.read(chunk))!=-1;){if(buffer.size()+read>(mirror?MIRROR_MAX:256*1024))throw new IOException("Invalid reply");buffer.write(chunk,0,read);}
            }
            if(android.os.SystemClock.elapsedRealtime()>=expires)throw new SocketTimeoutException();
            return new JSONObject(buffer.toString("UTF-8"));
        }finally{deadline.cancel(false);c.disconnect();}
    }
    private JSONObject error(String text) throws Exception{return new JSONObject().put("error",text);}
    private JSONObject binding() throws Exception{return new JSONObject(prefs.getString("link:"+SITE,"{}"));}
    private boolean isLocalOnlyPinned(){return prefs.contains("local-only:"+SITE);}
    private JSONObject localOnlyError() throws Exception {
        return error("تعذر التحقق من تفعيل هذا المحل المحلي. اطلب من المسؤول الترخيص المطابق لهذا الجهاز والمحل.").put("code","LOCAL_ONLY_LICENSE_REQUIRED");
    }
    private String localOnlyDocumentHash(String content,String shopName) throws Exception {
        if(content.isEmpty()||content.length()>65536)throw new IOException("Invalid local license");
        // Legacy Android files sign device identity and storeName, not a server shopId.
        // The authenticated approval must attach this exact file to its shopId.
        JSONObject doc=LicenseVerifier.verify(content,license.deviceCode());
        if(!shopName.equals(doc.getJSONObject("payload").getString("storeName")))throw new IOException("Local shop mismatch");
        return ProtocolJson.hash(doc);
    }
    private boolean localOnlyMatches(String shopId,String hash) throws Exception {
        JSONObject pinned=new JSONObject(prefs.getString("local-only:"+SITE,"{}"));
        return !pinned.has("shopId")||(shopId.equals(pinned.optString("shopId"))&&hash.equals(pinned.optString("documentHash")));
    }
    private boolean canInstallFreshLocalOnly() throws Exception {
        JSONObject status=license.status();
        return !status.optBoolean("valid")&&"LICENSE_REQUIRED".equals(status.optString("code"))&&license.documentHash().isEmpty();
    }
    private JSONObject openLocalOnly(String shopId,String name,String hash) throws Exception {
        if(binding().has("shopId")||!localOnlyMatches(shopId,hash))return localOnlyError();
        JSONObject pinned=new JSONObject().put("shopId",shopId).put("documentHash",hash);
        if(!prefs.edit().putString("local-only:"+SITE,pinned.toString()).commit())throw new IOException("Installation storage unavailable");
        // needsOwner opens the existing index.html; its separate local user gate
        // remains authoritative. No ticket, no proposal, no link and no sync.
        return new JSONObject().put("needsOwner",true).put("localOnly",true).put("name",name);
    }
    private JSONObject loginLocalOnly(JSONObject response) throws Exception {
        if(!Boolean.FALSE.equals(response.opt("managerEnabled"))||response.has("ticket")||binding().has("shopId"))return localOnlyError();
        String shopId=response.optString("shopId"),name=response.optString("shopName"),content=response.optString("licenseText");
        if(shopId.isEmpty()||name.trim().isEmpty())return localOnlyError();
        String hash;
        try{hash=localOnlyDocumentHash(content,name);}catch(Exception invalid){return localOnlyError();}
        if(!localOnlyMatches(shopId,hash))return localOnlyError();
        if(license.status().optBoolean("valid")){
            if(!hash.equals(license.documentHash()))return localOnlyError();
            return openLocalOnly(shopId,name,hash);
        }
        if(!canInstallFreshLocalOnly())return localOnlyError();
        String id=java.util.UUID.randomUUID().toString();
        offerUntil=android.os.SystemClock.elapsedRealtime()+120000L;
        offer=new JSONObject().put("localOnly",true).put("shopId",shopId).put("document",content).put("documentHash",hash).put("name",name).put("id",id);
        return new JSONObject().put("confirmLocal",id).put("localOnly",true).put("name",name);
    }
    synchronized JSONObject execute(String action,JSONObject input) throws Exception {
        if(SITE.isEmpty())return error("لم يحدّد عنوان الخادم لهذه النسخة");
        if("login".equals(action)){
            proposal=null;offer=null;
            String username=input.getString("username").trim(),password=input.getString("password");
            if(username.isEmpty()||"0000".equals(username)||password.isEmpty())return error("أدخل اسم المستخدم وكلمة المرور");
            JSONObject fields=new JSONObject().put("username",username).put("password",password).put("localOnlyVersion",1)
                .put("deviceName",Build.MANUFACTURER+" "+Build.MODEL+" · Android "+Build.VERSION.RELEASE).put("version",BuildConfig.VERSION_NAME);
            if(UnifiedRoutes.CANONICAL_CLOUD_READY)fields.put("canonicalCloudVersion",1).put("edition","standard");
            JSONObject response=post("device/login",fields);
            if(response.has("error"))return response;
            if("pending".equals(response.optString("status")))return new JSONObject().put("pending",true).put("deviceId",license.deviceCode());
            if(!"approved".equals(response.optString("status")))return error("الجهاز غير معتمد");
            if("local".equals(response.optString("mode")))return loginLocalOnly(response);
            if("cloud".equals(response.optString("mode"))){
                if(!UnifiedRoutes.CANONICAL_CLOUD_READY||response.optInt("canonicalCloudVersion")!=1||!"standard".equals(response.optString("engineEdition"))||response.optInt("desktop")!=1)return error("المحاسبة السحابية غير متاحة على هذا الإصدار");
                String ticket=response.getString("ticket");
                if(!ticket.matches("[a-f0-9]{64}"))return error("تعذّر التحقق من الطلب");
                return new JSONObject().put("ticket",ticket).put("canonical",true);
            }
            if(!"mirror".equals(response.optString("mode")))return error("نوع الحساب غير صالح");
            if(isLocalOnlyPinned())return localOnlyError();
            String shopId=response.getString("shopId"),name=response.getString("shopName");
            if(shopId.isEmpty()||name.trim().isEmpty())return error("المحل غير صالح");
            JSONObject old=binding();
            if(old.has("shopId")&&!shopId.equals(old.getString("shopId")))return error("هذا الهاتف مرتبط بمحل آخر");
            if(!license.status().optBoolean("valid")){
                String document=response.optString("licenseText","");
                if(document.isEmpty())return error("وافق المسؤول على الجهاز. اطلب منه ترخيصًا محليًا موقعًا لبدء المتابعة");
                if(document.length()>65536)return error("ملف التفعيل أكبر من الحجم المسموح");
                String id=java.util.UUID.randomUUID().toString();
                offerUntil=android.os.SystemClock.elapsedRealtime()+120000L;
                offer=new JSONObject().put("shopId",shopId).put("document",document).put("name",name).put("id",id);
                return new JSONObject().put("confirmLocal",id).put("name",name);
            }
            if(!license.status().optBoolean("valid"))return error("تحقّق من الترخيص المحلي");
            // The runtime also checks the linked local origin before resuming its queue.
            if(old.has("shopId")&&!old.optString("local").isEmpty())
                return new JSONObject().put("needsOwner",true).put("name",name);
            proposal=new JSONObject().put("shopId",shopId).put("name",name);
            return new JSONObject().put("needsOwner",true).put("name",name);
        }
        if(!license.status().optBoolean("valid"))return error("تحقق من الترخيص المحلي");
        JSONObject link=binding();
        if(action.startsWith("mirror-"))return mirrorTransport(action,input,link);
        if("inspect".equals(action)){
            if(proposal!=null)return new JSONObject().put("proposal",proposal);
            return link;
        }
        if("cancel".equals(action)){proposal=null;return link;}
        if("unlink".equals(action)){
            proposal=null;
            if(!prefs.edit().remove("link:"+SITE).commit())throw new IOException();
            return new JSONObject();
        }
        if("accept".equals(action)){
            if(proposal==null||!proposal.getString("shopId").equals(input.getString("shopId")))return error("أعد تسجيل الدخول");
            String local=input.getString("local");
            if(local.isEmpty())return error("معرّف المحل غير متاح");
            JSONObject selected=new JSONObject(proposal.toString()).put("local",local);
            if(!prefs.edit().putString("link:"+SITE,selected.toString()).commit())throw new IOException();
            proposal=null;return selected;
        }
        if("sync".equals(action)){
            if(isLocalOnlyPinned())return localOnlyError();
            if(!link.has("shopId")||!link.getString("shopId").equals(input.getString("shopId"))||!link.getString("local").equals(input.getString("local")))return error("تحقّق من الربط");
            JSONArray events=input.getJSONArray("events");
            if(events.length()>50)throw new IOException();
            JSONObject answer=post("sync",new JSONObject().put("shopId",link.getString("shopId")).put("events",events));
            return new JSONObject().put("accepted",answer.getJSONArray("accepted"));
        }
        throw new IOException("Unknown command");
    }
}
