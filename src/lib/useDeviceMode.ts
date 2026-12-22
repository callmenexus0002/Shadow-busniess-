import { useEffect, useState } from 'react';
import type { DeviceMode } from '../types/os.ts';

function computeMode(): {
  mode: DeviceMode;
  width: number;
  height: number;
  isLandscape: boolean;
  isTouch: boolean;
} {
  if (typeof window === 'undefined') {
    return {
      mode: 'desktop',
      width: 1440,
      height: 900,
      isLandscape: true,
      isTouch: false,
    };
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  const isLandscape = width > height;
  const isTouch =
    window.matchMedia('(pointer: coarse)').matches ||
    navigator.maxTouchPoints > 0;

  let mode: DeviceMode = 'desktop';
  if (width < 700) {
    mode = 'mobile';
  } else if (width < 1080) {
    mode = 'tablet';
  } else {
    mode = 'desktop';
  }
  return { mode, width, height, isLandscape, isTouch };
}

export function useDeviceMode() {
  const [state, setState] = useState(computeMode);

  useEffect(() => {
    let rafId = 0;
    const onResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => setState(computeMode()));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  return state;
}
