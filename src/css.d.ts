import "react";

declare module "react" {
  interface CSSProperties {
    /** An actor's hue, read by the reel and portrait backgrounds. */
    "--h"?: number;
    /** How many scenes a film has, for how wide it is in a filmography. */
    "--n"?: number;
    /** A picture's width over its height. */
    "--ratio"?: number;
  }
}
