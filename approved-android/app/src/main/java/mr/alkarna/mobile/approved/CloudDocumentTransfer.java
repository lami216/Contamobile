package mr.alkarna.mobile.approved;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.URI;
import java.util.Base64;

/** Isolated, origin-gated and bounded PDF/XLSX staging. Does not access a user-selected path. */
final class CloudDocumentTransfer implements AutoCloseable {
    static final int CHUNK = 49152;
    static final long MAX = 64L * 1024 * 1024;
    static final String PAGE = "/mobile/android/canonical/canonical.html";
    private final File privateCache;
    private File file;
    private FileOutputStream stream;
    private String id, name, mime;
    private long size, offset;
    private boolean sealed;
    CloudDocumentTransfer(File privateCache){this.privateCache=privateCache;}
    static boolean trusted(String expectedOrigin, String sourceOrigin, boolean mainFrame, String currentPage){
        if(!mainFrame||expectedOrigin==null||sourceOrigin==null||currentPage==null)return false;
        try{
            URI expected=URI.create(expectedOrigin), source=URI.create(sourceOrigin), page=URI.create(currentPage);
            return exactOrigin(expected,expected)&&exactOrigin(expected,source)
                && (source.getRawPath().isEmpty()||"/".equals(source.getRawPath()))
                && exactOrigin(expected,page)&&PAGE.equals(page.getRawPath());
        }catch(RuntimeException e){return false;}
    }
    private static boolean exactOrigin(URI expected,URI actual){
        return "https".equals(expected.getScheme())&&expected.getRawAuthority()!=null
            && "https".equals(actual.getScheme())&&expected.getRawAuthority().equals(actual.getRawAuthority())
            && actual.getRawUserInfo()==null&&actual.getRawQuery()==null&&actual.getRawFragment()==null;
    }
    static boolean validId(String value){
        return value!=null&&value.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}");
    }
    static String mimeFor(String fileName){
        if(fileName==null||!fileName.matches("[A-Za-z0-9_-][A-Za-z0-9_.-]{0,139}")||fileName.contains(".."))return null;
        if(fileName.endsWith(".pdf"))return "application/pdf";
        if(fileName.endsWith(".xlsx"))return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        return null;
    }
    boolean busy(){return file!=null;}
    void begin(String value,String fileName,long expectedSize)throws IOException{
        String type=mimeFor(fileName);
        if(busy()||!validId(value)||type==null||expectedSize<5||expectedSize>MAX)throw invalid();
        File temp=File.createTempFile("canonical-document-",".tmp",privateCache);
        try {stream=new FileOutputStream(temp);}catch(IOException e){temp.delete();throw e;}
        file=temp;id=value;name=fileName;mime=type;size=expectedSize;offset=0;sealed=false;
    }
    long append(String value,long expectedOffset,String encoded)throws IOException{
        require(value,false);
        try{
            if(expectedOffset!=offset||encoded==null||encoded.length()<4||encoded.length()>CHUNK/3*4||encoded.length()%4!=0)throw invalid();
            byte[] bytes=Base64.getDecoder().decode(encoded);
            if(bytes.length<1||bytes.length>CHUNK||offset+bytes.length>size||
                !Base64.getEncoder().encodeToString(bytes).equals(encoded))throw invalid();
            if(offset==0){
                boolean header=mime.equals("application/pdf")?bytes.length>=5&&bytes[0]=='%'&&bytes[1]=='P'&&bytes[2]=='D'&&bytes[3]=='F'&&bytes[4]=='-':
                    bytes.length>=4&&bytes[0]=='P'&&bytes[1]=='K'&&bytes[2]==3&&bytes[3]==4;
                if(!header)throw invalid();
            }
            stream.write(bytes);offset+=bytes.length;return offset;
        }catch(IllegalArgumentException e){close();throw invalid();}
        catch(IOException e){close();throw e;}
    }
    void seal(String value)throws IOException{
        require(value,false);
        try{
            if(offset!=size)throw invalid();
            stream.getFD().sync();stream.close();stream=null;sealed=true;
        }catch(IOException e){close();throw e;}
    }
    File file(String value)throws IOException{require(value,true);return file;}
    String name(String value)throws IOException{require(value,true);return name;}
    String mime(String value)throws IOException{require(value,true);return mime;}
    void cancel(String value)throws IOException{if(!busy()||!id.equals(value))throw invalid();close();}
    private void require(String value,boolean closed)throws IOException{
        if(!busy()||!id.equals(value)||sealed!=closed)throw invalid();
    }
    private static IOException invalid(){return new IOException("Invalid document request");}
    @Override public void close(){
        if(stream!=null)try{stream.close();}catch(IOException ignored){}
        if(file!=null)file.delete();
        stream=null;file=null;id=null;name=null;mime=null;size=offset=0;sealed=false;
    }
}
