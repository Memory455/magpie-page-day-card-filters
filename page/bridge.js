// Magpie's page bridge, served by this plugin's local service after the
// launcher navigates here. Calls are answered by the same parent window.
(() => {
  const waiting = new Map();
  const themes = [], visibility = [];
  let next = 0;

  function call(method, params) {
    if (parent === window) return Promise.reject(new Error("Open this page inside Magpie"));
    const id = ++next;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      parent.postMessage({ magpie: 1, id, method, params }, "*");
    });
  }

  function paint(theme) {
    if (!theme) return;
    const root = document.documentElement;
    root.toggleAttribute('data-magpie-wall', !!theme.wall);
    root.dataset.theme = theme.dark ? "dark" : "light";
    root.style.colorScheme = theme.dark ? "dark" : "light";
    if (theme.lang) root.lang = theme.lang;
    for (const [key, value] of Object.entries(theme.tokens || {})) {
      if (typeof value === "string") root.style.setProperty("--magpie-" + key, value);
    }
  }

  const api = {
    theme: null,
    visible: true,
    context: {},
    service: "",
    read: (name, params) => call("read", { name, params }),
    busy: (busy) => parent.postMessage({ magpie: 1, method: "busy", params: { busy: !!busy } }, "*"),
    options: {
      get: () => call("options.get"),
      set: (options) => call("options.set", { options }),
    },
    image: {
      copy: (png) => call("image.copy", { png }),
      save: (png, name) => call("image.save", { png, name }),
    },
    onTheme(fn) { themes.push(fn); },
    onVisibility(fn) { visibility.push(fn); },
  };

  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const message = event.data;
    if (!message || message.magpie !== 1) return;
    if (message.event === "visibility") {
      api.visible = (message.data?.visible ?? message.data) !== false;
      for (const fn of visibility) fn(api.visible);
      return;
    }
    if (message.event === "theme") {
      api.theme = message.data;
      paint(message.data);
      for (const fn of themes) { try { fn(message.data); } catch {} }
      return;
    }
    const wait = waiting.get(message.id);
    if (!wait) return;
    waiting.delete(message.id);
    if (message.error) wait.reject(new Error(message.error));
    else wait.resolve(message.result);
  });

  api.ready = call("hello").then(({ context, service, visible, ...theme } = {}) => {
    if (typeof visible === "boolean") api.visible = visible;
    api.theme = theme;
    api.context = context || {};
    try { if (service) api.service = new URL(service, location.href).href; } catch {}
    paint(theme);
    return theme;
  });
  window.magpie = api;
})();
