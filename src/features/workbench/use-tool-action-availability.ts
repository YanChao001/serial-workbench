import { useEffect, useState } from "react";
import type {
  HostActionAvailability,
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";

/** 仅观察当前归属和输入。切换时先撤下旧结果，再等待新订阅。 */
export function useObservedActions(
  inputs: readonly HostActionCheckInput[],
  watchActions: HostContextValue["watchActions"] | undefined,
  owner?: string,
) {
  const [observation, setObservation] = useState<{
    owner: string | undefined;
    inputs: readonly HostActionCheckInput[];
    watchActions: HostContextValue["watchActions"];
    values: readonly HostActionAvailability[];
  }>();
  useEffect(() => {
    if (!inputs.length || !watchActions) return;
    let active = true;
    const stop = watchActions(inputs, (values) => {
      if (active) setObservation({ owner, inputs, watchActions, values });
    });
    return () => {
      active = false;
      stop();
    };
  }, [owner, inputs, watchActions]);
  return observation?.inputs === inputs &&
    observation.owner === owner &&
    observation.watchActions === watchActions
    ? observation.values
    : [];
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
