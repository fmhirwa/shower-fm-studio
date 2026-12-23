import { cn } from '@/lib/utils';

interface BrandLogoProps {
  className?: string;
}

/**
 * Shower FM geometric emblem:
 * One solid Vermilion (#FF5C35) origin dot radiating 3 concentric Warm Ivory (#F7F5F2) sound/water ripple arcs.
 */
export function BrandLogo({ className }: BrandLogoProps) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('h-5 w-5 shrink-0', className)}
      aria-hidden="true"
    >
      <circle cx="8" cy="20" r="3" fill="#FF5C35" />
      <path
        d="M8 13.5C11.59 13.5 14.5 16.41 14.5 20"
        stroke="#F7F5F2"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M8 8.5C14.35 8.5 19.5 13.65 19.5 20"
        stroke="#F7F5F2"
        strokeOpacity="0.72"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M8 3.5C17.11 3.5 24.5 10.89 24.5 20"
        stroke="#F7F5F2"
        strokeOpacity="0.4"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
