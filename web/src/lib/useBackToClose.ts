import { useEffect, useRef } from "react";

let counter = 0;
// A history step about to be released by a closing sheet. If another sheet opens straight away
// (or React re-runs the effect in development), it takes over that step instead of adding one.
let releasing: { id: number; timer: number } | null = null;

/**
 * While something is open (a sheet, a dialog), the phone's Back button closes it
 * instead of leaving the page. Closing it another way removes the extra history step.
 */
export function useBackToClose(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const id = ++counter;
    if (releasing && window.history.state?.backToClose === releasing.id) {
      window.clearTimeout(releasing.timer);
      releasing = null;
      window.history.replaceState({ ...window.history.state, backToClose: id }, "");
    } else {
      window.history.pushState({ ...window.history.state, backToClose: id }, "");
    }
    let closedByBack = false;
    const onPop = () => {
      if (window.history.state?.backToClose === id) return;
      closedByBack = true;
      closeRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (closedByBack || window.history.state?.backToClose !== id) return;
      // Closed with a button: drop our step, but never undo a real navigation.
      const timer = window.setTimeout(() => {
        releasing = null;
        if (window.history.state?.backToClose === id) window.history.back();
      }, 0);
      releasing = { id, timer };
    };
  }, [open]);
}

export const isPhone = () =>
  typeof window !== "undefined" && window.matchMedia("(max-width: 620px)").matches;
