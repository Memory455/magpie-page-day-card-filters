import { startPluginService } from "./lib/service.mjs";

let started;

export default {
  id: "magpie-page-day-card-filters",
  server: async (_input, options) => {
    if (!started) {
      started = startPluginService(Number(options?.port) || 3495).catch((error) => {
        started = null;
        throw error;
      });
    }
    await started;
    return {};
  },
};
