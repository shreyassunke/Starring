"use client";

import { useState } from "react";

/** Asks for a second press before doing something that can't be undone. */
export function ConfirmButton({
  onConfirm,
  className,
  children,
}: {
  onConfirm: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => (armed ? onConfirm() : setArmed(true))}
      onBlur={() => setArmed(false)}
      className={className}
    >
      {armed ? "Press again to remove" : children}
    </button>
  );
}
