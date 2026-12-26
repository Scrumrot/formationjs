import { clsx } from "clsx";
import type { ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Class names as one string, the last of two that say the same thing winning:
 * what the kit's components join their own classes to a caller's with.
 */
export const cn = (...classes: readonly ClassValue[]): string => twMerge(clsx(classes));
