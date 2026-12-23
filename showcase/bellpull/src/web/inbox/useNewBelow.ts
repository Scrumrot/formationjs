import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

// Lines that arrive under what somebody is reading. The page stays where it is
// and they are told how many, since moving it would lose their place.

export type NewBelow = Readonly<{
  /** Put on an element at the end of what is counted. */
  end: RefObject<HTMLDivElement | null>;
  /** How many have come since the end was last in view. Nothing while it is. */
  below: number;
}>;

export const useNewBelow = (count: number): NewBelow => {
  const end = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  const [seen, setSeen] = useState(count);

  useEffect(() => {
    // A browser without it (or a test's) is told of nothing below, which is
    // where it stood before there was anything to tell.
    if (end.current === null || !("IntersectionObserver" in window)) return undefined;

    const watching = new IntersectionObserver((entries) =>
      setInView(entries[entries.length - 1]?.isIntersecting ?? true),
    );

    watching.observe(end.current);

    return () => watching.disconnect();
  }, []);

  useEffect(() => {
    if (inView) setSeen(count);
  }, [inView, count]);

  return { end, below: inView ? 0 : Math.max(0, count - seen) };
};
