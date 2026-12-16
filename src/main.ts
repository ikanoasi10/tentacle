import { defineOfficialHost } from "./host/official";
import { registerServiceWorker } from "./pwa";

defineOfficialHost();
registerServiceWorker(import.meta.env.PROD);
