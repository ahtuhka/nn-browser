const { readFileSync } = require("node:fs");
const path = require("node:path");

const publisherPath = path.join(__dirname, "..", "..", "build", "windows-publisher-subject.txt");

function readPinnedPublisher() {
  const publisher = readFileSync(publisherPath, "utf8").trim();
  if (!publisher.startsWith("CN=") || publisher.length > 240 || /[\r\n]/u.test(publisher)) {
    throw new Error("build/windows-publisher-subject.txt must contain one exact Authenticode certificate subject beginning with CN=.");
  }
  return publisher;
}

function readConfiguredPinnedPublisher() {
  const publisher = readPinnedPublisher();
  if (/unconfigured|example|placeholder|todo/i.test(publisher)) {
    throw new Error("Configure the committed Windows publisher subject before building a distributable NN Browser release.");
  }
  return publisher;
}

module.exports = { readPinnedPublisher, readConfiguredPinnedPublisher };
