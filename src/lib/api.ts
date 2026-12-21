export const OFFLINE_FETCH_MESSAGE =
  "暫時連不上伺服器。已載入的內容仍可查看，恢復連線後會自動再試。";

const FETCH_FAILURE =
  /failed to fetch|networkerror|load failed|network request failed|fetch failed/i;

export function isNetworkFailure(error: unknown) {
  if (!(error instanceof Error)) return false;
  return FETCH_FAILURE.test(error.message || "");
}

export async function api(path: string, method = "GET", data?: unknown) {
  let response: Response;
  try {
    response = await fetch("/api" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  } catch (error) {
    if (isNetworkFailure(error) || (error instanceof TypeError && !navigator.onLine)) {
      throw new TypeError(OFFLINE_FETCH_MESSAGE);
    }
    throw error;
  }
  let body: any;
  try {
    body = await response.json();
  } catch {
    throw new Error(
      response.ok
        ? "伺服器回應無法讀取，請稍後再試。"
        : "伺服器暫時無法回應，請稍後再試。",
    );
  }
  if (response.status === 401)
    window.dispatchEvent(new Event("study-auth-required"));
  if (!response.ok)
    throw new Error(
      (body.error || "操作未能完成") +
        (body.details?.length ? "：" + body.details.join("；") : ""),
    );
  return body;
}
