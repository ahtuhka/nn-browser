import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { diagnosticOutputRoot, writeDiagnosticManifest } from "./diagnosticPrivacy.mjs";

const port = Number(argument("port") ?? 38741);
const output = resolve(argument("output") ?? join(diagnosticOutputRoot(), `NN_browser_fingerprint_${Date.now()}`));
mkdirSync(output, { recursive: true });
writeDiagnosticManifest(output, { kind: "browser_fingerprint", retentionHours: 168 });

const requests = [];
const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
  const label = safeLabel(url.searchParams.get("label"));
  requests.push({ at: new Date().toISOString(), method: request.method, path: url.pathname, label, headers: safeHeaders(request.headers) });

  if (request.method === "GET" && url.pathname === "/") {
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Accept-CH": "Sec-CH-UA-Full-Version-List, Sec-CH-UA-Platform-Version, Sec-CH-UA-Arch, Sec-CH-UA-Bitness, Sec-CH-UA-WoW64",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'",
      "Referrer-Policy": "no-referrer",
    });
    response.end(page(label));
    return;
  }

  if (request.method === "POST" && url.pathname === "/result") {
    readBody(request, 64 * 1024).then((body) => {
      const payload = JSON.parse(body);
      const record = { capturedAt: new Date().toISOString(), label, headers: safeHeaders(request.headers), fingerprint: payload };
      writeFileSync(join(output, `${label}.json`), `${JSON.stringify(record, null, 2)}\n`, "utf8");
      writeFileSync(join(output, "requests.json"), `${JSON.stringify(requests, null, 2)}\n`, "utf8");
      response.writeHead(204).end();
      process.stdout.write(`captured ${label}\n`);
    }).catch((error) => {
      response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end(String(error));
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/status") {
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify({ output, requests: requests.length }));
    return;
  }

  response.writeHead(404).end();
});

server.listen(port, "127.0.0.1", () => process.stdout.write(`ready http://127.0.0.1:${port}/?label=nn\noutput ${output}\n`));

function argument(name) {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

function safeLabel(value) {
  return value === "chrome" ? "chrome" : "nn";
}

function safeHeaders(headers) {
  const names = ["user-agent", "accept-language", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform", "sec-ch-ua-full-version-list", "sec-ch-ua-platform-version", "sec-ch-ua-arch", "sec-ch-ua-bitness", "sec-ch-ua-wow64", "accept", "accept-encoding", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-user"];
  return Object.fromEntries(names.flatMap((name) => headers[name] === undefined ? [] : [[name, headers[name]]]));
}

function readBody(request, limit) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        rejectBody(new Error("body_too_large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    request.on("error", rejectBody);
  });
}

function page(label) {
  return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NN browser fingerprint probe</title>
<style>body{font:16px system-ui;max-width:760px;margin:40px auto;padding:0 20px}pre{white-space:pre-wrap;background:#eee;padding:16px;border-radius:12px}</style>
<h1>Browser fingerprint probe</h1><p>Собираются только свойства браузера. Cookies, логины и хранилища не читаются.</p><pre id="out">Снимаю показатели…</pre>
<script>
(async()=>{
  const canvas=document.createElement('canvas'); canvas.width=320; canvas.height=80;
  const ctx=canvas.getContext('2d'); ctx.fillStyle='#de3324'; ctx.fillRect(0,0,320,80); ctx.font='18px Arial'; ctx.fillStyle='#f4d34b'; ctx.fillText('NN fingerprint check ✓',11,38);
  const canvasHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canvas.toDataURL())))).map(v=>v.toString(16).padStart(2,'0')).join('');
  const gl=document.createElement('canvas').getContext('webgl'); const debug=gl?.getExtension('WEBGL_debug_renderer_info');
  const uaData=navigator.userAgentData; const highEntropy=uaData?.getHighEntropyValues ? await uaData.getHighEntropyValues(['architecture','bitness','brands','fullVersionList','mobile','model','platform','platformVersion','wow64']) : null;
  const result={
    label:${JSON.stringify(label)}, href:location.origin, secureContext:isSecureContext, crossOriginIsolated,
    navigator:{userAgent:navigator.userAgent,appVersion:navigator.appVersion,platform:navigator.platform,vendor:navigator.vendor,language:navigator.language,languages:navigator.languages,webdriver:navigator.webdriver,hardwareConcurrency:navigator.hardwareConcurrency,deviceMemory:navigator.deviceMemory,maxTouchPoints:navigator.maxTouchPoints,cookieEnabled:navigator.cookieEnabled,pdfViewerEnabled:navigator.pdfViewerEnabled,doNotTrack:navigator.doNotTrack,plugins:Array.from(navigator.plugins||[],p=>p.name),mimeTypes:Array.from(navigator.mimeTypes||[],m=>m.type),userAgentData:highEntropy},
    display:{screen:[screen.width,screen.height,screen.availWidth,screen.availHeight,screen.colorDepth,screen.pixelDepth],devicePixelRatio,outer:[outerWidth,outerHeight],inner:[innerWidth,innerHeight]},
    locale:{timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,locale:Intl.DateTimeFormat().resolvedOptions().locale},
    runtime:{windowChrome:!!window.chrome,chromeKeys:window.chrome?Object.keys(window.chrome).sort():[],chromeRuntime:!!window.chrome?.runtime,sharedArrayBuffer:typeof SharedArrayBuffer,wasm:typeof WebAssembly},
    graphics:{webglVendor:debug?gl.getParameter(debug.UNMASKED_VENDOR_WEBGL):null,webglRenderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null,canvasSha256:canvasHash}
  };
  await fetch('/result?label='+encodeURIComponent(${JSON.stringify(label)}),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(result)});
  document.querySelector('#out').textContent='Готово: '+${JSON.stringify(label)}+'\\n'+JSON.stringify(result,null,2);
})().catch(error=>document.querySelector('#out').textContent='Ошибка: '+error);
</script>`;
}
