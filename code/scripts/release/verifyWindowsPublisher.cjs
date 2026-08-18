const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { readConfiguredPinnedPublisher } = require("./readPinnedPublisher.cjs");

module.exports = async function verifyWindowsPublisher(context) {
  const expectedPublisher = readConfiguredPinnedPublisher();
  if (context.electronPlatformName !== "win32") return;
  if (process.platform !== "win32") {
    throw new Error("Production Windows signatures must be verified on a Windows builder.");
  }

  const executablePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  await verifyAuthenticodePath(executablePath, expectedPublisher, true);
};

async function verifyAuthenticodePath(executablePath, expectedPublisher, requireTimestamp) {
  if (process.platform !== "win32") throw new Error("Production Windows signatures must be verified on a Windows builder.");
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$signature = Get-AuthenticodeSignature -LiteralPath $env:NN_SIGNATURE_PATH",
    "$subject = if ($null -eq $signature.SignerCertificate) { $null } else { $signature.SignerCertificate.Subject }",
    "$timestampSubject = if ($null -eq $signature.TimeStamperCertificate) { $null } else { $signature.TimeStamperCertificate.Subject }",
    "[PSCustomObject]@{ Status = $signature.Status.ToString(); Subject = $subject; TimestampSubject = $timestampSubject } | ConvertTo-Json -Compress",
  ].join("\n");
  const encodedScript = Buffer.from(script, "utf16le").toString("base64");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
    encoding: "utf8",
    env: { ...process.env, NN_SIGNATURE_PATH: executablePath },
    timeout: 20_000,
    windowsHide: true,
  });
  const stderr = (result.stderr ?? "").trim();
  if (result.error || result.status !== 0 || stderr) {
    const detail = result.error?.message || stderr || `exit ${result.status}`;
    throw new Error(`Could not verify the NN Browser Authenticode signature: ${detail}`);
  }

  const signature = JSON.parse(result.stdout.trim());
  if (signature.Status !== "Valid") throw new Error(`NN Browser Authenticode signature is ${signature.Status ?? "missing"}.`);
  if (signature.Subject !== expectedPublisher) {
    throw new Error(`The pinned Windows publisher does not exactly match the signing certificate subject. Actual: ${signature.Subject ?? "missing"}`);
  }
  if (requireTimestamp && !signature.TimestampSubject) throw new Error(`The Authenticode signature has no trusted timestamp: ${executablePath}`);
  return signature;
}

module.exports.verifyAuthenticodePath = verifyAuthenticodePath;
