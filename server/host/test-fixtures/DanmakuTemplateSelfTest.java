import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.OutputStream;
import java.lang.reflect.Method;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * issue #32 回归自测：Fongmi 两段式候选按集号/分段精确选分集；裸基址三段式不走模板；
 * 本地软限流只计 comment。
 *
 * <p>仓库没有 JUnit，用 main + 退出码（与 DexSanitizeSelfTest 同风格）。
 * 运行（在 server/host 下，先编译宿主与测试）：
 * <pre>
 * javac -encoding UTF-8 -cp classes -d .tmp/selftest-classes test-fixtures/DanmakuTemplateSelfTest.java
 * java -cp "classes:.tmp/selftest-classes:libs/*" DanmakuTemplateSelfTest
 * </pre>
 */
public final class DanmakuTemplateSelfTest {

    private static HttpServer server;
    private static final Map<String, String> responses = new HashMap<>();
    private static final Map<String, String> contentTypes = new HashMap<>();
    private static String tpl;
    private static int failed = 0;

    private static void serve(String path, String body, String type) {
        responses.put(path, body);
        contentTypes.put(path, type);
    }

    private static void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", (HttpExchange ex) -> {
            String path = ex.getRequestURI().getPath();
            String body = responses.getOrDefault(path, "");
            String type = contentTypes.getOrDefault(path, "text/plain; charset=utf-8");
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", type);
            ex.sendResponseHeaders(body.isEmpty() ? 404 : 200, body.isEmpty() ? -1 : b.length);
            if (b.length > 0) {
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(b);
                }
            }
            ex.close();
        });
        server.start();
        tpl = "http://127.0.0.1:" + server.getAddress().getPort()
                + "/api/v2/fongmi/danmaku?name={name}&episode={episode}";
    }

    private static String xml(String tag) {
        return "<?xml version=\"1.0\"?><i><d p=\"1,2,3,4,5,6,7,123\">" + tag + "</d></i>";
    }

    private static String json(String... namesAndPaths) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < namesAndPaths.length; i += 2) {
            if (i > 0) sb.append(',');
            sb.append("{\"name\":\"").append(namesAndPaths[i].replace("\"", "\\\""))
                    .append("\",\"url\":\"http://127.0.0.1:").append(server.getAddress().getPort())
                    .append(namesAndPaths[i + 1]).append("\"}");
        }
        return sb.append(']').toString();
    }

    private static String call(String name, int ep, String part) throws Exception {
        Class<?> api = Class.forName("ApiServer");
        Method m = api.getDeclaredMethod("fetchDanmakuByTemplate",
                String.class, String.class, int.class, String.class);
        m.setAccessible(true);
        Object r = m.invoke(null, tpl, name, ep, part);
        return (String) r;
    }

    private static void expect(String label, String actual, String wantTag) {
        boolean ok = actual != null && actual.contains(">" + wantTag + "<");
        if (!ok) {
            failed++;
            System.out.println("FAIL " + label + " -> " + actual);
        } else {
            System.out.println("PASS " + label);
        }
    }

    private static void check(String label, boolean ok) {
        if (!ok) failed++;
        System.out.println((ok ? "PASS " : "FAIL ") + label);
    }

    public static void main(String[] args) throws Exception {
        start();
        try {
            // 1) issue #32：目标第 7 集排在前但副标题更长、冒号与目标不一致；不能按长度选到第 8 集
            serve("/api/v2/fongmi/danmaku", json(
                    "365：逆转命运的1年 - 第07集：下一个...是你", "/c/7",
                    "365：逆转命运的1年 - 第8集：终章", "/c/8"), "application/json; charset=utf-8");
            serve("/c/7", xml("EP7"), "text/xml; charset=utf-8");
            serve("/c/8", xml("EP8"), "text/xml; charset=utf-8");
            expect("issue32 第7集不被第8集抢走", call("365：逆转命运的1年", 7, ""), "EP7");

            // 2) 三体：片名包含关系的另一部片子在前，仍选正片第 1 集
            serve("/api/v2/fongmi/danmaku", json(
                    "我的三体 第四季(2024) - 第1集", "/c/wrong",
                    "三体(2022)【电视剧】 - 第1集", "/c/santi"), "application/json; charset=utf-8");
            serve("/c/wrong", xml("WRONG"), "text/xml; charset=utf-8");
            serve("/c/santi", xml("SANTI"), "text/xml; charset=utf-8");
            expect("三体选正片而非我的三体", call("三体", 1, ""), "SANTI");

            // 3) 上/下分段：第 2 期下不能被第 2 期上顶掉
            serve("/api/v2/fongmi/danmaku", json(
                    "综艺 - 第2期 上", "/c/up",
                    "综艺 - 第2期 下", "/c/down"), "application/json; charset=utf-8");
            serve("/c/up", xml("UP"), "text/xml; charset=utf-8");
            serve("/c/down", xml("DOWN"), "text/xml; charset=utf-8");
            expect("分段下优先于上", call("综艺", 2, "下"), "DOWN");

            // 4) 明确错集号排在未知集号后
            serve("/api/v2/fongmi/danmaku", json(
                    "测试剧 - 第4集", "/c/ep4",
                    "测试剧 - 特别篇", "/c/unknown"), "application/json; charset=utf-8");
            serve("/c/ep4", xml("EP4"), "text/xml; charset=utf-8");
            serve("/c/unknown", xml("UNKNOWN"), "text/xml; charset=utf-8");
            expect("未知集号优先于错集号", call("测试剧", 3, ""), "UNKNOWN");

            // 5) 最优候选返回空 XML 时回退到次优
            serve("/api/v2/fongmi/danmaku", json(
                    "回退剧 - 第3集：长副标题", "/c/empty",
                    "回退剧 - 第3集", "/c/good"), "application/json; charset=utf-8");
            serve("/c/empty", xml("EMPTY_NO_D_TAG").replace("<d ", "<x "), "text/xml; charset=utf-8");
            serve("/c/good", xml("FALLBACK"), "text/xml; charset=utf-8");
            expect("空弹幕回退次优", call("回退剧", 3, ""), "FALLBACK");

            // 6) 4K/1080P 等画质数字不能当集号，否则会把正片让给同名包含的衍生剧
            serve("/api/v2/fongmi/danmaku", json(
                    "测试剧 - 4K", "/c/4k",
                    "我的测试剧 - 正片", "/c/other"), "application/json; charset=utf-8");
            serve("/c/4k", xml("EP_4K"), "text/xml; charset=utf-8");
            serve("/c/other", xml("OTHER"), "text/xml; charset=utf-8");
            expect("4K 不被误当第4集", call("测试剧", 1, ""), "EP_4K");

            // 7) 正确分集在 8 条之后也要能选到（danmu_api 最多可返回上千候选）
            StringBuilder many = new StringBuilder();
            for (int i = 1; i <= 10; i++) {
                if (i > 1) many.append(',');
                many.append("{\"name\":\"长列表剧 - 第").append(i).append("集\",\"url\":\"http://127.0.0.1:")
                        .append(server.getAddress().getPort()).append("/c/list").append(i).append("\"}");
            }
            serve("/api/v2/fongmi/danmaku", "[" + many + "]", "application/json; charset=utf-8");
            for (int i = 1; i <= 10; i++) {
                serve("/c/list" + i, xml("LIST" + i), "text/xml; charset=utf-8");
            }
            expect("第10集在首8条之后仍能命中", call("长列表剧", 10, ""), "LIST10");

            // 8) 裸基址走弹弹play 三段式：搜索 → bangumi → comment，按集号取第 7 集
            serve("/api/v2/search/anime",
                    "{\"animes\":[{\"animeId\":\"1\",\"animeTitle\":\"365：逆转命运的1年\",\"type\":\"电视剧\",\"episodeCount\":16,\"startDate\":\"2019-01-01\"}]}",
                    "application/json; charset=utf-8");
            StringBuilder eps = new StringBuilder("{\"bangumi\":{\"episodes\":[");
            for (int i = 1; i <= 8; i++) {
                if (i > 1) eps.append(',');
                eps.append("{\"episodeId\":").append(700 + i)
                        .append(",\"episodeTitle\":\"第").append(i).append("集\"}");
            }
            eps.append("]}}");
            serve("/api/v2/bangumi/1", eps.toString(), "application/json; charset=utf-8");
            serve("/api/v2/comment/707", xml("PROTOCOL_EP7"), "text/xml; charset=utf-8");
            Class<?> api = Class.forName("ApiServer");
            Method pm = api.getDeclaredMethod("fetchDanmakuByProtocol",
                    String.class, String.class, int.class, int.class, String.class);
            pm.setAccessible(true);
            String base = "http://127.0.0.1:" + server.getAddress().getPort();
            Object proto = pm.invoke(null, base, "365：逆转命运的1年", 7, 0, "");
            expect("裸基址三段式取第7集", (String) proto, "PROTOCOL_EP7");

            // 9) 本地软限流只计 comment：search/bangumi 不计额度，comment 仍限 3 次/分钟
            Method rate = api.getDeclaredMethod("danmakuLocalRateAllow", String.class, String.class);
            rate.setAccessible(true);
            String fakeHost = "http://127.0.0.1:65530";
            boolean searchOk = true;
            for (int i = 0; i < 5; i++) {
                searchOk &= Boolean.TRUE.equals(rate.invoke(null, fakeHost,
                        fakeHost + "/api/v2/search/anime?keyword=x" + i));
                searchOk &= Boolean.TRUE.equals(rate.invoke(null, fakeHost,
                        fakeHost + "/api/v2/bangumi/1"));
            }
            boolean[] comments = new boolean[4];
            for (int i = 0; i < 4; i++) {
                comments[i] = Boolean.TRUE.equals(rate.invoke(null, fakeHost,
                        fakeHost + "/api/v2/comment/" + (1000 + i) + "?format=xml"));
            }
            check("search/bangumi 不占 3 次/分钟额度", searchOk);
            check("comment 仍只放行 3 次/分钟", comments[0] && comments[1] && comments[2] && !comments[3]);

            if (failed > 0) {
                System.err.println("DanmakuTemplateSelfTest FAILED: " + failed);
                System.exit(1);
            }
            System.out.println("DanmakuTemplateSelfTest OK");
        } finally {
            server.stop(0);
        }
    }
}