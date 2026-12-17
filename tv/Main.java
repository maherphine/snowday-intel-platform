package home.snowday.intel;
import android.app.Activity;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import android.net.Uri;
import android.util.Log;
import java.io.*;
import java.net.*;
import javax.net.ssl.*;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;

public class Main extends Activity {
  private WebView page;
  private static final String HOST="appassets.androidplatform.net";
  private WebResourceResponse backend(String endpoint) throws Exception {
    KeyStore store=KeyStore.getInstance(KeyStore.getDefaultType());
    store.load(null,null);
    try(InputStream cert=getAssets().open("home.pem")){
      store.setCertificateEntry("home",CertificateFactory.getInstance("X.509").generateCertificate(cert));
    }
    TrustManagerFactory tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
    tm.init(store);
    SSLContext ctx=SSLContext.getInstance("TLS");
    ctx.init(null,tm.getTrustManagers(),null);
    String host;
    try(BufferedReader reader=new BufferedReader(new InputStreamReader(getAssets().open("home.txt")))){
      host=reader.readLine();
    }
    for(String address:new String[]{host,"127.0.0.1"}){
      try{
        HttpsURLConnection c=(HttpsURLConnection)new URL("https://"+address+":8092"+endpoint).openConnection();
        c.setSSLSocketFactory(ctx.getSocketFactory());
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(2200);c.setReadTimeout(2500);
        int status=c.getResponseCode();
        if(status==200){
          Log.i("SnowDayTV","Home feed "+endpoint+" returned HTTP 200; bytes="+c.getContentLengthLong());
          boolean radar=endpoint.equals("/radar-loop");
          return new WebResourceResponse(radar?"image/gif":"application/json",radar?null:"UTF-8",200,"OK",headers(c),c.getInputStream());
        }
        Log.w("SnowDayTV","Home feed "+endpoint+" returned HTTP "+status);
        c.disconnect();
      }catch(IOException error){
        Log.w("SnowDayTV","Home feed "+endpoint+" failed: "+error.getClass().getSimpleName()+": "+error.getMessage());
      }
    }
    throw new IOException();
  }
  private java.util.Map<String,String> headers(HttpURLConnection connection) {
    java.util.Map<String,String> headers=new java.util.HashMap<>();
    headers.put("Cache-Control","no-store");
    String updated=connection.getHeaderField("Last-Modified");
    if(updated!=null)headers.put("Last-Modified",updated);
    return headers;
  }
  private WebResourceResponse serve(Uri uri) {
    try {
      if (!HOST.equals(uri.getHost()) || !"https".equals(uri.getScheme())) throw new IOException();
      String path=uri.getPath();
      if(path.equals("/backend") || path.equals("/roads-map") || path.equals("/radar-loop"))return backend(path);
      if(path.matches("/[a-zA-Z0-9_-]+\\.(mjs|html|css)")) {
        return new WebResourceResponse(path.endsWith("html")?"text/html":path.endsWith("css")?"text/css":"text/javascript","UTF-8",getAssets().open(path.substring(1)));
      }
      String url;
      if(path.equals("/closures")) url="https://www.ksdk.com/closings";
      else if(path.equals("/roads")) url="https://traveler.modot.org/tisreport";
      else if(path.equals("/radar")) url="https://radar.weather.gov/ridge/standard/KLSX_loop.gif";
      else if(path.startsWith("/nws/") && !path.contains("..") && path.matches("/nws/[a-zA-Z0-9.,/-]+"))
        url="https://api.weather.gov"+path.substring(4);
      else throw new IOException();
      HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection();
      c.setConnectTimeout(10000); c.setReadTimeout(12000);
      c.setInstanceFollowRedirects(false);
      c.setRequestProperty("User-Agent","SnowDayIntel/TV1.0 personal weather dashboard");
      if(c.getResponseCode()!=200)throw new IOException();
      return new WebResourceResponse(path.equals("/radar")?"image/gif":"text/plain",path.equals("/radar")?null:"UTF-8",200,"OK",headers(c),c.getInputStream());
    } catch(Exception ex) {
      Log.w("SnowDayTV","Request "+uri.getPath()+" failed: "+ex.getClass().getSimpleName()+": "+ex.getMessage());
      return new WebResourceResponse("text/plain","UTF-8",503,"Unavailable",null,new ByteArrayInputStream(new byte[0]));
    }
  }
  @Override public void onCreate(Bundle b) {
    super.onCreate(b);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    page=new WebView(this);
    page.setBackgroundColor(0xff0b1420);
    WebSettings settings=page.getSettings();
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setDomStorageEnabled(true);
    settings.setJavaScriptEnabled(true);
    page.setWebChromeClient(new WebChromeClient(){
      @Override public boolean onConsoleMessage(ConsoleMessage message){
        String line=message.message()+" ("+message.sourceId()+":"+message.lineNumber()+")";
        if(message.messageLevel()==ConsoleMessage.MessageLevel.ERROR)Log.e("SnowDayTVJS",line);
        else Log.d("SnowDayTVJS",line);
        return true;
      }
    });
    page.setWebViewClient(new WebViewClient(){
      @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r){return true;}
      @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r){return serve(r.getUrl());}
    });
    setContentView(page);
    page.loadUrl("https://"+HOST+"/index.html");
  }
  @Override public boolean onKeyDown(int code, KeyEvent e){
    if(code==KeyEvent.KEYCODE_DPAD_UP||code==KeyEvent.KEYCODE_DPAD_DOWN){
      if(e.getRepeatCount()==0)page.evaluateJavascript("window.rotate && window.rotate("+(code==KeyEvent.KEYCODE_DPAD_UP?-1:1)+")",null);
      return true;
    }
    if(code==KeyEvent.KEYCODE_DPAD_LEFT||code==KeyEvent.KEYCODE_DPAD_RIGHT){
      if(e.getRepeatCount()==0)page.evaluateJavascript("window.rotate && window.rotate("+(code==KeyEvent.KEYCODE_DPAD_LEFT?-1:1)+")",null);
      return true;
    }
    if(code==KeyEvent.KEYCODE_DPAD_CENTER || code==KeyEvent.KEYCODE_ENTER){
      if(e.getRepeatCount()==0)page.evaluateJavascript("window.refresh && window.refresh()",null);
      return true;
    }
    return super.onKeyDown(code,e);
  }
  @Override public void onPause(){page.onPause();super.onPause();}
  @Override public void onResume(){super.onResume();page.onResume();page.evaluateJavascript("window.refresh && window.refresh()",null);}
  @Override public void onDestroy(){page.destroy();super.onDestroy();}
}
