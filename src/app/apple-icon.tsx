import { ImageResponse } from "next/og";
import { LOGO_PLAY, LOGO_STAR } from "@/components/logo";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0a0a0b",
        }}
      >
        <svg viewBox="0 0 24 24" width="124" height="124">
          <path d={LOGO_STAR} fill="none" stroke="#ecebe8" strokeWidth={1.6} strokeLinejoin="round" />
          <path d={LOGO_PLAY} fill="#cf5a71" />
        </svg>
      </div>
    ),
    size,
  );
}
