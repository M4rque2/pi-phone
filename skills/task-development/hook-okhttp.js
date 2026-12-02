// 示例 hook：OkHttp / Retrofit 的响应，每个响应发一条 response 消息给宿主机。
// 复制成工作区的 apps/<app>/hook.js 再按目标 app 的情况改。消息格式见同目录的 capture.md。
const MAX_BODY = 8 * 1024 * 1024;

function headersOf(headers) {
  const result = {};
  for (let i = 0; i < headers.size(); i++) result[headers.name(i)] = headers.value(i);
  return result;
}

Java.perform(function () {
  const seen = Java.use("java.util.Collections").synchronizedMap(Java.use("java.util.WeakHashMap").$new());
  const TRUE = Java.use("java.lang.Boolean").TRUE.value;
  const FormBody = Java.use("okhttp3.FormBody");

  function report(response) {
    if (seen.put(response, TRUE) !== null) return;
    const request = response.request();
    const message = {
      type: "response",
      url: request.url().toString(),
      method: request.method(),
      status: response.code(),
      request_headers: headersOf(request.headers()),
      response_headers: headersOf(response.headers()),
    };
    const requestBody = request.body();
    if (requestBody !== null && FormBody.class.isInstance(requestBody)) {
      const form = Java.cast(requestBody, FormBody);
      message.request_form = {};
      for (let i = 0; i < form.size(); i++) message.request_form[form.name(i)] = form.value(i);
    }
    const body = response.body();
    const type = body === null ? null : body.contentType();
    message.mime = type === null ? null : type.toString();
    const mime = (message.mime || "").toLowerCase();
    const textual = /json|text\/|xml|javascript/.test(mime) && mime.indexOf("event-stream") < 0;
    if (!textual) {
      // 二进制和流式的响应只记元数据
      message.body_state = "metadata_only";
      message.size = body === null ? 0 : Number(body.contentLength());
    } else {
      const text = response.peekBody(MAX_BODY + 1).string();
      message.body = text;
      message.body_state = text.length > MAX_BODY ? "truncated" : "complete";
    }
    send(message);
  }

  const hooked = [];
  ["okhttp3.RealCall", "okhttp3.internal.connection.RealCall"].forEach(function (name) {
    let klass;
    try {
      klass = Java.use(name);
    } catch (e) {
      return;
    }
    klass.class.getDeclaredMethods().forEach(function (method) {
      const methodName = method.getName();
      if (methodName.indexOf("getResponseWithInterceptorChain") !== 0) return;
      klass[methodName].overloads.forEach(function (overload) {
        overload.implementation = function () {
          const response = overload.apply(this, arguments);
          try {
            report(response);
          } catch (e) {
            send({ type: "warning", message: "读响应出错：" + e });
          }
          return response;
        };
      });
      hooked.push(name + "." + methodName);
    });
  });
  // Retrofit 的调用不一定走 OkHttp 的 RealCall（可以换成别的网络栈），在它解析响应的地方再接一次
  try {
    const OkHttpCall = Java.use("retrofit2.OkHttpCall");
    OkHttpCall.parseResponse.overloads.forEach(function (overload) {
      overload.implementation = function (raw) {
        try {
          report(raw);
        } catch (e) {
          send({ type: "warning", message: "读响应出错：" + e });
        }
        return overload.apply(this, arguments);
      };
    });
    hooked.push("retrofit2.OkHttpCall.parseResponse");
  } catch (e) {
    send({ type: "warning", message: "没有 hook 上 retrofit2.OkHttpCall：" + e });
  }
  if (hooked.length === 0) send({ type: "warning", message: "没有找到 OkHttp 的 RealCall，什么都没有 hook 上" });
  send({ type: "ready", detail: hooked });
});
