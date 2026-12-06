import { Logo } from './Logo';
import { color, FONT_WORDMARK_BRAND } from './theme';

// WhiteRoom logo + wordmark linking to the marketing site. Shared by the
// onboarding and sign-in headers, which used identical markup.
export function BrandLink() {
  return (
    <a href="https://whiteroom.tech" className="flex items-center gap-2.5" style={{ textDecoration: 'none' }}>
      <Logo width={30} height={42} gradientId="wr-lit" />
      <span className="text-[32px] leading-none" style={{ fontFamily: FONT_WORDMARK_BRAND, fontWeight: 900, letterSpacing: '-.02em' }}>
        <span style={{ color: color.tx }}>White</span>
        <span style={{ color: color.brand }}>Room</span>
      </span>
    </a>
  );
}
