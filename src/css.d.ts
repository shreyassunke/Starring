import "react";

declare module "react" {
  interface CSSProperties {
    /** An actor's hue, read by the reel and portrait backgrounds. */
    "--h"?: number;
  }
}
