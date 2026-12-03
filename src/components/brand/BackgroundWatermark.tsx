/* eslint-disable @next/next/no-img-element */
export function BackgroundWatermark() {
  return (
    <div
      aria-hidden="true"
      data-testid="odfun-center-watermark"
      className="pointer-events-none fixed inset-0 z-[5] flex items-center justify-center overflow-hidden select-none"
    >
      <img
        src="/images/odfun-logo.png"
        alt=""
        className="w-[84vw] max-w-[720px] h-auto object-contain opacity-10"
      />
    </div>
  );
}
