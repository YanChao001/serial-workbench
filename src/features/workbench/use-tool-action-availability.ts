import { useObservedActions } from "@/hooks/use-observed-actions";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";

export { useObservedActions };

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
