interface BrandMarkProps {
  tone?: 'light' | 'dark';
  size?: 'sm' | 'md';
}

export function BrandMark({ tone = 'light', size = 'md' }: BrandMarkProps) {
  const imgSize = size === 'sm' ? 'h-9 w-9' : 'h-10 w-10 sm:h-11 sm:w-11';
  const titleColor = tone === 'dark' ? 'text-white' : 'text-navy-900';
  const subColor = tone === 'dark' ? 'text-sky-300' : 'text-sky-brand';
  const imgToneClass = tone === 'dark' ? 'rounded-xl bg-white p-1 shadow-xs' : '';

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <img
        src="/super-laundry-logo.png"
        alt="Super Laundry and DryClean logo"
        width={44}
        height={44}
        className={`${imgSize} shrink-0 object-contain ${imgToneClass}`}
      />
      <span className="flex flex-col leading-none">
        <span
          className={`whitespace-nowrap text-lg font-bold tracking-tight sm:text-xl ${titleColor}`}
        >
          Super Laundry
        </span>
        <span
          className={`mt-0.5 whitespace-nowrap text-[10px] font-semibold tracking-[0.14em] uppercase ${subColor}`}
        >
          and DryClean
        </span>
      </span>
    </span>
  );
}
