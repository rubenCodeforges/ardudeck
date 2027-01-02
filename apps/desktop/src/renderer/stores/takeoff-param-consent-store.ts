import { create } from 'zustand';

/** The takeoff needs a parameter changed on the vehicle; `current` is null while its value is unknown. */
interface Ask { param: string; current: number | null; next: number }

interface TakeoffParamConsent {
  ask: Ask | null;
  answer: (yes: boolean) => void;
}

const nobody = (): void => {};
export const useTakeoffParamConsent = create<TakeoffParamConsent>(() => ({ ask: null, answer: nobody }));

/** Ask the pilot before a takeoff writes to the vehicle. Resolves false when they decline. */
export function askTakeoffParam(ask: Ask): Promise<boolean> {
  useTakeoffParamConsent.getState().answer(false);
  return new Promise((resolve) => {
    useTakeoffParamConsent.setState({
      ask,
      answer: (yes) => {
        useTakeoffParamConsent.setState({ ask: null, answer: nobody });
        resolve(yes);
      },
    });
  });
}
