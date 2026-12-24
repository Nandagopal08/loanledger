import React from 'react';
import Svg, { Rect } from 'react-native-svg';

/** App mark: navy tile with three rising ledger bars (matches the app icon and PDF logo). */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Rect x="0" y="0" width="100" height="100" rx="22" fill="#1D4ED8" />
      <Rect x="20" y="50" width="14" height="28" rx="3" fill="#FFFFFF" />
      <Rect x="43" y="34" width="14" height="44" rx="3" fill="#FFFFFF" />
      <Rect x="66" y="18" width="14" height="60" rx="3" fill="#38BDF8" />
    </Svg>
  );
}
