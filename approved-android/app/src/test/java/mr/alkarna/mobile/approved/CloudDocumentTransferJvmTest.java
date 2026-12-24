package mr.alkarna.mobile.approved;

import org.junit.Test;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Base64;
import java.nio.charset.StandardCharsets;

public final class CloudDocumentTransferJvmTest {
    private static int count=0;
    static void check(boolean value){count++;if(!value)throw new AssertionError("Check "+count);}
    interface Work {void run()throws IOException;}
    static void denied(Work work){try{work.run();throw new AssertionError("Invalid request accepted");}catch(IOException expected){count++;}}
    static String b64(byte[] bytes){return Base64.getEncoder().encodeToString(bytes);}
    @Test public void exactProtocolBytesOriginsAndCleanup()throws Exception{
        count=0;
        String origin="https://www.alkarne.online",page=origin+CloudDocumentTransfer.PAGE;
        check(CloudDocumentTransfer.trusted(origin,origin,true,page));
        check(CloudDocumentTransfer.trusted(origin,origin+"/",true,page));
        check(!CloudDocumentTransfer.trusted(origin,origin,false,page));
        for(String bad:new String[]{"https://www.alkarne.online.evil","https://evil@www.alkarne.online",origin+":443",origin+"/v7/pos",origin+"?x=1",origin+"#a","http://www.alkarne.online"})
            check(!CloudDocumentTransfer.trusted(origin,bad,true,page));
        for(String bad:new String[]{page+"#ticket=aaaaaaaa",page+"?x=1",origin+"/mobile/android/canonical/../canonical/canonical.html",origin+"/mobile/android/canonical/%63anonical.html",origin+"/v7/pos",page+"/","file://"+page})
            check(!CloudDocumentTransfer.trusted(origin,origin,true,bad));
        final String id="ab012345-1234-1234-1234-123456789abc";
        final String other="ab012345-1234-1234-1234-123456789def";
        File cache=Files.createTempDirectory("canonical-transfer-fixture-").toFile();
        try(CloudDocumentTransfer t=new CloudDocumentTransfer(cache)){
            for(String name:new String[]{"../bad.pdf","sub/file.pdf","test.json","test.exe",".hidden.pdf","evil..pdf","name.PDF","x".repeat(141)+".pdf"})
                denied(()->t.begin(id,name,10));
            denied(()->t.begin("not-id","x.pdf",10));denied(()->t.begin(id,"x.pdf",CloudDocumentTransfer.MAX+1));
            byte[] pdf="%PDF-1.4\nsynthetic".getBytes(StandardCharsets.UTF_8);
            t.begin(id,"report.pdf",pdf.length);check(t.busy());
            denied(()->t.begin(other,"report.xlsx",12));
            denied(()->t.append(other,0,b64(pdf)));check(t.busy());
            check(t.append(id,0,b64(pdf))==pdf.length);t.seal(id);
            check(t.name(id).equals("report.pdf"));check(t.mime(id).equals("application/pdf"));
            check(java.util.Arrays.equals(pdf,Files.readAllBytes(t.file(id).toPath())));
            denied(()->t.append(id,pdf.length,"AA=="));
            t.cancel(id);check(!t.busy());check(cache.list().length==0);
            byte[] zip=new byte[]{'P','K',3,4,5,6,7,8,9};
            t.begin(id,"journal.xlsx",zip.length);check(t.append(id,0,b64(zip))==zip.length);t.seal(id);
            check(t.mime(id).endsWith("spreadsheetml.sheet"));check(java.util.Arrays.equals(zip,Files.readAllBytes(t.file(id).toPath())));t.close();
            t.begin(id,"journal.xlsx",zip.length);denied(()->t.append(id,0,b64(pdf)));check(!t.busy());
            t.begin(id,"bad.pdf",pdf.length);denied(()->t.append(id,1,b64(pdf)));check(!t.busy());
            t.begin(id,"truncated.pdf",pdf.length+1);t.append(id,0,b64(pdf));denied(()->t.seal(id));check(!t.busy());
            t.begin(id,"bad.pdf",pdf.length);denied(()->t.append(id,0,"%%%="));check(!t.busy());
        }finally{cache.delete();}
        org.junit.Assert.assertEquals(49,count);
    }
}
