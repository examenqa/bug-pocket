import light from '../../../../../assets/brand/bugpocket-mark-light.svg?raw';
import dark from '../../../../../assets/brand/bugpocket-mark-dark.svg?raw';

interface BrandMarkProps {
  theme: 'light' | 'dark';
  className?: string;
  label?: string;
}

export function BrandMark({ theme, className = '', label = 'Bug Pocket' }: BrandMarkProps) {
  return (
    <span
      className={className ? `brand-mark ${className}` : 'brand-mark'}
      role="img"
      aria-label={label}
      dangerouslySetInnerHTML={{ __html: theme === 'light' ? light : dark }}
    />
  );
}
