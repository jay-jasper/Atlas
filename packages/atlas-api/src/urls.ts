import { host } from "./host.js";

/**
 * Opens a URL in the user's default application. This is the only way a plugin
 * can show remote web content; Atlas does not embed plugin-supplied web pages.
 * Requires the `urls.open` capability.
 */
export const Urls = {
  open: (url: string) => host.request<boolean>("urls.open", { resource: url }),
};
