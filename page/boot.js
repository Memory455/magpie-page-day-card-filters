// The plugin's sandboxed page is only the launcher. Magpie's service page
// can reach its own loopback-backed usage API, so this document moves there.
(async () => {
  let port = 3495;
  let service = "";
  try {
    await window.magpie?.ready;
    const options = await window.magpie?.options?.get?.();
    const value = Number(options?.port);
    if (Number.isInteger(value) && value > 0 && value < 65536) port = value;
    if (typeof window.magpie?.service === "string") service = window.magpie.service;
  } catch {
    // A standalone development server uses the default port.
  }
  const root = service || "http://127.0.0.1:" + port + "/";
  const target = new URL(root.endsWith("/") ? root : root + "/");
  location.replace(target.href);
})();
