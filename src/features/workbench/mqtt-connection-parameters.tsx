import { useId, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { ConnectionActions, ConnectionForm } from "./connection-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  mqttEndpointIssue,
  type MqttEndpoint,
} from "../../../packages/plugin-sdk/examples/reference-mqtt/endpoint";

import { sameJsonValue } from "./workspace-model";
const initial = {
  url: "mqtt://127.0.0.1:1883",
  subscribeTopic: "",
  publishTopic: "",
  willTopic: "",
  willMessage: "",
  qos: 0,
  hostAuth: false,
  ignoreRetained: false,
  originTag: false,
} satisfies Required<MqttEndpoint>;
const quality = ["0", "1", "2"].map((value) => ({ value, label: value }));

export function MqttConnectionParameters({
  opening,
  error,
  onSubmit,
}: {
  opening: boolean;
  error?: string;
  onSubmit: (params: NonNullable<OpenParams["transportParams"]>) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState<Required<MqttEndpoint>>(initial);
  const [attempted, setAttempted] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const { url, subscribeTopic, publishTopic, qos, willTopic, willMessage } =
    draft;
  const params = {
    url,
    subscribeTopic,
    publishTopic,
    qos,
    ...(draft.hostAuth ? { hostAuth: true } : {}),
    ...(willTopic || willMessage ? { willTopic, willMessage } : {}),
    ...(draft.originTag ? { originTag: true } : {}),
    ...(draft.ignoreRetained ? { ignoreRetained: true } : {}),
  };
  const problem = mqttEndpointIssue(params);
  const invalid = problem === "hostAuth" ? "url" : problem;
  function edit(next: Required<MqttEndpoint>) {
    setDraft(next);
    setSubmitted(false);
  }
  useUnsavedWork({
    id,
    label: t("mqttConnection.title"),
    dirty: !sameJsonValue(initial, draft),
    retainAfterUnmount: false,
    discard: () => {
      edit(initial);
      setAttempted(false);
    },
  });
  function field(
    key:
      "url" | "subscribeTopic" | "publishTopic" | "willTopic" | "willMessage",
  ) {
    const issue = invalid === key && (attempted || problem === "hostAuth");
    const multiline = key === "willMessage";
    const Control = multiline ? Textarea : Input;
    const hint = multiline
      ? id + "-will-hint"
      : key === "url"
        ? id + "-broker"
        : undefined;
    const label = t(`mqttConnection.${key}`);
    const message =
      key === "url"
        ? "mqttConnection.invalidUrl"
        : key === "willMessage" || (key === "willTopic" && !willTopic)
          ? "mqttConnection.invalidWill"
          : "mqttConnection.invalidTopic";
    return (
      <div className="grid min-w-0 gap-1 text-sm">
        <label htmlFor={id + key}>{label}</label>
        <Control
          rows={multiline ? 3 : undefined}
          id={id + key}
          name={key}
          value={draft[key]}
          className="font-mono"
          readOnly={opening}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => edit({ ...draft, [key]: event.target.value })}
          aria-invalid={issue || undefined}
          aria-describedby={issue ? id + "-error" : hint}
        />
        {multiline && (
          <p id={hint} className="text-xs text-muted-foreground tabular-nums">
            {t("mqttConnection.willHint", { count: willMessage.length })}
          </p>
        )}
        {issue && (
          <p
            id={id + "-error"}
            role="alert"
            className="text-destructive wrap-anywhere"
          >
            {t(
              problem === "hostAuth"
                ? "mqttConnection.authRequiresTls"
                : message,
            )}
          </p>
        )}
      </div>
    );
  }
  return (
    <ConnectionForm
      className="workbench-network-connection workbench-mqtt-connection"
      busy={opening}
      onSubmit={(form) => {
        setAttempted(true);
        if (invalid) {
          const control = form.elements.namedItem(invalid);
          if (
            control instanceof HTMLInputElement ||
            control instanceof HTMLTextAreaElement
          )
            control.focus();
          return;
        }
        setSubmitted(true);
        onSubmit(params);
      }}
    >
      <div className="workbench-network-fields grid content-start gap-3">
        <div className="grid min-w-0 gap-1.5">
          {field("url")}
          <p
            id={id + "-broker"}
            className="text-sm text-muted-foreground wrap-anywhere"
          >
            {t("mqttConnection.hint")}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={draft.hostAuth}
              disabled={
                opening || (!draft.hostAuth && !url.startsWith("mqtts://"))
              }
              aria-describedby={id + "-auth"}
              onCheckedChange={(value) =>
                edit({ ...draft, hostAuth: value === true })
              }
            />
            {t("mqttConnection.hostAuth")}
          </label>
          <p
            id={id + "-auth"}
            className="text-sm text-muted-foreground wrap-anywhere"
          >
            {t("mqttConnection.authHint")}
          </p>
        </div>
        <div className="grid min-w-0 items-start gap-3 @sm/workbench-tool:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            {field("subscribeTopic")}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={draft.ignoreRetained}
                disabled={opening}
                onCheckedChange={(value) =>
                  edit({ ...draft, ignoreRetained: value === true })
                }
              />
              {t("mqttConnection.ignoreRetained")}
            </label>
          </div>
          <div className="grid min-w-0 gap-1.5">
            {field("publishTopic")}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={draft.originTag}
                disabled={opening}
                aria-describedby={draft.originTag ? id + "-origin" : undefined}
                onCheckedChange={(value) =>
                  edit({ ...draft, originTag: value === true })
                }
              />
              {t("mqttConnection.originTag")}
            </label>
            {draft.originTag && (
              <p
                id={id + "-origin"}
                className="text-sm text-muted-foreground wrap-anywhere"
              >
                {t("mqttConnection.originHint")}
              </p>
            )}
          </div>
        </div>
        <label className="grid min-w-0 gap-1 text-sm">
          {t("mqttConnection.qos")}
          <OptionsSelect
            label={t("mqttConnection.qos")}
            value={String(qos)}
            options={quality}
            className="w-full min-w-0"
            disabled={opening}
            onValueChange={(value) =>
              edit({ ...draft, qos: value === "2" ? 2 : value === "1" ? 1 : 0 })
            }
          />
        </label>
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-1 text-sm">{t("mqttConnection.will")}</legend>
          {field("willTopic")}
          {field("willMessage")}
        </fieldset>
      </div>
      <ConnectionActions
        inputs={[draft]}
        opening={opening}
        error={submitted ? error : undefined}
        endpoint={invalid ? undefined : url + " · QoS " + qos}
        button={t(
          opening ? "tcpConnection.connecting" : "tcpConnection.connect",
        )}
      />
    </ConnectionForm>
  );
}
