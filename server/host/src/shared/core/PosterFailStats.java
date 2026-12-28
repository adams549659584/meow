package core;

import org.json.JSONObject;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 图片代理失败原因计数（诊断中心用）。
 *
 * <p>只记固定分类的计数和最近发生时间，不记 URL / 域名 / 片名，避免诊断信息泄露源站参数；
 * 进程内统计，重启清零。前端诊断中心在「指标」页签展示，诊断包也带一份。
 */
public final class PosterFailStats {

    private PosterFailStats() {
    }

    public static final String NOT_FOUND = "not_found";
    public static final String FORBIDDEN = "forbidden";
    public static final String UPSTREAM_5XX = "upstream_5xx";
    public static final String HTTP_OTHER = "http_other";
    public static final String TIMEOUT = "timeout";
    public static final String NETWORK = "network";
    public static final String REDIRECT_BLOCKED = "redirect_blocked";
    public static final String EMPTY_RESPONSE = "empty_response";
    public static final String UNUSABLE_IMAGE = "unusable_image";
    public static final String FORMAT_UNSUPPORTED = "format_unsupported";
    public static final String URL_BLOCKED = "url_blocked";
    public static final String RATE_LIMITED_LOCAL = "rate_limited_local";
    public static final String RATE_LIMITED_UPSTREAM = "rate_limited_upstream";
    public static final String PLACEHOLDER_HOST = "placeholder_host";

    private static final String[] ORDER = {
            NOT_FOUND, FORBIDDEN, UPSTREAM_5XX, HTTP_OTHER,
            TIMEOUT, NETWORK, REDIRECT_BLOCKED,
            EMPTY_RESPONSE, UNUSABLE_IMAGE, FORMAT_UNSUPPORTED,
            URL_BLOCKED, RATE_LIMITED_LOCAL, RATE_LIMITED_UPSTREAM, PLACEHOLDER_HOST,
    };

    private static final Map<String, AtomicLong> COUNTS = new ConcurrentHashMap<>();
    private static final AtomicLong TOTAL = new AtomicLong(0);
    private static volatile long LAST_AT = 0L;

    public static void record(String reason) {
        if (reason == null || reason.isEmpty()) reason = "unknown";
        COUNTS.computeIfAbsent(reason, k -> new AtomicLong(0)).incrementAndGet();
        TOTAL.incrementAndGet();
        LAST_AT = System.currentTimeMillis();
    }

    /** 诊断输出：{ok,total,lastAt,reasons:{reason:count}}（固定顺序，零值也给出，方便前端稳定展示）。 */
    public static JSONObject snapshot() {
        JSONObject out = new JSONObject();
        try {
            JSONObject reasons = new JSONObject();
            for (String k : ORDER) {
                AtomicLong n = COUNTS.get(k);
                reasons.put(k, n == null ? 0L : n.get());
            }
            for (Map.Entry<String, AtomicLong> e : COUNTS.entrySet()) {
                if (!reasons.has(e.getKey())) reasons.put(e.getKey(), e.getValue().get());
            }
            out.put("ok", true);
            out.put("total", TOTAL.get());
            out.put("lastAt", LAST_AT);
            out.put("reasons", reasons);
        } catch (Exception ignored) {
        }
        return out;
    }

    /** 测试用：清零。 */
    public static void reset() {
        COUNTS.clear();
        TOTAL.set(0);
        LAST_AT = 0L;
    }
}