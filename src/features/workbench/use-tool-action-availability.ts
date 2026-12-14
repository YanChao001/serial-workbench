import { useEffect, useMemo, useState } from "react";
import type {
  HostActionAvailability,
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";

export function sameActionInput(
  left: HostActionCheckInput,
  right: HostActionCheckInput,
) {
  return (
    left === right ||
    (left.actionId === right.actionId &&
      JSON.stringify(left) === JSON.stringify(right))
  );
}

/** 仅观察当前归属和输入。切换时先撤下旧结果，再等待新订阅。 */
export function useObservedActions(
  inputs: readonly HostActionCheckInput[],
  watchActions: HostContextValue["watchActions"] | undefined,
  owner?: string,
) {
  // 输入或归属切走后再切回，即便复用原数组，也要等待本轮订阅确认。
  const subscription = useMemo(
    () => ({ owner, inputs, watchActions }),
    [owner, inputs, watchActions],
  );
  const [observation, setObservation] = useState<{
    subscription: typeof subscription;
    values: readonly HostActionAvailability[];
  }>();
  useEffect(() => {
    const { inputs, watchActions } = subscription;
    if (!inputs.length || !watchActions) return;
    let active = true;
    const stop = watchActions(inputs, (values) => {
      if (!active) return;
      // 首次全未知与尚无结果等价。已发布的结果失效时仍要立即撤下。
      if (values.every((v) => !v.result && !v.error && !v.renewing)) {
        setObservation((previous) =>
          previous?.subscription === subscription ? undefined : previous,
        );
      } else {
        setObservation({ subscription, values });
      }
    });
    return () => {
      active = false;
      stop();
    };
  }, [subscription]);
  return observation?.subscription === subscription ? observation.values : [];
}

export function useToolActionObservation(
  inputs: readonly HostActionCheckInput[],
  watchActions: HostContextValue["watchActions"] | undefined,
) {
  const values = useObservedActions(inputs, watchActions);
  return (input: HostActionCheckInput | undefined) =>
    input &&
    values.find(
      (value) => JSON.stringify(value.input) === JSON.stringify(input),
    );
}

export function useToolActionAvailability(
  inputs: readonly HostActionCheckInput[],
  watchActions: HostContextValue["watchActions"] | undefined,
) {
  const observation = useToolActionObservation(inputs, watchActions);
  return (input: HostActionCheckInput | undefined) => {
    const value = observation(input);
    return value?.result?.allowed === true && value.error === null;
  };
}
