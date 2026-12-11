import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** The message from a caught value, or a fallback when it has none. */
export function errorText(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message
  return fallback
}
