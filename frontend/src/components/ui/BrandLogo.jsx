import React from 'react';
import { useThemeA11y } from '../../contexts/ThemeA11yContext';

/**
 * Theme-aware HealthMS Brand Logo using the uploaded light and dark SVG assets.
 * Switches cleanly between light theme (/logos/logo-light.svg) and dark theme (/logos/logo-dark.svg),
 * or supports forceTheme="light" | "dark" on fixed-background screens.
 */
export function BrandLogo({
  forceTheme = 'auto', // 'auto' | 'light' | 'dark'
  sizeClass = 'h-10',
  className = '',
}) {
  const themeCtx = useThemeA11y();
  const isDark =
    forceTheme === 'dark'
      ? true
      : forceTheme === 'light'
      ? false
      : Boolean(themeCtx?.darkMode);

  const src = isDark ? '/logos/logo-dark.svg' : '/logos/logo-light.svg';

  return (
    <img
      src={src}
      alt="HealthMS — Skip the Queue, Skip the Chaos"
      width={900}
      height={300}
      className={`w-auto object-contain rounded-lg select-none ${sizeClass} ${className}`.trim()}
    />
  );
}

export default BrandLogo;
