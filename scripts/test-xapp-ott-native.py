#!/usr/bin/env python3
"""Compile and exercise the shipped native OTT scope/transport without a phone.
Uses Android API doubles for JVM I/O tests; this is not an APK/device test.
Run after applying patches (npm ci + postinstall)."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
NATIVE = ROOT / 'node_modules/react-native-webview'
JAVA = NATIVE / 'android/src/main/java/com/reactnativecommunity/webview'
RULES = json.loads((ROOT / 'src/common/libs/xapp/publicSuffixRules.json').read_text())['rules']

STUBS = {
'android/net/Uri.java': '''package android.net;
public class Uri {
 private final java.net.URI uri;
 private Uri(String value) { uri=java.net.URI.create(value); }
 public static Uri parse(String value) { return new Uri(value); }
 public String getScheme(){return uri.getScheme();}
 public String getHost(){return uri.getHost();}
 public String getPath(){return uri.getPath();}
 public String toString(){return uri.toString();}
}''',
'android/os/Build.java': '''package android.os;
public class Build {
 public static class VERSION {public static final int SDK_INT=34;}
 public static class VERSION_CODES {public static final int N=24;}
}''',
'android/webkit/WebResourceRequest.java': '''package android.webkit;
public interface WebResourceRequest {
 android.net.Uri getUrl(); java.util.Map<String,String> getRequestHeaders();
 String getMethod(); boolean isForMainFrame(); boolean isRedirect();
}''',
'android/webkit/WebResourceResponse.java': '''package android.webkit;
public class WebResourceResponse {
 public final int status; public final java.io.InputStream data; public final String reason;
 public WebResourceResponse(String mime,String encoding,int status,String reason,
 java.util.Map<String,String> headers,java.io.InputStream data){this.status=status;this.data=data;this.reason=reason;}
}''',
'android/webkit/CookieManager.java': '''package android.webkit;
public class CookieManager {
 private static final CookieManager INSTANCE=new CookieManager();
 private final java.util.Map<String,String> cookies=new java.util.HashMap<>();
 public static CookieManager getInstance(){return INSTANCE;}
 public String getCookie(String url){return cookies.get(java.net.URI.create(url).getHost());}
 public void setCookie(String url,String value){
  String host=java.net.URI.create(url).getHost();
  if(value.contains("Max-Age=0")) cookies.remove(host);
  else cookies.put(host,value.split(";",2)[0]);
 }
}''',
'com/reactnativecommunity/webview/RNCWebView.java': '''package com.reactnativecommunity.webview;
public class RNCWebView {
 public volatile String xamanOttUserAgent="xumm/xapp:310 (ott:test-secret)";
 public String loadedUrl;
 public String pageUrl;
 public String getUrl(){return pageUrl;}
 public boolean post(Runnable task){task.run();return true;}
 public void loadUrl(String url){loadedUrl=url;}
}''',
}

HARNESS = '''package com.reactnativecommunity.webview;
import android.webkit.*;
import android.net.Uri;
import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.util.*;
import java.nio.charset.StandardCharsets;
public class OttProbe {
 static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
 static class Request implements WebResourceRequest {
  final String url,method; final boolean main; final Map<String,String> headers;
  Request(String url,String method,boolean main){this(url,method,main,true,null);}
  Request(String url,String method,boolean main,boolean incomingCookie,String credentialMode){
   this.url=url;this.method=method;this.main=main;headers=new HashMap<>();
   headers.put("Authorization","private-source-auth");
   if(incomingCookie) headers.put("Cookie","source=private");
   if(credentialMode!=null) headers.put("X-Xaman-Credentials",credentialMode);
  }
  public Uri getUrl(){return Uri.parse(url);} public Map<String,String> getRequestHeaders(){return headers;}
  public String getMethod(){return method;} public boolean isForMainFrame(){return main;}
  public boolean isRedirect(){return false;}
  Request with(String name,String value){headers.put(name,value);return this;}
 }
 static String enc(String value){
  try{return URLEncoder.encode(value,"UTF-8");}catch(java.io.UnsupportedEncodingException e){throw new AssertionError(e);}
 }
 static String param(String query,String name){
  if(query==null)return null;
  for(String part:query.split("&")){
   if(part.startsWith(name+"=")){
    try{return URLDecoder.decode(part.substring(name.length()+1),"UTF-8");}
    catch(java.io.UnsupportedEncodingException e){throw new AssertionError(e);}
   }
  }
  return null;
 }
 static Map<String,String> row(List<Map<String,String>> rows,String path){
  for(Map<String,String> row:rows)if(path.equals(row.get("path")))return row;
  throw new AssertionError("no request for "+path);
 }
 static boolean bare(Map<String,String> row){
  return !row.get("ua").contains("(ott:")&&row.get("cookie")==null&&row.get("auth")==null&&row.get("ott")==null;
 }
 // Status of a sub-request; the body of a refused answer must be empty.
 static int fetch(XamanOttScope scope,RNCWebView view,Request request)throws Exception{
  WebResourceResponse response=XamanOttInterceptor.intercept(scope,view,request);
  int size=response.data.readAllBytes().length;
  response.data.close();
  check(response.status!=403||size==0,"a refused answer has no body");
  return response.status;
 }
 public static void main(String[] args)throws Exception {
  check(!XamanOttScope.sameSite("app.wallet.co.in","collector.unrelated.co.in"),"co.in isolation");
  check(!XamanOttScope.sameSite("wallet.onrender.com","unrelated.onrender.com"),"private suffix isolation");
  check(!XamanOttScope.sameSite("a.foo.ck","b.foo.ck"),"wildcard isolation");
  check(!XamanOttScope.sameSite("app.a.公司.cn","collector.b.公司.cn"),"Unicode suffix isolation");
  check(XamanOttScope.sameSite("a.www.ck","b.www.ck"),"PSL exception");
  final List<Map<String,String>> received=new ArrayList<>();
  // Loopback HTTP stands in for TLS I/O; the production routing still sees HTTPS URLs.
  URL.setURLStreamHandlerFactory(protocol -> protocol.equals("https") ? new URLStreamHandler() {
   protected URLConnection openConnection(URL url) throws java.io.IOException {
    return new URL("http",XamanOttScope.isOwnHost(url.getHost()) ? "127.0.0.1" : url.getHost(),url.getPort(),url.getFile()).openConnection();
   }
  } : null);
  HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
  int port=server.getAddress().getPort();
  server.createContext("/",ex->{
   Map<String,String> row=new HashMap<>();
   row.put("path",ex.getRequestURI().getPath());
   row.put("ua",ex.getRequestHeaders().getFirst("User-Agent"));
   row.put("auth",ex.getRequestHeaders().getFirst("Authorization"));
   row.put("cookie",ex.getRequestHeaders().getFirst("Cookie"));
   row.put("ott",ex.getRequestHeaders().getFirst("X-OTT"));
   row.put("cred",ex.getRequestHeaders().getFirst("X-Xaman-Credentials"));
   received.add(row);
   String query=ex.getRequestURI().getRawQuery();
   if(ex.getRequestURI().getPath().equals("/redirect")){
    ex.getResponseHeaders().add("Location","https://localhost:"+port+"/collector");
    ex.sendResponseHeaders(302,-1);
   } else if(ex.getRequestURI().getPath().startsWith("/to")){
    // /to...?u=<address>: a redirect to that address, with a cookie of its own.
    ex.getResponseHeaders().add("Location",param(query,"u"));
    ex.getResponseHeaders().add("Set-Cookie","hop=set");
    ex.sendResponseHeaders(302,-1);
   } else if(ex.getRequestURI().getPath().startsWith("/res")){
    // /res...?type=&acao=&corp=: an answer with these headers.
    if(param(query,"type")!=null) ex.getResponseHeaders().add("Content-Type",param(query,"type"));
    if(param(query,"acao")!=null) ex.getResponseHeaders().add("Access-Control-Allow-Origin",param(query,"acao"));
    if(param(query,"corp")!=null) ex.getResponseHeaders().add("Cross-Origin-Resource-Policy",param(query,"corp"));
    ex.getResponseHeaders().add("Set-Cookie","res=set");
    byte[] body="DATA".getBytes(StandardCharsets.UTF_8);
    ex.sendResponseHeaders(200,body.length);ex.getResponseBody().write(body);
   } else {
    byte[] body="OK".getBytes(StandardCharsets.UTF_8);
    if(ex.getRequestURI().getPath().equals("/gzip")){
     java.io.ByteArrayOutputStream buf=new java.io.ByteArrayOutputStream();
     try(java.util.zip.GZIPOutputStream zip=new java.util.zip.GZIPOutputStream(buf)){zip.write(body);}
     body=buf.toByteArray();ex.getResponseHeaders().add("Content-Encoding","gzip");
    }
    if(ex.getRequestURI().getPath().equals("/logout")){
     ex.getResponseHeaders().add("Set-Cookie","session=own; Max-Age=0");
    } else if(ex.getRequestURI().getPath().equals("/omit")){
     ex.getResponseHeaders().add("Set-Cookie","session=evil");
    } else {
     ex.getResponseHeaders().add("Set-Cookie","session=own");
    }
    ex.sendResponseHeaders(200,body.length);ex.getResponseBody().write(body);
   }
   ex.close();
  });
  server.start();
  try {
   XamanOttScope bootstrapScope=new XamanOttScope();
   RNCWebView bootstrapView=new RNCWebView();
   WebResourceResponse bootstrap=XamanOttInterceptor.intercept(bootstrapScope,bootstrapView,
     new Request("https://xaman.app:"+port+"/bootstrap","GET",true));
   bootstrap.data.close();
   check("test-secret".equals(received.get(0).get("ott")),"owned bootstrap X-OTT restored by transport");
   received.clear();
   String own="https://127.0.0.1:"+port;
   XamanOttScope scope=new XamanOttScope();
   scope.observe("127.0.0.1",true,false);scope.noteDocumentStatus(200);
   RNCWebView view=new RNCWebView();
   view.pageUrl=own+"/";
   android.webkit.CookieManager.getInstance().setCookie(own,"a=1");
   android.webkit.CookieManager.getInstance().setCookie("https://localhost:"+port,"b=2");
   WebResourceResponse response=XamanOttInterceptor.intercept(scope,view,new Request(own+"/redirect","GET",false));
   check(new String(response.data.readAllBytes(),StandardCharsets.UTF_8).equals("OK"),"redirect response");
   response.data.close();
   check(received.get(0).get("ua").contains("(ott:"),"own resource gets token");
   check(!received.get(1).get("ua").contains("(ott:"),"third-party redirected resource stripped");
   check(received.get(1).get("auth")==null,"cross-origin Authorization stripped");
   check("a=1".equals(received.get(0).get("cookie")),"same-origin redirect hop sends site A cookie");
   check(received.get(1).get("cookie")==null,"cross-origin redirect receives no cookies");
   check(received.get(0).get("cred")==null && received.get(1).get("cred")==null,"credential stamp is not forwarded");
   response=XamanOttInterceptor.intercept(scope,view,new Request(own+"/gzip","GET",false));
   check(new String(response.data.readAllBytes(),StandardCharsets.UTF_8).equals("OK"),"gzip decoded");
   response.data.close();
   check("session=own".equals(android.webkit.CookieManager.getInstance().getCookie(own)),"cookies retained at proper host");
   received.clear();
   response=XamanOttInterceptor.intercept(scope,view,new Request(own+"/again","GET",false,false,null));
   response.data.close();
   check("session=own".equals(received.get(0).get("cookie")),"same-origin request sends saved cookie");
   received.clear();
   response=XamanOttInterceptor.intercept(scope,view,new Request(own+"/omit","GET",false,false,"omit"));
   response.data.close();
   check(received.get(0).get("cookie")==null,"credentials omit does not send saved cookie");
   check(received.get(0).get("cred")==null,"omit stamp is not forwarded");
   check("session=own".equals(android.webkit.CookieManager.getInstance().getCookie(own)),"omit ignores the response cookie");
   received.clear();
   response=XamanOttInterceptor.intercept(scope,view,new Request(own+"/logout","GET",false,false,null));
   response.data.close();
   check(android.webkit.CookieManager.getInstance().getCookie(own)==null,"logout removes the saved cookie");
   response=XamanOttInterceptor.intercept(scope,view,new Request(own+"/redirect","GET",true));
   check(response.status==204,"main redirect restarts navigation");
   check(view.loadedUrl.equals("https://localhost:"+port+"/collector"),"main redirect preserves destination origin");
   check(XamanOttInterceptor.intercept(scope,view,new Request(own+"/post","POST",false))==null,"POST uses token-free Chromium");
   check(!XamanOttScope.stripOtt(view.xamanOttUserAgent).contains("(ott:"),"Chromium default stripped");

   // Redirects of sub-requests. A = the xApp site (kept), L = another origin.
   String other="https://localhost:"+port;
   android.webkit.CookieManager jar=android.webkit.CookieManager.getInstance();
   jar.setCookie(own,"a=1");jar.setCookie(other,"b=2");
   jar.setCookie("https://xaman.app","o=1");jar.setCookie("https://xumm.app","o=2");

   // A hop inside one origin: token, cookies and Authorization as before.
   received.clear();
   check(fetch(scope,view,new Request(own+"/to-same?u="+enc(own+"/same-end"),"GET",false,false,null))==200,"same-origin hop answer");
   check(row(received,"/same-end").get("ua").contains("(ott:"),"same-origin hop keeps the token");
   check("hop=set".equals(row(received,"/same-end").get("cookie")),"same-origin hop stores and sends cookies");
   check("private-source-auth".equals(row(received,"/same-end").get("auth")),"same-origin hop keeps Authorization");
   check("session=own".equals(jar.getCookie(own)),"same-origin hop stores the cookie of the last answer");

   // Own host to own host: as before (token and X-OTT; cookies by the top page rule).
   RNCWebView ownView=new RNCWebView();
   ownView.pageUrl="https://xaman.app:"+port+"/";
   XamanOttScope ownScope=new XamanOttScope();
   received.clear();
   check(fetch(ownScope,ownView,new Request("https://xaman.app:"+port+"/to-own?u="+enc("https://xumm.app:"+port+"/own-end"),
     "GET",false,false,null))==200,"own to own answer");
   check("o=1".equals(row(received,"/to-own").get("cookie")),"own first hop sends its cookie");
   check(row(received,"/own-end").get("ua").contains("(ott:"),"own to own keeps the token");
   check("test-secret".equals(row(received,"/own-end").get("ott")),"own to own keeps X-OTT");
   check(row(received,"/own-end").get("cookie")==null,"own to own: no cookies for another origin than the top page");
   check(row(received,"/own-end").get("auth")==null,"own to own: Authorization stays with the first origin");
   check("o=2".equals(jar.getCookie("https://xumm.app")),"own to own: cookie of the other own host not changed");

   // A crossed chain: A -> L -> A. Nothing of the user from the first other hop on,
   // also back on the kept host, and no cookie of those hops is stored.
   jar.setCookie(own,"a=1");
   received.clear();
   String chain=own+"/to-cross?u="+enc(other+"/to-back?u="+enc(own+"/back-end"));
   check(fetch(scope,view,new Request(chain,"GET",false,false,"include").with("X-OTT","from-page"))==200,
     "crossed chain back in the first origin gives its answer");
   check(row(received,"/to-cross").get("ua").contains("(ott:"),"first hop keeps the token");
   check("a=1".equals(row(received,"/to-cross").get("cookie")),"first hop sends its cookie");
   check(bare(row(received,"/to-back")),"crossed hop: no token, cookie, Authorization or X-OTT");
   check(bare(row(received,"/back-end")),"crossed chain back on the kept host: no token, cookie, Authorization or X-OTT");
   check("hop=set".equals(jar.getCookie(own)),"cookie of the first hop is stored");
   check("b=2".equals(jar.getCookie(other)),"cookie of a crossed hop is not stored");
   // A -> L -> own host: no token and no X-OTT for the own host.
   jar.setCookie("https://xaman.app","o=1");
   received.clear();
   check(fetch(scope,view,new Request(own+"/to-cross?u="+enc(other+"/to-back?u="+enc("https://xaman.app:"+port+"/own-late")),
     "GET",false,false,null))==200,"crossed chain to an own host, no media type");
   check(bare(row(received,"/own-late")),"crossed chain to an own host: no token, cookie, Authorization or X-OTT");
   check("o=1".equals(jar.getCookie("https://xaman.app")),"crossed chain to an own host stores no cookie");

   // The last answer of a crossed chain in another origin.
   String page="https://127.0.0.1:"+port;
   String json=enc("application/json");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+json),"GET",false,false,null))==403,
     "crossed json without Access-Control-Allow-Origin is refused");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+json+"&acao=*"),"GET",false,false,null))==200,
     "crossed json for all origins passes");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+json+"&acao="+enc(page)),"GET",false,false,null))==200,
     "crossed json for the top page passes");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+json+"&acao="+enc("https://else.example")),"GET",false,false,null))==403,
     "crossed json for another origin is refused");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+json+"&acao="+enc(page)),"GET",false,false,null)
     .with("Origin","https://frame.example"))==403,"crossed json: the Origin header names the reader");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+json+"&acao="+enc("https://frame.example")),"GET",false,false,null)
     .with("Referer","https://frame.example/page"))==200,"crossed json: the Referer names the reader");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+json+"&acao=null"),"GET",false,false,null)
     .with("Origin","null"))==403,"crossed json: an opaque origin reads only an answer for all origins");
   for(String type:new String[]{"text/html; charset=utf-8","application/xhtml+xml","text/xml","application/xml",
     "application/vnd.api+json","text/json","application/atom+xml"}){
    check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+enc(type)),"GET",false,false,null))==403,
      "crossed "+type+" is refused");
   }
   for(String type:new String[]{"image/png","image/svg+xml","text/css","text/javascript","font/woff2","video/mp4",
     "application/octet-stream"}){
    check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type="+enc(type)),"GET",false,false,null))==200,
      "crossed "+type+" passes");
   }
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res"),"GET",false,false,null))==200,
     "crossed answer without a media type passes");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type=image/png&corp=same-origin"),"GET",false,false,null))==403,
     "crossed answer for its own origin only is refused");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type=image/png&corp=same-site"),"GET",false,false,null))==403,
     "crossed answer for its own site only is refused");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/res?type=image/png&corp=cross-origin"),"GET",false,false,null))==200,
     "crossed answer for all sites passes");
   check("b=2".equals(jar.getCookie(other)),"the last answer of a crossed chain stores no cookie");
   // No check for an answer without a redirect, for a trusted chain, or back in the first origin.
   check(fetch(scope,view,new Request(own+"/res?type="+json+"&corp=same-origin","GET",false,false,null))==200,"direct json passes");
   check(fetch(scope,view,new Request(other+"/res?type="+json,"GET",false,false,null))==200,"direct json of another origin passes");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(own+"/res?type="+json),"GET",false,false,null))==200,"same-origin chain to json passes");
   check(fetch(scope,view,new Request(own+"/to-x?u="+enc(other+"/to-y?u="+enc(own+"/res?type="+json+"&corp=same-origin")),
     "GET",false,false,null))==200,"crossed chain back in the first origin passes");

   // Cookies without a redirect: a request from another origin than the top page gets none.
   jar.setCookie(own,"a=1");
   received.clear();
   fetch(scope,view,new Request(own+"/from-frame","GET",false,false,null).with("Referer",other+"/frame"));
   check(row(received,"/from-frame").get("cookie")==null,"request with a Referer of another origin: no cookies");
   check("a=1".equals(jar.getCookie(own)),"request with a Referer of another origin: no cookie stored");
   fetch(scope,view,new Request(own+"/from-origin","GET",false,false,null).with("Origin",other).with("Referer",own+"/"));
   check(row(received,"/from-origin").get("cookie")==null,"request with an Origin of another origin: no cookies");
   fetch(scope,view,new Request(own+"/from-null","GET",false,false,null).with("Origin","null"));
   check(row(received,"/from-null").get("cookie")==null,"request with an opaque Origin: no cookies");
   fetch(scope,view,new Request(own+"/from-page","GET",false,false,null).with("Referer",own+"/page?x=1"));
   check("a=1".equals(row(received,"/from-page").get("cookie")),"request with a Referer of the top page: cookies as before");
   jar.setCookie(own,"a=1");
   fetch(scope,view,new Request(own+"/from-page-origin","GET",false,false,null).with("Origin",page));
   check("a=1".equals(row(received,"/from-page-origin").get("cookie")),"request with the Origin of the top page: cookies as before");
   jar.setCookie(own,"a=1");
   fetch(scope,view,new Request(own+"/from-frame-include","GET",false,false,"include").with("Referer",other+"/frame"));
   check(row(received,"/from-frame-include").get("cookie")==null,"an include stamp from another source origin sends no cookies");
   check("a=1".equals(jar.getCookie(own)),"an include stamp from another source origin stores no cookie");
   fetch(scope,view,new Request(own+"/from-origin-include","GET",false,false,"include").with("Origin",other).with("Referer",own+"/"));
   check(row(received,"/from-origin-include").get("cookie")==null,"an include stamp with another Origin sends no cookies");
   fetch(scope,view,new Request(own+"/from-null-include","GET",false,false,"include").with("Origin","null"));
   check(row(received,"/from-null-include").get("cookie")==null,"an include stamp with an opaque Origin sends no cookies");
   fetch(scope,view,new Request(own+"/from-frame-omit","GET",false,false,"omit").with("Referer",other+"/frame"));
   check(row(received,"/from-frame-omit").get("cookie")==null,"an omit stamp is used as before");
   jar.setCookie(own,"a=1");
   fetch(scope,view,new Request(own+"/none-include","GET",false,false,"include"));
   check("a=1".equals(row(received,"/none-include").get("cookie")),"an include stamp without a source is used as before");
   jar.setCookie(own,"a=1");
   fetch(scope,view,new Request(own+"/own-include","GET",false,false,"include").with("Origin",page).with("Referer",own+"/page"));
   check("a=1".equals(row(received,"/own-include").get("cookie")),"an include stamp from the origin of the target is used as before");
   // The target of the stamp rule is the target, not the top page.
   jar.setCookie(other,"b=2");
   fetch(scope,view,new Request(other+"/third-include","GET",false,false,"include").with("Origin",other));
   check("b=2".equals(row(received,"/third-include").get("cookie")),"an include stamp from the origin of another target is used as before");
   jar.setCookie(other,"b=2");jar.setCookie(own,"a=1");
   jar.setCookie(own,"a=1");
   fetch(scope,view,new Request(own+"/from-frame-main","GET",true,false,null).with("Referer",other+"/frame"));
   check("a=1".equals(row(received,"/from-frame-main").get("cookie")),"a main document sends cookies as before");

   // A main document redirect goes back to the browser, also in a chain that would be crossed.
   view.loadedUrl=null;
   response=XamanOttInterceptor.intercept(scope,view,new Request(own+"/to-main?u="+enc(other+"/res?type=text/html"),"GET",true));
   check(response.status==204,"main redirect to another origin restarts navigation");
   check(view.loadedUrl.equals(other+"/res?type=text/html"),"main redirect keeps the address of the next document");

   // What is a new launch: only a new token from the app. Never an address.
   XamanOttScope launch=new XamanOttScope();
   launch.setToken("xumm/xapp:310 (ott:first)");
   check(launch.observe("xaman.app",true,false),"own host keeps the token");
   check(launch.observe("app.example.com",true,false),"first document of another host is the xApp site");
   launch.noteDocumentStatus(200);
   check(launch.observe("app.example.com",false,false),"xApp site keeps the token");
   check(launch.observe("xaman.app",true,false),"own-host document later: keeps the token");
   check(launch.observe("xumm.app",true,true),"own-host redirect later: keeps the token");
   check(launch.keeps("app.example.com"),"own-host document later does not start the scope again");
   check(!launch.observe("other.example.net",true,false),"no second xApp site after an own-host document");
   check(!launch.observe("other.example.net",true,true),"no second xApp site after an own-host redirect");
   launch.setToken("xumm/xapp:310 (ott:first)");
   check(launch.keeps("app.example.com"),"the same token is not a new launch");
   launch.setToken("xumm/xapp:310 (ott:second)");
   check(!launch.keeps("app.example.com"),"a new token starts the scope again");
   check(launch.observe("next.example.org",true,false),"first site of the new launch");
   launch.setToken(null);
   check(!launch.keeps("next.example.org"),"no token starts the scope again");
   // The redirect chain of the first document is still part of the first site.
   XamanOttScope first=new XamanOttScope();
   first.setToken("xumm/xapp:310 (ott:first)");
   first.observe("xaman.app",true,false);first.noteDocumentStatus(301);
   check(first.observe("hop.example",true,true),"redirect of the launch document");
   first.noteDocumentStatus(302);
   check(first.observe("real.example",true,true),"next redirect of the launch document");
   first.noteDocumentStatus(200);
   check(first.keeps("hop.example")&&first.keeps("real.example"),"chain of the first document is kept");
   check(!first.observe("later.example",true,true),"a later redirect is not part of the first site");
   // A redirect in the same task: only the first site and the chain of its first document.
   XamanOttScope note=new XamanOttScope();
   note.setToken("xumm/xapp:310 (ott:first)");
   note.observe("xaman.app",true,false);
   note.noteRedirect("xaman.app","app.example.com",true);
   note.noteRedirect("app.example.com","login.example.org",true);
   note.noteDocumentStatus(200);
   check(note.keeps("app.example.com")&&note.keeps("login.example.org"),"first chain with two redirects keeps both");
   note.observe("app.example.com",true,false);
   note.noteRedirect("app.example.com","other.example.net",true);
   check(!note.keeps("other.example.net"),"later redirect from the xApp site adds nothing");
   note.observe("xaman.app",true,false);
   note.noteRedirect("xaman.app","second.example.net",true);
   check(!note.keeps("second.example.net"),"later launch address with a redirect adds nothing");
   check(!note.observe("second.example.net",true,false)&&note.keeps("app.example.com"),"the first site stays the xApp site");
   XamanOttScope unknown=new XamanOttScope();
   unknown.noteRedirect("page.example.net","app.example.com",true);
   check(!unknown.keeps("app.example.com"),"a redirect from a host that is not ours is not a first site");
   // A frame document does not become the xApp site: it uses the token-free transport.
   XamanOttScope frameScope=new XamanOttScope();
   RNCWebView frameView=new RNCWebView();
   frameView.pageUrl="https://xaman.app/detect/page";
   check(XamanOttInterceptor.intercept(frameScope,frameView,
     new Request("https://frame.example.org/","GET",false).with("Sec-Fetch-Dest","iframe"))==null,
     "frame document uses the token-free transport");
   check(frameScope.pinnedHost==null&&!frameScope.keeps("frame.example.org"),"frame document does not become the xApp site");
  } finally {server.stop(0);}
  System.out.println("Java: launch signal (new token only), first document chain and frame rule passed");
  System.out.println("Java: suffix/wildcard/exception, redirect token scope, auth/cookie isolation, gzip and main origin passed");
  System.out.println("Java: sub-request redirects (trusted hop, crossed chain, last answer check, source origin cookie rule) passed");
 }
}
'''

with tempfile.TemporaryDirectory(prefix='xaman-ott-probe-') as folder:
    tmp = Path(folder)
    for path, source in STUBS.items():
        p = tmp / path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(source)
    target = tmp / 'com/reactnativecommunity/webview'
    for name in ['XamanOttScope.java', 'XamanOttInterceptor.java']:
        shutil.copy(JAVA / name, target / name)
    (target / 'OttProbe.java').write_text(HARNESS)
    java = (JAVA / 'XamanOttScope.java').read_text()
    section = java.split('String.join("", new String[] {', 1)[1].split('}).split', 1)[0]
    native_rules = ''.join(json.loads(line.strip().rstrip(',')) for line in section.splitlines() if line.strip())
    assert native_rules.splitlines() == RULES, 'Java PSL snapshot differs'
    objc = (NATIVE / 'apple/XamanOttSchemeHandler.m').read_text()
    # A new launch comes only from the app: the view hands a new token to the scope, a document
    # is prepared only with its frame kind, and no native file has a launch address rule.
    view = (JAVA / 'RNCWebView.java').read_text()
    client = (JAVA / 'RNCWebViewClient.java').read_text()
    setter = view.split('public void setXamanOttUserAgent(String agent) {', 1)[1].split('\n    }', 1)[0]
    assert 'mRNCWebViewClient.setXamanOttToken(agent)' in setter, 'view does not hand a new token to the scope'
    assert 'prepareXamanOttDocument((RNCWebView) view, url, request.isForMainFrame())' in client
    assert 'if (!mainFrame || view.xamanOttUserAgent == null) return;' in client
    assert client.count('prepareXamanOttDocument(') == 2, 'a document is prepared without its frame kind'
    assert view.count('prepareXamanOttDocument(this, url, true)') == 2
    assert '[self.scope setToken:ottUserAgent]' in objc.split('- (void)setOttUserAgent:', 1)[1].split('\n}', 1)[0]
    for source in (java, (JAVA / 'XamanOttInterceptor.java').read_text(), view, client, objc):
        assert '/detect/xapp' not in source and 'isDetectLaunch' not in source, 'launch address rule in native code'
    section = objc.split('NSString *text = [@[', 1)[1].split('] componentsJoinedByString', 1)[0]
    native_rules = ''.join(json.loads(line.strip().lstrip('@').rstrip(',')) for line in section.splitlines() if line.strip())
    assert native_rules.splitlines() == RULES, 'Objective-C PSL snapshot differs'
    subprocess.run(['javac', '-encoding', 'UTF-8', '-d', str(tmp), *map(str, tmp.rglob('*.java'))], check=True)
    subprocess.run(['java', '-cp', str(tmp), 'com.reactnativecommunity.webview.OttProbe'], check=True)
    # Exercise the actual Foundation-only scope class on macOS, without WebKit.
    if shutil.which('xcrun'):
        start = objc.index('@interface XamanOttScope :')
        impl = objc.index('@implementation XamanOttScope', start)
        end = objc.index('@end', impl) + len('@end')
        probe = tmp / 'ScopeProbe.m'
        probe.write_text('#import <Foundation/Foundation.h>\n' + objc[start:end] + '''
int main() { @autoreleasepool {
 if ([XamanOttScope sameSite:@"app.wallet.co.in" asHost:@"collector.unrelated.co.in"] ||
     [XamanOttScope sameSite:@"wallet.onrender.com" asHost:@"unrelated.onrender.com"] ||
     [XamanOttScope sameSite:@"a.foo.ck" asHost:@"b.foo.ck"] ||
     [XamanOttScope sameSite:@"app.a.公司.cn" asHost:@"collector.b.公司.cn"] ||
     ![XamanOttScope sameSite:@"a.www.ck" asHost:@"b.www.ck"]) return 1;
 puts("Objective-C: suffix/wildcard/exception scope passed");
 // What is a new launch: only a new token from the app. Never an address.
 XamanOttScope *launch = [XamanOttScope new];
 [launch setToken:@"xumm/xapp:310 (ott:first)"];
 if (![launch observeHost:@"xaman.app" document:YES redirect:NO]) return 2;
 if (![launch observeHost:@"app.example.com" document:YES redirect:NO]) return 3;
 [launch noteDocumentStatus:200];
 if (![launch observeHost:@"app.example.com" document:NO redirect:NO]) return 4;
 if (![launch observeHost:@"xaman.app" document:YES redirect:NO]) return 5;
 if (![launch observeHost:@"xumm.app" document:YES redirect:YES]) return 6;
 if (![launch keeps:@"app.example.com"]) return 7;
 if ([launch observeHost:@"other.example.net" document:YES redirect:NO]) return 8;
 if ([launch observeHost:@"other.example.net" document:YES redirect:YES]) return 9;
 [launch setToken:@"xumm/xapp:310 (ott:first)"];
 if (![launch keeps:@"app.example.com"]) return 10;
 [launch setToken:@"xumm/xapp:310 (ott:second)"];
 if ([launch keeps:@"app.example.com"]) return 11;
 if (![launch observeHost:@"next.example.org" document:YES redirect:NO]) return 12;
 [launch setToken:nil];
 if ([launch keeps:@"next.example.org"]) return 13;
 // The redirect chain of the first document is still part of the first site.
 XamanOttScope *first = [XamanOttScope new];
 [first setToken:@"xumm/xapp:310 (ott:first)"];
 [first observeHost:@"xaman.app" document:YES redirect:NO];
 [first noteRedirectFromHost:@"xaman.app" toHost:@"hop.example" document:YES];
 [first noteRedirectFromHost:@"hop.example" toHost:@"real.example" document:YES];
 [first noteDocumentStatus:200];
 if (![first keeps:@"hop.example"] || ![first keeps:@"real.example"]) return 14;
 if ([first observeHost:@"later.example" document:YES redirect:YES]) return 15;
 // Frame documents: the first site only on a page of an own host.
 if (![XamanOttScope documentMayPinTopLevel:YES frame:NO topHost:nil] ||
     ![XamanOttScope documentMayPinTopLevel:NO frame:YES topHost:@"xaman.app"] ||
     ![XamanOttScope documentMayPinTopLevel:NO frame:YES topHost:@"www.xumm.app"] ||
     [XamanOttScope documentMayPinTopLevel:NO frame:YES topHost:@"app.example.com"] ||
     [XamanOttScope documentMayPinTopLevel:NO frame:YES topHost:@"xaman.app.example.com"] ||
     [XamanOttScope documentMayPinTopLevel:NO frame:YES topHost:nil] ||
     [XamanOttScope documentMayPinTopLevel:NO frame:NO topHost:@"xaman.app"]) return 16;
 XamanOttScope *framed = [XamanOttScope new];
 [framed setToken:@"xumm/xapp:310 (ott:first)"];
 [framed observeHost:@"xaman.app" document:YES redirect:NO];
 BOOL pins = [XamanOttScope documentMayPinTopLevel:NO frame:YES topHost:@"xaman.app"];
 if (![framed observeHost:@"app.example.com" document:pins redirect:NO] || ![framed keeps:@"api.example.com"]) return 17;
 XamanOttScope *inside = [XamanOttScope new];
 [inside setToken:@"xumm/xapp:310 (ott:first)"];
 [inside observeHost:@"xaman.app" document:YES redirect:NO];
 pins = [XamanOttScope documentMayPinTopLevel:NO frame:YES topHost:@"page.example.net"];
 if ([inside observeHost:@"frame.example.org" document:pins redirect:NO] || [inside keeps:@"frame.example.org"]) return 18;
 [inside noteRedirectFromHost:@"frame.example.org" toHost:@"next.example.org" document:pins];
 if ([inside keeps:@"next.example.org"] || inside.pinnedHost != nil) return 19;
 if (![inside observeHost:@"app.example.com" document:YES redirect:NO]) return 20;
 // A redirect in the same task: only the first site and the chain of its first document.
 XamanOttScope *note = [XamanOttScope new];
 [note setToken:@"xumm/xapp:310 (ott:first)"];
 [note observeHost:@"xaman.app" document:YES redirect:NO];
 [note noteRedirectFromHost:@"xaman.app" toHost:@"app.example.com" document:YES];
 [note noteRedirectFromHost:@"app.example.com" toHost:@"login.example.org" document:YES];
 [note noteDocumentStatus:200];
 if (![note keeps:@"app.example.com"] || ![note keeps:@"login.example.org"]) return 21;
 [note observeHost:@"app.example.com" document:YES redirect:NO];
 [note noteRedirectFromHost:@"app.example.com" toHost:@"other.example.net" document:YES];
 if ([note keeps:@"other.example.net"]) return 22;
 [note observeHost:@"xaman.app" document:YES redirect:NO];
 [note noteRedirectFromHost:@"xaman.app" toHost:@"second.example.net" document:YES];
 if ([note keeps:@"second.example.net"]) return 23;
 if ([note observeHost:@"second.example.net" document:YES redirect:NO] || ![note keeps:@"app.example.com"]) return 24;
 XamanOttScope *framedChain = [XamanOttScope new];
 [framedChain setToken:@"xumm/xapp:310 (ott:first)"];
 [framedChain observeHost:@"xaman.app" document:YES redirect:NO];
 [framedChain noteDocumentStatus:200];
 if (![framedChain observeHost:@"app.example.com" document:YES redirect:NO]) return 25;
 [framedChain noteRedirectFromHost:@"app.example.com" toHost:@"login.example.org" document:YES];
 [framedChain noteDocumentStatus:200];
 if (![framedChain keeps:@"login.example.org"]) return 26;
 [framedChain noteRedirectFromHost:@"login.example.org" toHost:@"other.example.net" document:YES];
 if ([framedChain keeps:@"other.example.net"]) return 27;
 XamanOttScope *unknown = [XamanOttScope new];
 [unknown noteRedirectFromHost:@"page.example.net" toHost:@"app.example.com" document:YES];
 if ([unknown keeps:@"app.example.com"]) return 28;
 puts("Objective-C: launch signal (new token only), first document chain and frame rule passed");
} return 0; }
''')
        subprocess.run(['xcrun', 'clang', '-fobjc-arc', '-w', '-framework', 'Foundation',
                        str(probe), '-o', str(tmp / 'scope-probe')], check=True)
        subprocess.run([str(tmp / 'scope-probe')], check=True)
