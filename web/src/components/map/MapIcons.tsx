import type { SVGProps } from 'react';

export interface MapIconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

const baseProps = (size: number, className?: string): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  className,
});

export function ResetViewIcon({ size = 16, className, ...rest }: MapIconProps) {
  return (
    <svg {...baseProps(size, className)} {...rest}>
      <circle cx="12" cy="12" r="5.5" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </svg>
  );
}

export function RoadIcon({ size = 15, className, ...rest }: MapIconProps) {
  return (
    <svg {...baseProps(size, className)} {...rest}>
      <path d="M7 20L10 4M17 20L14 4" />
      <path d="M12 6v2.5M12 11.5V14M12 17v2" />
    </svg>
  );
}

export function FloodIcon({ size = 15, className, ...rest }: MapIconProps) {
  return (
    <svg {...baseProps(size, className)} {...rest}>
      <path d="M3 16c1.8-1.4 3.6-1.4 5.4 0s3.6 1.4 5.4 0 3.6-1.4 5.4 0" />
      <path d="M3 20c1.8-1.4 3.6-1.4 5.4 0s3.6 1.4 5.4 0 3.6-1.4 5.4 0" />
      <path d="M12 4.5c2.2 3 3.5 5 3.5 6.8a3.5 3.5 0 0 1-7 0c0-1.8 1.3-3.8 3.5-6.8z" />
    </svg>
  );
}

export function ListIcon({ size = 15, className, ...rest }: MapIconProps) {
  return (
    <svg {...baseProps(size, className)} {...rest}>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" />
    </svg>
  );
}
