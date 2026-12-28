package core;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;

/**
 * 海报图片校验/缓存自测（无 JUnit，main + 退出码）。
 *
 * <p>覆盖：空响应、HTML 错误页、1x1/4x8 透明占位图不缓存；旧版本缓存下来的
 * 坏图在读取时自动丢弃并回源；合法 JPEG/PNG/GIF/WebP 仍可正常落盘与读取。
 *
 * <p>运行（在 server/host 下，先 build.bat）：
 * <pre>
 * javac -encoding UTF-8 -cp classes -d test-fixtures/classes test-fixtures/PosterImageGuardSelfTest.java
 * java -cp "classes;test-fixtures/classes;libs/*" core.PosterImageGuardSelfTest
 * </pre>
 */
public final class PosterImageGuardSelfTest {

    private static int failed = 0;

    // 32x32 纯色 PNG（合法海报）
    private static final String VALID_PNG =
            "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGM4YWREU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAA6hsD2HZzNxAAAAAElFTkSuQmCC";
    // 1x1 透明 PNG（典型空占位）
    private static final String TINY_PNG =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
    // 实测 4x8 透明 GIF（52 字节，gimg 等图床防盗链/错误地址返回的“空海报”）
    private static final String BLANK_GIF_HEX =
            "47494638396104000800910200ffffff000000ffffff00000021f90401000002002c0000000004000800000205948fa98b05003b";

    public static void main(String[] args) throws Exception {
        Path dir = Files.createTempDirectory("meow-poster-guard");
        System.setProperty("meow.data", dir.toString());

        byte[] blankGif = hex(BLANK_GIF_HEX);
        byte[] validPng = Base64.getDecoder().decode(VALID_PNG);
        byte[] tinyPng = Base64.getDecoder().decode(TINY_PNG);
        byte[] html = "<html><body>404 Not Found</body></html>".getBytes(StandardCharsets.UTF_8);

        // 种子：模拟旧版本已经把坏图写进海报缓存（空 GIF + HTML 错误页）
        Path posters = dir.resolve("posters");
        Files.createDirectories(posters);
        Files.write(posters.resolve("bad.gif"), blankGif);
        Files.write(posters.resolve("bad.jpg"), html);
        Files.write(posters.resolve(".index.json"), ("{"
                + "\"http://img.test/bad-gif\":{\"f\":\"bad.gif\",\"at\":1},"
                + "\"http://img.test/bad-html\":{\"f\":\"bad.jpg\",\"at\":1}"
                + "}").getBytes(StandardCharsets.UTF_8));

        // 读取旧坏缓存：必须返回 null 并删掉坏文件，让调用方回源
        check("drop cached blank gif", PosterStore.get("http://img.test/bad-gif") == null);
        check("blank gif file removed", !Files.exists(posters.resolve("bad.gif")));
        check("drop cached html", PosterStore.get("http://img.test/bad-html") == null);
        check("html file removed", !Files.exists(posters.resolve("bad.jpg")));

        // 有效性判定
        check("empty rejected", !PosterStore.isUsableImage(new byte[0]));
        check("html rejected", !PosterStore.isUsableImage(html));
        check("tiny png rejected", !PosterStore.isUsableImage(tinyPng));
        check("blank gif rejected", !PosterStore.isUsableImage(blankGif));
        check("valid png accepted", PosterStore.isUsableImage(validPng));
        check("jpeg accepted", PosterStore.isUsableImage(fakeJpeg(48, 32)));
        check("gif accepted", PosterStore.isUsableImage(fakeGif(32, 32)));
        check("webp vp8x accepted", PosterStore.isUsableImage(fakeWebpVp8x(32, 48)));

        // 写入：空/占位/错误页一律拒绝
        String blankUrl = "http://img.test/put-blank";
        check("put blank rejected", !PosterStore.put(blankUrl, blankGif, "gif"));
        check("put html rejected", !PosterStore.put("http://img.test/put-html", html, null));
        check("put empty rejected", !PosterStore.put("http://img.test/put-empty", new byte[0], null));
        check("blank not readable", PosterStore.get(blankUrl) == null);

        // 写入合法 PNG：落盘并可读
        String okUrl = "http://img.test/ok-poster";
        check("put valid png", PosterStore.put(okUrl, validPng, "png"));
        byte[] got = PosterStore.get(okUrl);
        check("get valid png", got != null && got.length == validPng.length);

        // 诊断失败分类统计：固定分类、计数累计、reset 清零
        PosterFailStats.reset();
        PosterFailStats.record(PosterFailStats.TIMEOUT);
        PosterFailStats.record(PosterFailStats.NOT_FOUND);
        PosterFailStats.record(PosterFailStats.TIMEOUT);
        org.json.JSONObject snap = PosterFailStats.snapshot();
        check("poster fail stats total", snap.optLong("total") == 3L);
        check("poster fail stats timeout", snap.optJSONObject("reasons").optLong("timeout") == 2L);
        check("poster fail stats not_found", snap.optJSONObject("reasons").optLong("not_found") == 1L);
        check("poster fail stats format_unsupported zero", snap.optJSONObject("reasons").optLong("format_unsupported") == 0L);
        PosterFailStats.reset();
        check("poster fail stats reset", PosterFailStats.snapshot().optLong("total") == 0L);

        if (failed > 0) {
            System.err.println("PosterImageGuardSelfTest FAILED: " + failed);
            System.exit(1);
        }
        System.out.println("PosterImageGuardSelfTest OK");
    }

    private static byte[] fakeJpeg(int w, int h) {
        byte[] d = new byte[32];
        d[0] = (byte) 0xFF;
        d[1] = (byte) 0xD8;
        d[2] = (byte) 0xFF;
        d[3] = (byte) 0xC0;
        d[4] = 0x00;
        d[5] = 0x11;
        d[6] = 0x08;
        d[7] = (byte) ((h >> 8) & 0xFF);
        d[8] = (byte) (h & 0xFF);
        d[9] = (byte) ((w >> 8) & 0xFF);
        d[10] = (byte) (w & 0xFF);
        return d;
    }

    private static byte[] fakeGif(int w, int h) {
        byte[] d = new byte[20];
        System.arraycopy("GIF89a".getBytes(StandardCharsets.US_ASCII), 0, d, 0, 6);
        d[6] = (byte) (w & 0xFF);
        d[7] = (byte) ((w >> 8) & 0xFF);
        d[8] = (byte) (h & 0xFF);
        d[9] = (byte) ((h >> 8) & 0xFF);
        return d;
    }

    private static byte[] fakeWebpVp8x(int w, int h) {
        byte[] d = new byte[32];
        System.arraycopy("RIFF".getBytes(StandardCharsets.US_ASCII), 0, d, 0, 4);
        System.arraycopy("WEBP".getBytes(StandardCharsets.US_ASCII), 0, d, 8, 4);
        System.arraycopy("VP8X".getBytes(StandardCharsets.US_ASCII), 0, d, 12, 4);
        int wm = w - 1;
        int hm = h - 1;
        d[24] = (byte) (wm & 0xFF);
        d[25] = (byte) ((wm >> 8) & 0xFF);
        d[26] = (byte) ((wm >> 16) & 0xFF);
        d[27] = (byte) (hm & 0xFF);
        d[28] = (byte) ((hm >> 8) & 0xFF);
        d[29] = (byte) ((hm >> 16) & 0xFF);
        return d;
    }

    private static byte[] hex(String s) {
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static void check(String name, boolean ok) {
        if (!ok) {
            failed++;
            System.err.println("FAIL " + name);
        }
    }
}