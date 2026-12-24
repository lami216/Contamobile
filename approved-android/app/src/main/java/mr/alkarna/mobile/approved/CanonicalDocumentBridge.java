package mr.alkarna.mobile.approved;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintJob;
import android.print.PrintManager;
import android.provider.DocumentsContract;
import android.webkit.WebView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/** The sole native interface of the canonical trader WebView. Origin/path and
 * user confirmation are checked for each operation; native local accounting
 * data is never reachable. All coordination happens on the main thread. */
final class CanonicalDocumentBridge implements AutoCloseable {
    static final String NAME="ContaCloudDocumentBridge";
    static final String USER_AGENT_MARKER=" AlkarnaCanonicalNative/2";
    static final int SAF_REQUEST=4701;
    private static final int MAX_MESSAGE=66000;
    private static final long TRANSFER_TIMEOUT=120000L, USER_TIMEOUT=600000L;
    private static boolean cacheReaped=false;
    private final Activity activity;
    private final WebView view;
    private final String origin;
    private final File cache;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private Operation operation;
    private String pendingSafId;
    private boolean disposed,writingOutstanding;
    private enum Stage { CONFIRM_SAVE, RECEIVING, PICKING, WRITING, CONFIRM_PRINT, PRINTING }
    private static final class Operation {
        final String id;
        final AtomicBoolean cancelled=new AtomicBoolean();
        Stage stage;
        CloudDocumentTransfer transfer;
        AlertDialog dialog;
        PrintJob printJob;
        JavaScriptReplyProxy pendingReply;
        String pendingAction;
        Runnable timeout;
        Operation(String id,Stage stage){this.id=id;this.stage=stage;}
    }
    static CanonicalDocumentBridge attach(Activity activity,WebView view,String approvedOrigin){
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))return null;
        try {
            File cache=new File(activity.getCacheDir(),"canonical-cloud-documents-v1");
            if(!cache.isDirectory()&&!cache.mkdirs())return null;
            if(!cache.getCanonicalFile().getParentFile().equals(activity.getCacheDir().getCanonicalFile()))return null;
            reapAbandoned(cache);
            CanonicalDocumentBridge bridge=new CanonicalDocumentBridge(activity,view,approvedOrigin,cache);
            WebViewCompat.addWebMessageListener(view,NAME,Collections.singleton(approvedOrigin),bridge::onMessage);
            return bridge;
        } catch(IOException|RuntimeException unavailable){return null;}
    }
    private static synchronized void reapAbandoned(File cache){
        if(cacheReaped)return;
        // Called only once per process, before any operation owns a staging file.
        File[] files=cache.listFiles();
        if(files!=null)for(File f:files)if(f.isFile()&&f.getName().matches("canonical-document-[A-Za-z0-9]+\\.tmp"))f.delete();
        cacheReaped=true;
    }
    private CanonicalDocumentBridge(Activity activity,WebView view,String origin,File cache){
        this.activity=activity;this.view=view;this.origin=origin;this.cache=cache;
    }
    private boolean trustedPage(){return !disposed&&!activity.isFinishing()&&!activity.isDestroyed()&&CloudDocumentTransfer.trusted(origin,origin,true,view.getUrl());}
    private boolean current(Operation op){return operation==op&&!op.cancelled.get()&&trustedPage();}
    private void onMessage(WebView sender,androidx.webkit.WebMessageCompat message,Uri sourceOrigin,boolean isMainFrame,JavaScriptReplyProxy reply){
        // WebMessageListener callbacks are on the UI thread. Reject subframes,
        // ticket fragments, unexpected paths/origins and binary/oversized input.
        if(sender!=view||!trustedPage()||sourceOrigin==null||!CloudDocumentTransfer.trusted(origin,sourceOrigin.toString(),isMainFrame,view.getUrl()))return;
        String id=null,action=null;
        try {
            String raw=message.getData();
            if(raw==null||raw.length()>MAX_MESSAGE)return;
            JSONObject q=new JSONObject(raw);
            id=requiredString(q,"id");action=requiredString(q,"action");
            if(!CloudDocumentTransfer.validId(id)||integer(q,"v")!=1)return;
            switch(action){
                case "begin":
                    keys(q,5);begin(id,requiredString(q,"name"),integer(q,"size"),reply);break;
                case "append":
                    keys(q,5);append(id,integer(q,"offset"),requiredString(q,"chunk"),reply);break;
                case "finish":
                    keys(q,3);finish(id,reply);break;
                case "cancel":
                    keys(q,3);cancel(id,reply);break;
                case "print":
                    keys(q,3);print(id,reply);break;
                default: fail(reply,id,action,"invalid");
            }
        }catch(Exception invalid){
            // A malformed request with the active ID fails closed, never affects
            // a different user's valid operation.
            if(operation!=null&&operation.id.equals(id))abort(operation,"invalid");
            if(CloudDocumentTransfer.validId(id)&&action!=null)fail(reply,id,action,"invalid");
        }
    }
    private static String requiredString(JSONObject q,String field)throws Exception{
        Object v=q.get(field);if(!(v instanceof String))throw new IOException("invalid");return (String)v;
    }
    private static long integer(JSONObject q,String field)throws Exception{
        Object v=q.get(field);if(!(v instanceof Integer)&&!(v instanceof Long))throw new IOException("integer");return ((Number)v).longValue();
    }
    private static void keys(JSONObject q,int count)throws IOException{if(q.length()!=count)throw new IOException("unexpected fields");}
    private static void answer(JavaScriptReplyProxy reply,String id,String action,boolean ok,String reason,Long offset,Boolean saved,Boolean opened){
        if(reply==null)return;
        try{
            JSONObject r=new JSONObject().put("v",1).put("id",id).put("action",action).put("ok",ok);
            if(reason!=null)r.put("reason",reason);if(offset!=null)r.put("offset",offset);if(saved!=null)r.put("saved",saved);if(opened!=null)r.put("opened",opened);
            reply.postMessage(r.toString());
        }catch(Exception ignored){}
    }
    private static void ok(JavaScriptReplyProxy reply,String id,String action){answer(reply,id,action,true,null,null,null,null);}
    private static void fail(JavaScriptReplyProxy reply,String id,String action,String why){answer(reply,id,action,false,why,null,null,null);}
    private void pending(Operation op,JavaScriptReplyProxy reply,String action){op.pendingReply=reply;op.pendingAction=action;}
    private void clearPending(Operation op){op.pendingReply=null;op.pendingAction=null;}
    private void touch(Operation op,long delay){
        if(op.timeout!=null)handler.removeCallbacks(op.timeout);
        op.timeout=()->{if(operation==op)abort(op,"timeout");};handler.postDelayed(op.timeout,delay);
    }
    private Operation require(String id,Stage stage)throws IOException{
        Operation op=operation;if(op==null||!op.id.equals(id)||op.stage!=stage||!current(op))throw new IOException("inactive");return op;
    }
    private boolean busy(){return operation!=null||pendingSafId!=null||writingOutstanding;}
    private void begin(String id,String name,long size,JavaScriptReplyProxy reply){
        if(busy()){fail(reply,id,"begin","busy");return;}
        if(CloudDocumentTransfer.mimeFor(name)==null||size<5||size>CloudDocumentTransfer.MAX){fail(reply,id,"begin","invalid");return;}
        Operation op=new Operation(id,Stage.CONFIRM_SAVE);operation=op;pending(op,reply,"begin");touch(op,USER_TIMEOUT);
        confirm(op,"Enregistrer le document ? / \u062d\u0641\u0638 \u0627\u0644\u0645\u0633\u062a\u0646\u062f\u061f\n"+name,()->{
            try{
                if(!current(op))throw new IOException("inactive");
                op.transfer=new CloudDocumentTransfer(cache);op.transfer.begin(id,name,size);op.stage=Stage.RECEIVING;
                clearPending(op);touch(op,TRANSFER_TIMEOUT);ok(reply,id,"begin");
            }catch(Exception e){abort(op,"failed");}
        });
    }
    private void confirm(Operation op,String prompt,Runnable yes){
        if(!current(op)){abort(op,"inactive");return;}
        try{
            AlertDialog d=new AlertDialog.Builder(activity).setMessage(prompt)
                .setNegativeButton(android.R.string.cancel,(dialog,which)->abort(op,"cancelled"))
                .setPositiveButton(android.R.string.ok,(dialog,which)->{op.dialog=null;if(current(op))yes.run();else abort(op,"inactive");})
                .setOnCancelListener(dialog->abort(op,"cancelled")).create();
            op.dialog=d;d.show();
        }catch(RuntimeException e){abort(op,"failed");}
    }
    private void append(String id,long offset,String data,JavaScriptReplyProxy reply)throws IOException{
        Operation op=require(id,Stage.RECEIVING);
        long next=op.transfer.append(id,offset,data);touch(op,TRANSFER_TIMEOUT);
        answer(reply,id,"append",true,null,next,null,null);
    }
    private void finish(String id,JavaScriptReplyProxy reply)throws IOException{
        Operation op=require(id,Stage.RECEIVING);op.transfer.seal(id);op.stage=Stage.PICKING;pending(op,reply,"finish");touch(op,USER_TIMEOUT);
        Intent pick=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(op.transfer.mime(id)).putExtra(Intent.EXTRA_TITLE,op.transfer.name(id))
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        pendingSafId=id;
        try{activity.startActivityForResult(pick,SAF_REQUEST);}catch(RuntimeException e){pendingSafId=null;abort(op,"failed");}
    }
    boolean activityResult(int req,int result,Intent data){
        if(req!=SAF_REQUEST)return false;
        String waiting=pendingSafId;pendingSafId=null;
        Operation op=operation;
        // A stale SAF result cannot be accepted by a later operation. Its URI is
        // never used, including a deletion, when no live operation owns it.
        if(waiting==null||op==null||!op.id.equals(waiting)||op.stage!=Stage.PICKING||!current(op)){if(op!=null&&op.id.equals(waiting))abort(op,"inactive");return true;}
        if(result!=Activity.RESULT_OK){abort(op,"cancelled");return true;}
        Uri uri=data==null?null:data.getData();
        try{
            if(uri==null||!"content".equals(uri.getScheme())||uri.getAuthority()==null||!DocumentsContract.isDocumentUri(activity,uri)||
                (data.getFlags()&Intent.FLAG_GRANT_WRITE_URI_PERMISSION)==0||activity.checkUriPermission(uri,android.os.Process.myPid(),android.os.Process.myUid(),Intent.FLAG_GRANT_WRITE_URI_PERMISSION)!=PackageManager.PERMISSION_GRANTED){abort(op,"invalid");return true;}
        }catch(RuntimeException invalid){abort(op,"invalid");return true;}
        try{
            File file=op.transfer.file(op.id);long expected=file.length();op.stage=Stage.WRITING;writingOutstanding=true;touch(op,USER_TIMEOUT);
            // Only the SAF-created URI chosen by the user is written. No
            // persisted grants, JS destinations, arbitrary read or local DB API.
            try{new Thread(()->writeSaf(op,file,expected,uri),"canonical-document-saf").start();}catch(RuntimeException cannotStart){op.stage=Stage.PICKING;writingOutstanding=false;throw cannotStart;}
        }catch(Exception e){abort(op,"failed");}
        return true;
    }
    private void writeSaf(Operation op,File file,long expected,Uri uri){
        boolean saved=false;long written=0;
        try{
            if(op.cancelled.get())throw new IOException("cancelled");
            try(FileInputStream in=new FileInputStream(file);OutputStream out=activity.getContentResolver().openOutputStream(uri,"w")){
                if(out==null)throw new IOException("provider");
                byte[] buffer=new byte[65536];int count;
                while((count=in.read(buffer))!=-1){if(op.cancelled.get()||written+count>expected)throw new IOException("cancelled");out.write(buffer,0,count);written+=count;}
                out.flush();if(written!=expected||op.cancelled.get())throw new IOException("incomplete");
            }
            saved=!op.cancelled.get();
        }catch(Exception ignored){}
        finally{
            // ACTION_CREATE_DOCUMENT creates a new document (never overwrites).
            // Best effort cleanup of an incomplete newly created file; never
            // delete an arbitrary or previously selected destination.
            if(!saved)try{DocumentsContract.deleteDocument(activity.getContentResolver(),uri);}catch(Exception ignored){}
            op.transfer.close();
        }
        final boolean result=saved;
        handler.post(()->{writingOutstanding=false;if(operation!=op)return;if(!current(op)||!result){abort(op,"failed");return;}
            answer(op.pendingReply,op.id,"finish",true,null,null,true,null);clearPending(op);release(op,false);
        });
    }
    private void print(String id,JavaScriptReplyProxy reply){
        if(busy()){fail(reply,id,"print","busy");return;}
        Operation op=new Operation(id,Stage.CONFIRM_PRINT);operation=op;pending(op,reply,"print");touch(op,USER_TIMEOUT);
        confirm(op,"Imprimer le document ? / \u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u0645\u0633\u062a\u0646\u062f\u061f",()->{
            try{
                if(!current(op))throw new IOException("inactive");
                PrintManager manager=(PrintManager)activity.getSystemService(Activity.PRINT_SERVICE);if(manager==null)throw new IOException("print unavailable");
                PrintDocumentAdapter delegate=view.createPrintDocumentAdapter("AlKarna");op.stage=Stage.PRINTING;
                // Keep the print DOM alive until the system adapter is finished;
                // do not describe a spooler job as a successful physical print.
                PrintDocumentAdapter adapter=new PrintDocumentAdapter(){
                    @Override public void onStart(){if(current(op))delegate.onStart();}
                    @Override public void onLayout(PrintAttributes oldAttr,PrintAttributes newAttr,CancellationSignal cancellation,LayoutResultCallback callback,Bundle extra){
                        if(!current(op)||cancellation.isCanceled()){callback.onLayoutCancelled();return;}
                        delegate.onLayout(oldAttr,newAttr,cancellation,callback,extra);
                    }
                    @Override public void onWrite(PageRange[] pages,ParcelFileDescriptor destination,CancellationSignal cancellation,WriteResultCallback callback){
                        if(!current(op)||cancellation.isCanceled()){callback.onWriteCancelled();return;}
                        delegate.onWrite(pages,destination,cancellation,callback);
                    }
                    @Override public void onFinish(){
                        boolean finished=true;try{delegate.onFinish();}catch(RuntimeException e){finished=false;}final boolean okFinish=finished;handler.post(()->{
                            if(operation!=op)return;if(!current(op)||!okFinish){abort(op,"failed");return;}
                            answer(op.pendingReply,op.id,"print",true,null,null,null,true);clearPending(op);release(op,false);
                        });
                    }
                };
                op.printJob=manager.print("AlKarna",adapter,null);touch(op,USER_TIMEOUT);
            }catch(Exception e){abort(op,"failed");}
        });
    }
    private void cancel(String id,JavaScriptReplyProxy reply){
        Operation op=operation;
        if(op==null||!op.id.equals(id)){fail(reply,id,"cancel","inactive");return;}
        abort(op,"cancelled");ok(reply,id,"cancel");
    }
    private void abort(Operation op,String reason){
        if(operation!=op)return;fail(op.pendingReply,op.id,op.pendingAction,reason);clearPending(op);release(op,true);
    }
    private void release(Operation op,boolean cancel){
        if(operation!=op)return;operation=null;
        if(cancel){op.cancelled.set(true);if(op.id.equals(pendingSafId))try{activity.finishActivity(SAF_REQUEST);}catch(RuntimeException ignored){}}
        if(op.timeout!=null)handler.removeCallbacks(op.timeout);
        if(op.dialog!=null){op.dialog.setOnCancelListener(null);op.dialog.dismiss();op.dialog=null;}
        if(cancel&&op.printJob!=null)try{op.printJob.cancel();}catch(RuntimeException ignored){}
        // The copying thread exclusively owns cleanup once WRITING begins.
        if(op.transfer!=null&&op.stage!=Stage.WRITING)op.transfer.close();
    }
    void pageChanged(){if(operation!=null)abort(operation,"navigation");}
    @Override public void close(){
        if(disposed)return;pageChanged();disposed=true;pendingSafId=null;
        try{WebViewCompat.removeWebMessageListener(view,NAME);}catch(RuntimeException ignored){}
    }
}
