import "react";

declare module "react" {
  interface CSSProperties {
    /** An actor's hue, read by the reel and portrait backgrounds. */
    "--h"?: number;
    /** Where an open scene card goes, and how wide it is. */
    "--x"?: string;
    "--y"?: string;
    "--w"?: string;
  }
}
