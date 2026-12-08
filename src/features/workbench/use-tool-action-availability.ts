import { useEffect, useState } from "react";
import type {
  HostActionAvailability,
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";

/** 仅观察当前输入；提交时仍由 Host 重新授权。 */
export function useToolActionObservation(
  inputs: readonly HostActionCheckInput[],
  watchActions: HostContextValue["watchActions"] | undefined,
) {
  const [observation, setObservation] = useState<{
    inputs: readonly HostActionCheckInput[];
    watchActions: HostContextValue["watchActions"];
    values: readonly HostActionAvailability[];
  }>();
  useEffect(() => {
    if (!inputs.length || !watchActions) return;
    let active = true;
    const stop = watchActions(inputs, (values) => {
      if (active) setObservation({ inputs, watchActions, values });
    });
    return () => {
      active = false;
      stop();
    };
  }, [inputs, watchActions]);
  return (input: HostActionCheckInput | undefined) =>
    input &&
    observation?.inputs === inputs &&
    observation.watchActions === watchActions
      ? observation.values.find(
          (value) => JSON.stringify(value.input) === JSON.stringify(input),
        )
      : undefined;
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
