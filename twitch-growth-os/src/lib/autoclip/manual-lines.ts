/**
 * The two optional lines the user types for the top and bottom of a clip.
 *
 * AutoClip step 5 and the Live tab use the same saved values, and a change in
 * one shows in the other at once. Empty lines leave the automatic title and
 * captions alone.
 */
import { useEffect } from 'react';
import { useLocalStorage } from '@/lib/storage';

export const MANUAL_TOP_KEY = 'tgos.autoclip.meme-top.v1';
export const MANUAL_BOTTOM_KEY = 'tgos.autoclip.meme-bottom.v1';
const MANUAL_LINES_EVENT = 'tgos:manual-lines';

interface ManualLines {
  top: string;
  bottom: string;
}

export function useManualLines() {
  const [top, setTop] = useLocalStorage(MANUAL_TOP_KEY, '');
  const [bottom, setBottom] = useLocalStorage(MANUAL_BOTTOM_KEY, '');

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<ManualLines>).detail;
      if (!detail) return;
      setTop(detail.top);
      setBottom(detail.bottom);
    };
    window.addEventListener(MANUAL_LINES_EVENT, sync);
    return () => window.removeEventListener(MANUAL_LINES_EVENT, sync);
  }, [setTop, setBottom]);

  function announce(next: ManualLines) {
    window.dispatchEvent(new CustomEvent<ManualLines>(MANUAL_LINES_EVENT, { detail: next }));
  }

  function changeTop(value: string) {
    setTop(value);
    announce({ top: value, bottom });
  }

  function changeBottom(value: string) {
    setBottom(value);
    announce({ top, bottom: value });
  }

  function clear() {
    setTop('');
    setBottom('');
    announce({ top: '', bottom: '' });
  }

  return { top, bottom, setTop: changeTop, setBottom: changeBottom, clear };
}
