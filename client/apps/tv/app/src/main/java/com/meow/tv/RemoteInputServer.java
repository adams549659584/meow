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
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * TV 搜索页「手机扫码输入」的局域网服务。
 *
 * <p>为什么单独起一个服务而不是复用 {@link PushServer}：设置页的手机扫码服务
 * 在打开设置/日志弹层时独立开关，生命周期与搜索页无关；两者如果共用同一个端口
 * 和状态，会互相把对方的服务关掉。这里用另一段端口（9353–9372），只在搜索页的
 * 扫码弹层打开期间运行，弹层关闭或离开页面就停止。
 *
 * <p>安全策略与 PushServer 一致：绑定 0.0.0.0 的端口必须带一次性令牌；
 * 根页面本身不含任何数据（令牌由二维码 URL 携带，手机页 JS 从 ?k= 取），
 * 提交接口 /input 必须验证令牌。
 */
final class RemoteInputServer {

    private static final String TAG = "MeowRemoteInput";

    interface OnInput {
        void onInput(String text);
    }

    private static ServerSocket socket;
    private static Thread thread;
    private static int port;
    private static String lanIp = "";
    private static volatile boolean running;
    private static volatile String token = "";

    /** 去掉易混淆字符，便于手机手输（与 PushServer 同一套）。 */
    private static final String TOKEN_CHARS = "23456789abcdefghjkmnpqrstuvwxyz";

    private static String newToken() {
        java.security.SecureRandom rnd = new java.security.SecureRandom();
        StringBuilder sb = new StringBuilder(8);
        for (int i = 0; i < 8; i++) {
            sb.append(TOKEN_CHARS.charAt(rnd.nextInt(TOKEN_CHARS.length())));
        }
        return sb.toString();
    }

    static synchronized String start(OnInput cb) {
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

    private static void handle(Socket s, Handler ui, OnInput cb) {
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
            } else if ("POST".equals(method) && "/input".equals(pathOnly)) {
                Map<String, String> form = parseForm(body);
                if (!tokenOk(path, header, form)) {
                    write(s, 403, "application/json; charset=utf-8",
                            "{\"ok\":false,\"error\":\"invalid token\"}");
                } else {
                    String text = form.get("text");
                    text = text == null ? "" : text.trim();
                    if (text.length() > 200) text = text.substring(0, 200);
                    if (text.isEmpty()) {
                        write(s, 400, "application/json; charset=utf-8",
                                "{\"ok\":false,\"error\":\"empty text\"}");
                    } else {
                        final String value = text;
                        ui.post(() -> cb.onInput(value));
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
            <title>搜索输入 · 猫窝</title>
            <style>
            :root{color-scheme:dark;--bg:#12141d;--card:#1c2030;--line:rgba(255,255,255,.1);--ink:#fff;--ink2:#b8bdcc;--accent:#03dac5;--on:#04211d;--err:#ff6b7a}
            *{box-sizing:border-box}
            body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 18px;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
            main{width:100%;max-width:420px}
            h1{font-size:22px;font-weight:600;margin:0 0 8px}
            p{color:var(--ink2);font-size:14px;line-height:1.6;margin:0 0 18px}
            form{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px}
            input{width:100%;height:50px;border-radius:12px;border:1px solid var(--line);background:rgba(0,0,0,.28);color:var(--ink);padding:0 14px;font-size:17px;outline:none;font-family:inherit}
            input:focus{border-color:var(--accent)}
            button{width:100%;height:48px;margin-top:12px;border:0;border-radius:12px;background:var(--accent);color:var(--on);font-size:16px;font-weight:600;font-family:inherit}
            button:disabled{opacity:.5}
            #tip{min-height:20px;margin:10px 0 0;text-align:center;color:var(--ink2);font-size:13px}
            #tip.err{color:var(--err)}
            #tip.ok{color:var(--accent)}
            </style>
            </head>
            <body>
            <main>
            <h1>手机输入搜索词</h1>
            <p>在手机上打好字，点「发送到电视」。手机输入法和语音都能用。</p>
            <form id="f">
            <input id="q" type="search" placeholder="输入片名、演员或关键词" autocomplete="off" maxlength="200">
            <button id="b" type="submit">发送到电视</button>
            <p id="tip"></p>
            </form>
            </main>
            <script>
            (function(){
              var token='';
              try{var m=location.search.match(/[?&]k=([^&]+)/);if(m)token=decodeURIComponent(m[1])}catch(e){}
              var q=document.getElementById('q'),b=document.getElementById('b'),tip=document.getElementById('tip');
              function say(t,c){tip.textContent=t||'';tip.className=c||''}
              function submit(e){
                if(e)e.preventDefault();
                var v=(q.value||'').trim();
                if(!v){say('先输入要搜索的内容','err');q.focus();return}
                b.disabled=true;say('发送中…','');
                fetch('/input'+(token?'?k='+encodeURIComponent(token):''),{
                  method:'POST',
                  headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'},
                  body:'text='+encodeURIComponent(v)
                }).then(function(r){
                  if(r.status===403)throw new Error('token');
                  return r.json().catch(function(){return {ok:false}}).then(function(j){
                    if(!r.ok||!j.ok)throw new Error('fail');
                    return j;
                  });
                }).then(function(){
                  say('已发送到电视，看电视上的搜索结果','ok');
                  b.disabled=false;
                }).catch(function(err){
                  say(String(err.message)==='token'?'令牌已失效，请重新扫电视上的二维码':'发送失败，确认手机和电视在同一 WiFi','err');
                  b.disabled=false;
                });
              }
              document.getElementById('f').addEventListener('submit',submit);
              try{q.focus()}catch(e){}
            })();
            </script>
            </body>
            </html>
            """;
}