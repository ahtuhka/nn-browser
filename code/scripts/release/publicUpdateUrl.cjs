const { isIP } = require("node:net");

const NON_PUBLIC_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".test", ".example", ".invalid", ".home.arpa", ".onion"];
const ERROR_MESSAGE = "NN_UPDATE_URL must be a credential-free public HTTPS domain without query or fragment.";

function parsePublicUpdateUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("NN_UPDATE_URL must be a valid HTTPS URL.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/gu, "").replace(/\.+$/u, "").toLowerCase();
  if (
    url.protocol !== "https:"
    || url.username
    || url.password
    || url.search
    || url.hash
    || isIP(hostname) !== 0
    || !hostname.includes(".")
    || hostname.split(".").some((label) => !label)
    || hostname === "localhost"
    || NON_PUBLIC_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) throw new Error(ERROR_MESSAGE);

  url.hostname = hostname;
  return url;
}

module.exports = { parsePublicUpdateUrl };
