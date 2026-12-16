import { RelayPool } from "../core/pool";
import type { ViewerFlavor } from "./flavor";

export const browserFlavor: ViewerFlavor = {
  createPool: () => new RelayPool(),
  hosted: false,
  hasStorage: false,
};
