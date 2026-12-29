package com.meow.tv;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * TV 搜索页「手机扫码输入」的局域网服务。
 *
 * <p>为什么单独起一个服务而不是复用 {@link PushServer}：设置页的手机扫码服务
 * 在打开设置/日志弹层时独立开关，生命周期与搜索页无关；两者如果共用同一个端口
 * 和状态，会互相把对方的服务关掉。这里用另一段端口（9353–9372）。
 *
 * <p>手机页对齐 Fongmi：支持搜索输入（带手机端搜索历史）、推送播放链接、
 * 方向键/播放控制。搜索弹层关闭后服务继续运行，方便边看片边用手机遥控；
 * 只在 Activity 销毁/退出时停止（TvBridge.shutdown）。
 *
 * <p>安全策略与 PushServer 一致：绑定 0.0.0.0 的端口必须带一次性令牌；
 * 根页面本身不含任何数据（令牌由二维码 URL 携带，手机页 JS 从 ?k= 取），
 * 所有写接口都必须验证令牌。
 */
final class RemoteInputServer {

    private static final String TAG = "MeowRemoteInput";

    interface Callback {
        void onSearch(String text);

        void onPush(String url);

        void onRemote(String action);
    }

    private static ServerSocket socket;
    private static Thread thread;
    private static int port;
    private static String lanIp = "";
    private static volatile boolean running;
    private static volatile String token = "";

    private static final String TOKEN_CHARS = "23456789abcdefghjkmnpqrstuvwxyz";
    private static final Set<String> REMOTE_ACTIONS = new HashSet<>(Arrays.asList(
            "up", "down", "left", "right", "enter", "back",
            "play_pause", "seek_back", "seek_forward"));

    private static String newToken() {
        java.security.SecureRandom rnd = new java.security.SecureRandom();
        StringBuilder sb = new StringBuilder(8);
        for (int i = 0; i < 8; i++) {
            sb.append(TOKEN_CHARS.charAt(rnd.nextInt(TOKEN_CHARS.length())));
        }
        return sb.toString();
    }

    static synchronized String start(Callback cb) {
        if (running) return url();
        token = newToken();
        lanIp = findLanIp();
        if (lanIp.isEmpty()) return "";
        ServerSocket ss = null;
        int p = 0;
        // 避开 PushServer 的 9333–9352，避免设置页扫码和搜索页扫码互相抢端口。
        for (int i = 0; i < 20; i++) {
            try {
                ss = new ServerSocket(9353 + i);
                p = 9353 + i;
                break;
            } catch (Exception ignored) {
            }
        }
        if (ss == null) return "";
        socket = ss;
        port = p;
        running = true;
        final Handler ui = new Handler(Looper.getMainLooper());
        final ServerSocket server = ss;
        thread = new Thread(() -> {
            while (running) {
                try {
                    Socket s = server.accept();
                    new Thread(() -> handle(s, ui, cb), "meow-remote-input-conn").start();
                } catch (Exception e) {
                    if (!running) break;
                }
            }
        }, "meow-remote-input");
        thread.setDaemon(true);
        thread.start();
        Log.i(TAG, "listening on " + lanIp + ":" + port);
        return url();
    }

    static synchronized void stop() {
        running = false;
        try {
            if (socket != null) socket.close();
        } catch (Exception ignored) {
        }
        socket = null;
        thread = null;
        token = "";
    }

    static boolean isRunning() {
        return running;
    }

    static String url() {
        if (!running || lanIp.isEmpty()) return "";
        return "http://" + lanIp + ":" + port + "/?k=" + token;
    }

    static String token() {
        return running ? token : "";
    }

    private static void handle(Socket s, Handler ui, Callback cb) {
        try {
            s.setSoTimeout(15000);
            InputStream in = s.getInputStream();
            ByteArrayOutputStream head = new ByteArrayOutputStream();
            int b;
            while ((b = in.read()) != -1) {
                head.write(b);
                if (head.size() >= 4) {
                    byte[] h = head.toByteArray();
                    int n = h.length;
                    if (h[n - 4] == '\r' && h[n - 3] == '\n' && h[n - 2] == '\r' && h[n - 1] == '\n') break;
                }
                if (head.size() > 16384) break;
            }
            if (head.size() == 0) {
                s.close();
                return;
            }
            String header = new String(head.toByteArray(), "UTF-8");
            String first = header.split("\r\n")[0];
            String[] parts = first.split(" ");
            if (parts.length < 2) {
                s.close();
                return;
            }
            String method = parts[0];
            String path = parts[1];

            int len = 0;
            for (String line : header.split("\r\n")) {
                if (line.toLowerCase().startsWith("content-length:")) {
                    try {
                        len = Integer.parseInt(line.substring(15).trim());
                    } catch (Exception ignored) {
                    }
                }
            }
            byte[] bodyBuf = new byte[Math.max(0, Math.min(len, 16384))];
            int read = 0;
            while (read < bodyBuf.length) {
                int n = in.read(bodyBuf, read, bodyBuf.length - read);
                if (n <= 0) break;
                read += n;
            }
            String body = new String(bodyBuf, 0, read, "UTF-8");

            String pathOnly = path;
            int q = pathOnly.indexOf('?');
            if (q >= 0) pathOnly = pathOnly.substring(0, q);

            if ("GET".equals(method) && ("/".equals(pathOnly) || pathOnly.isEmpty())) {
                write(s, 200, "text/html; charset=utf-8", PHONE_HTML);
            } else if ("POST".equals(method) && ("/input".equals(pathOnly)
                    || "/push".equals(pathOnly) || "/remote".equals(pathOnly))) {
                Map<String, String> form = parseForm(body);
                if (!tokenOk(path, header, form)) {
                    write(s, 403, "application/json; charset=utf-8",
                            "{\"ok\":false,\"error\":\"invalid token\"}");
                } else if ("/input".equals(pathOnly)) {
                    String text = form.get("text");
                    text = text == null ? "" : text.trim();
                    if (text.length() > 200) text = text.substring(0, 200);
                    if (text.isEmpty()) {
                        write(s, 400, "application/json; charset=utf-8",
                                "{\"ok\":false,\"error\":\"empty text\"}");
                    } else {
                        final String value = text;
                        ui.post(() -> cb.onSearch(value));
                        write(s, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                    }
                } else if ("/push".equals(pathOnly)) {
                    String url = form.get("url");
                    url = url == null ? "" : url.trim();
                    if (url.length() > 2048) url = url.substring(0, 2048);
                    if (!(url.startsWith("http://") || url.startsWith("https://"))) {
                        write(s, 400, "application/json; charset=utf-8",
                                "{\"ok\":false,\"error\":\"http(s) url required\"}");
                    } else {
                        final String value = url;
                        ui.post(() -> cb.onPush(value));
                        write(s, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                    }
                } else {
                    String action = form.get("action");
                    action = action == null ? "" : action.trim().toLowerCase(Locale.ROOT);
                    if (!REMOTE_ACTIONS.contains(action)) {
                        write(s, 400, "application/json; charset=utf-8",
                                "{\"ok\":false,\"error\":\"bad action\"}");
                    } else {
                        final String value = action;
                        ui.post(() -> cb.onRemote(value));
                        write(s, 200, "application/json; charset=utf-8", "{\"ok\":true}");
                    }
                }
            } else {
                write(s, 404, "application/json; charset=utf-8",
                        "{\"ok\":false,\"error\":\"not found\"}");
            }
            s.close();
        } catch (Exception e) {
            Log.w(TAG, "handle failed", e);
            try {
                s.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static boolean tokenOk(String path, String header, Map<String, String> form) {
        String want = token;
        if (want.isEmpty()) return false;
        if (want.equals(queryOf(path, "k"))) return true;
        if (form != null && want.equals(form.get("k"))) return true;
        for (String line : header.split("\r\n")) {
            int c = line.indexOf(':');
            if (c < 0) continue;
            if (!"x-meow-token".equalsIgnoreCase(line.substring(0, c).trim())) continue;
            if (want.equals(line.substring(c + 1).trim())) return true;
        }
        return false;
    }

    private static String queryOf(String path, String key) {
        int q = path == null ? -1 : path.indexOf('?');
        if (q < 0) return "";
        for (String kv : path.substring(q + 1).split("&")) {
            int eq = kv.indexOf('=');
            if (eq < 0) continue;
            if (!key.equals(kv.substring(0, eq))) continue;
            try {
                return URLDecoder.decode(kv.substring(eq + 1), "UTF-8");
            } catch (Exception e) {
                return "";
            }
        }
        return "";
    }

    private static Map<String, String> parseForm(String body) {
        Map<String, String> out = new LinkedHashMap<>();
        if (body == null || body.isEmpty()) return out;
        for (String kv : body.split("&")) {
            int eq = kv.indexOf('=');
            if (eq < 0) continue;
            String k = kv.substring(0, eq);
            try {
                out.put(k, URLDecoder.decode(kv.substring(eq + 1), "UTF-8"));
            } catch (Exception e) {
                out.put(k, kv.substring(eq + 1));
            }
        }
        return out;
    }

    private static void write(Socket s, int code, String type, String body) {
        try {
            OutputStream os = s.getOutputStream();
            byte[] data = body.getBytes("UTF-8");
            String status = code == 200 ? "OK" : code == 400 ? "Bad Request"
                    : code == 403 ? "Forbidden" : code == 404 ? "Not Found" : "Error";
            String head = "HTTP/1.1 " + code + " " + status + "\r\n"
                    + "Content-Type: " + type + "\r\n"
                    + "Content-Length: " + data.length + "\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Connection: close\r\n\r\n";
            os.write(head.getBytes("UTF-8"));
            os.write(data);
            os.flush();
        } catch (Exception ignored) {
        }
    }

    /**
     * 找电视在局域网里的 IP。
     *
     * <p>与 PushServer 同一优先级：192.168 / 10 / 172.16-31；忽略 loopback 和 down。
     * 没连 Wi-Fi 时返回空串，调用方据此显示"启动失败"。
     */
    private static String findLanIp() {
        try {
            Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
            while (ifs.hasMoreElements()) {
                NetworkInterface ni = ifs.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    String ip = a.getHostAddress();
                    if (ip == null) continue;
                    if (ip.startsWith("192.168.") || ip.startsWith("10.") || ip.matches("^172\\.(1[6-9]|2\\d|3[01])\\..*")) {
                        return ip;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static final String PHONE_HTML = """
            <!DOCTYPE html>
            <html lang="zh-CN">
            <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
            <meta name="color-scheme" content="dark">
            <meta name="theme-color" content="#12141d">
            <title>猫窝 · 手机输入与遥控</title>
            <style>
            :root{color-scheme:dark;--bg:#12141d;--card:#1c2030;--line:rgba(255,255,255,.1);--ink:#fff;--ink2:#b8bdcc;--ink3:#7a8095;--accent:#03dac5;--on:#04211d;--err:#ff6b7a}
            *{box-sizing:border-box}
            body{margin:0;min-height:100vh;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;padding:18px 14px 40px}
            main{width:100%;max-width:440px;margin:0 auto}
            h1{font-size:20px;font-weight:600;margin:0 0 4px}
            .sub{color:var(--ink3);font-size:12.5px;margin:0 0 14px}
            .tabs{display:flex;gap:6px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:5px;margin-bottom:12px}
            .tab{flex:1;height:38px;border:0;border-radius:10px;background:transparent;color:var(--ink2);font-size:14px;font-weight:500;font-family:inherit}
            .tab.on{background:var(--accent);color:var(--on)}
            .panel{display:none}
            .panel.on{display:block}
            .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:10px}
            label{display:block;font-size:12.5px;color:var(--ink3);margin-bottom:7px}
            input{width:100%;height:46px;border-radius:11px;border:1px solid var(--line);background:rgba(0,0,0,.28);color:var(--ink);padding:0 12px;font-size:16px;outline:none;font-family:inherit}
            input:focus{border-color:var(--accent)}
            button{font-family:inherit}
            .send{width:100%;height:46px;margin-top:10px;border:0;border-radius:11px;background:var(--accent);color:var(--on);font-size:15px;font-weight:600}
            .send:disabled{opacity:.5}
            .tip{min-height:18px;margin:10px 0 0;text-align:center;color:var(--ink2);font-size:12.5px}
            .tip.err{color:var(--err)}
            .tip.ok{color:var(--accent)}
            .hint{color:var(--ink3);font-size:12px;line-height:1.5;margin:10px 0 0}
            .row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}
            .row span{font-size:12.5px;color:var(--ink3)}
            .link{border:0;background:none;color:var(--ink3);font-size:12px;padding:4px}
            .chips{display:flex;flex-wrap:wrap;gap:7px}
            .chip{border:1px solid var(--line);background:rgba(0,0,0,.18);color:var(--ink2);border-radius:999px;padding:7px 11px;font-size:13px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
            .empty{color:var(--ink3);font-size:12.5px}
            .pad{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;max-width:230px;margin:0 auto 12px}
            .pad button{height:52px;border:1px solid var(--line);border-radius:12px;background:rgba(0,0,0,.22);color:var(--ink);font-size:17px;font-weight:600}
            .pad button:active,.keys button:active,.remote .tab:active{opacity:.65}
            .pad .ok{background:var(--accent);color:var(--on);border-color:var(--accent)}
            .keys{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
            .keys button{height:44px;border:1px solid var(--line);border-radius:11px;background:rgba(0,0,0,.22);color:var(--ink2);font-size:13px;font-weight:500}
            .keys .wide{grid-column:span 3}
            .blank{visibility:hidden}
            </style>
            </head>
            <body>
            <main>
            <h1>猫窝 · 手机输入</h1>
            <p class="sub">手机和电视连同一个 Wi-Fi，即可搜索、推送和遥控。</p>
            <div class="tabs" role="tablist">
              <button class="tab on" data-tab="search" type="button">搜索</button>
              <button class="tab" data-tab="push" type="button">推送</button>
              <button class="tab" data-tab="remote" type="button">遥控</button>
            </div>

            <section id="panel-search" class="panel on">
              <div class="card">
                <label for="q">搜索词</label>
                <form id="searchForm">
                  <input id="q" type="search" placeholder="输入片名、演员或关键词" autocomplete="off" maxlength="200">
                  <button id="searchBtn" class="send" type="submit">发送搜索</button>
                  <p id="searchTip" class="tip"></p>
                </form>
              </div>
              <div class="card">
                <div class="row"><span>最近搜索（保存在本手机）</span><button id="clearHist" class="link" type="button">清空</button></div>
                <div id="hist" class="chips"></div>
              </div>
            </section>

            <section id="panel-push" class="panel">
              <div class="card">
                <label for="pushUrl">播放链接</label>
                <form id="pushForm">
                  <input id="pushUrl" type="url" placeholder="https://...m3u8 或 mp4" autocomplete="off">
                  <button id="pushBtn" class="send" type="submit">推送到电视</button>
                  <p id="pushTip" class="tip"></p>
                </form>
                <p class="hint">支持 http(s) 视频直链，电视会用原生播放器打开。</p>
              </div>
            </section>

            <section id="panel-remote" class="panel">
              <div class="card">
                <div class="pad">
                  <span class="blank"></span>
                  <button type="button" data-cmd="up" aria-label="上">▲</button>
                  <span class="blank"></span>
                  <button type="button" data-cmd="left" aria-label="左">◀</button>
                  <button type="button" data-cmd="enter" class="ok" aria-label="确定">OK</button>
                  <button type="button" data-cmd="right" aria-label="右">▶</button>
                  <span class="blank"></span>
                  <button type="button" data-cmd="down" aria-label="下">▼</button>
                  <span class="blank"></span>
                </div>
                <div class="keys">
                  <button type="button" data-cmd="seek_back">快退</button>
                  <button type="button" data-cmd="play_pause">播放/暂停</button>
                  <button type="button" data-cmd="seek_forward">快进</button>
                  <button type="button" data-cmd="back" class="wide">返回</button>
                </div>
                <p id="remoteTip" class="tip"></p>
              </div>
            </section>
            </main>

            <script>
            (function(){
              var token='';
              try{var m=location.search.match(/[?&]k=([^&]+)/);if(m)token=decodeURIComponent(m[1])}catch(e){}
              var HKEY='meow.tv.search.history.v1';
              var q=document.getElementById('q'), histBox=document.getElementById('hist');
              var searchTip=document.getElementById('searchTip'), pushTip=document.getElementById('pushTip'), remoteTip=document.getElementById('remoteTip');

              function say(el,t,c){el.textContent=t||'';el.className='tip'+(c?' '+c:'')}
              function loadHist(){
                try{var a=JSON.parse(localStorage.getItem(HKEY)||'[]');return Array.isArray(a)?a.slice(0,10):[]}catch(e){return []}
              }
              function saveHist(a){try{localStorage.setItem(HKEY,JSON.stringify(a.slice(0,10)))}catch(e){}}
              function renderHist(){
                histBox.textContent='';
                var a=loadHist();
                if(!a.length){var e=document.createElement('span');e.className='empty';e.textContent='还没有在手机上搜索过';histBox.appendChild(e);return}
                a.forEach(function(t){
                  var b=document.createElement('button');b.type='button';b.className='chip';b.textContent=t;
                  b.addEventListener('click',function(){q.value=t;submitSearch()});
                  histBox.appendChild(b);
                });
              }
              function addHist(t){
                var a=loadHist().filter(function(x){return x!==t});
                a.unshift(t);saveHist(a);renderHist();
              }
              function post(path,params){
                var body=Object.keys(params).map(function(k){return encodeURIComponent(k)+'='+encodeURIComponent(params[k])}).join('&');
                return fetch(path+(token?'?k='+encodeURIComponent(token):''),{
                  method:'POST',
                  headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'},
                  body:body
                }).then(function(r){
                  if(r.status===403)throw new Error('token');
                  return r.json().catch(function(){return {ok:false}}).then(function(j){
                    if(!r.ok||!j.ok)throw new Error((j&&j.error)||'fail');
                    return j;
                  });
                });
              }
              function errText(err){
                return String(err.message)==='token'?'令牌已失效，请重新扫电视上的二维码':'发送失败，确认手机和电视在同一 WiFi';
              }

              function submitSearch(){
                var v=(q.value||'').trim();
                if(!v){say(searchTip,'先输入要搜索的内容','err');q.focus();return}
                var btn=document.getElementById('searchBtn');btn.disabled=true;say(searchTip,'发送中…','');
                post('/input',{text:v}).then(function(){
                  addHist(v);say(searchTip,'已发送到电视，看电视上的搜索结果','ok');btn.disabled=false;
                }).catch(function(err){say(searchTip,errText(err),'err');btn.disabled=false});
              }
              document.getElementById('searchForm').addEventListener('submit',function(e){e.preventDefault();submitSearch()});
              document.getElementById('clearHist').addEventListener('click',function(){saveHist([]);renderHist()});

              document.getElementById('pushForm').addEventListener('submit',function(e){
                e.preventDefault();
                var inp=document.getElementById('pushUrl'),v=(inp.value||'').trim();
                if(v.indexOf('http://')!==0&&v.indexOf('https://')!==0){say(pushTip,'请填 http(s) 开头的播放链接','err');return}
                var btn=document.getElementById('pushBtn');btn.disabled=true;say(pushTip,'发送中…','');
                post('/push',{url:v}).then(function(){
                  say(pushTip,'已推送到电视，电视会打开播放器','ok');btn.disabled=false;
                }).catch(function(err){say(pushTip,errText(err),'err');btn.disabled=false});
              });

              var pad=document.getElementById('panel-remote');
              pad.addEventListener('click',function(e){
                var btn=e.target&&e.target.closest?e.target.closest('button[data-cmd]'):null;
                if(!btn)return;
                var cmd=btn.getAttribute('data-cmd');
                post('/remote',{action:cmd}).then(function(){
                  say(remoteTip,'已发送','ok');
                }).catch(function(err){say(remoteTip,errText(err),'err')});
              });

              var tabs=document.querySelectorAll('.tab');
              for(var i=0;i<tabs.length;i++){
                tabs[i].addEventListener('click',function(){
                  var name=this.getAttribute('data-tab');
                  for(var j=0;j<tabs.length;j++){
                    tabs[j].className='tab'+(tabs[j]===this?' on':'');
                    document.getElementById('panel-'+tabs[j].getAttribute('data-tab')).className='panel'+(tabs[j]===this?' on':'');
                  }
                  if(name==='search'){try{q.focus()}catch(e){}}
                });
              }
              renderHist();
              try{q.focus()}catch(e){}
            })();
            </script>
            </body>
            </html>
            """;
}