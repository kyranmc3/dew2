"use client";

import { useState } from "react";

// Lets a wide table scroll sideways, and marks the edge of its pinned columns once it has.
export function ScrollTable({ label, children }: { label: string; children: React.ReactNode }) {
  const [isScrolled, setIsScrolled] = useState(false);
  return (
    <div className={`scroll${isScrolled ? " is-scrolled" : ""}`} role="region" aria-label={label} tabIndex={0} onScroll={(e) => setIsScrolled(e.currentTarget.scrollLeft > 0)}>
      {children}
    </div>
  );
}
