export const mqttPackageId = "swb.market.mqtt";
export const mqttProviderId = mqttPackageId + ".connect";
export type MqttEndpoint = {
  url: string;
  subscribeTopic: string;
  publishTopic: string;
  qos: 0 | 1 | 2;
  ignoreRetained?: boolean;
  originTag?: boolean;
  hostAuth?: boolean;
  willTopic?: string;
  willMessage?: string;
};

function broker(url: unknown) {
  if (
    typeof url !== "string" ||
    url.length > 300 ||
    !/^(mqtt|mqtts):\/\/(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\]):[1-9]\d{0,4}$/.test(
      url,
    )
  )
    return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.href === url &&
      !!parsed.port &&
      (parsed.protocol === "mqtts:" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

function text(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= limit &&
    value.trim().length > 0 &&
    !value.includes("\0") &&
    !/[\uD800-\uDFFF]/u.test(value)
  );
}
function topic(value: unknown) {
  return (
    text(value, 128) &&
    value === value.trim() &&
    !/[+#]/.test(value) &&
    !value.startsWith("$share/")
  );
}
export function mqttEndpointIssue(
  value: unknown,
): keyof MqttEndpoint | undefined {
  if (!value || typeof value !== "object" || !("url" in value)) return "url";
  if (
    "hostAuth" in value &&
    (typeof value.hostAuth !== "boolean" ||
      (value.hostAuth &&
        typeof value.url === "string" &&
        value.url.startsWith("mqtt://")))
  )
    return "hostAuth";
  if (!broker(value.url)) return "url";
  if (!("subscribeTopic" in value) || !topic(value.subscribeTopic))
    return "subscribeTopic";
  if (
    !("publishTopic" in value) ||
    !topic(value.publishTopic) ||
    value.publishTopic === value.subscribeTopic
  )
    return "publishTopic";
  if (
    !("qos" in value) ||
    (value.qos !== 0 && value.qos !== 1 && value.qos !== 2)
  )
    return "qos";
  if ("ignoreRetained" in value && typeof value.ignoreRetained !== "boolean")
    return "ignoreRetained";
  if ("originTag" in value && typeof value.originTag !== "boolean")
    return "originTag";
  if ("willTopic" in value || "willMessage" in value) {
    if (
      !("willTopic" in value) ||
      !topic(value.willTopic) ||
      value.willTopic === value.subscribeTopic ||
      value.willTopic === value.publishTopic
    )
      return "willTopic";
    if (!("willMessage" in value) || !text(value.willMessage, 256))
      return "willMessage";
  }
}
export function validMqttEndpoint(value: unknown): value is MqttEndpoint {
  return !mqttEndpointIssue(value);
}
