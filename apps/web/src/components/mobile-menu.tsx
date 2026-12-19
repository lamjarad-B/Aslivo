'use client';
import type { ReactNode } from 'react';

export function MobileMenu({ children }: { children: ReactNode }) {
  return (
    <nav
      id="site-menu"
      className="site-panel"
      aria-label="Menu"
      popover="auto"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest('a'))
          event.currentTarget.hidePopover();
      }}
    >
      {children}
    </nav>
  );
}
